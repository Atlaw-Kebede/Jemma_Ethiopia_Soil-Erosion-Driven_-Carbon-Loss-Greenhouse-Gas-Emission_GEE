// ==============================================================================
// 1. DEFINE STUDY AREA & LOAD DATA
// ==============================================================================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");

// Fetch the SoilGrids organic carbon dataset
var socRaw = ee.Image("projects/soilgrids-isric/soc_mean");

// Extract the three specific topsoil depth intervals
var soc_0_5   = socRaw.select('soc_0-5cm_mean');
var soc_5_15  = socRaw.select('soc_5-15cm_mean');
var soc_15_30 = socRaw.select('soc_15-30cm_mean');

// Dynamic Depth-Weighted Average
var mask1 = soc_0_5.mask();
var mask2 = soc_5_15.mask();
var mask3 = soc_15_30.mask();

var weight1 = ee.Image(5).multiply(mask1);
var weight2 = ee.Image(10).multiply(mask2);
var weight3 = ee.Image(15).multiply(mask3);
var totalWeight = weight1.add(weight2).add(weight3);

var weightedSum = soc_0_5.unmask(0).multiply(weight1)
  .add(soc_5_15.unmask(0).multiply(weight2))
  .add(soc_15_30.unmask(0).multiply(weight3));

// Calculate base valid soil
var base_soc = weightedSum.divide(totalWeight).updateMask(totalWeight.gt(0));

// ------------------------------------------------------------------------------
// NEW FIX: SPATIAL GAP FILLING (Interpolation)
// This fills in rivers, gorges, and exposed bedrock by averaging the 
// nearest surrounding actual soil pixels (using a 2000-meter radius).
// ------------------------------------------------------------------------------
var soc_0_30_weighted = base_soc.unmask(
  base_soc.focal_mean({radius: 2000, units: 'meters'})
);

// Convert dg/kg to Percentage (divide by 100), apply bilinear resampling, and rename.
var cSoil_Percentage = soc_0_30_weighted.divide(100)
  .resample('bilinear')
  .rename('C_Soil_Percent');

// Map Setup
Map.centerObject(jemma, 9);
Map.addLayer(ee.Image().paint(jemma, 0, 2), {palette: 'red'}, 'Jemma Basin Boundary', true, 0.8);

// ==============================================================================
// 2. SETUP THE DYNAMIC LEGEND (UI)
// ==============================================================================
var palette = ['FFFFCC', 'C7E9B4', '7FCDBB', '41B6C4', '2C7FB8', '253494'];

var legend = ui.Panel({
  style: { position: 'bottom-right', padding: '8px 15px', backgroundColor: 'white' }
});
legend.add(ui.Label('Calculating CSoil (%) statistics...', {fontWeight: 'bold', color: 'gray'}));
Map.add(legend);

// ==============================================================================
// 3. CALCULATE STATS (Min, Max, Mean, and Standard Deviation)
// ==============================================================================
var reducers = ee.Reducer.minMax()
  .combine({reducer2: ee.Reducer.mean(), sharedInputs: true})
  .combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true});

var socStats = cSoil_Percentage.reduceRegion({
  reducer: reducers,
  geometry: jemma.geometry(),
  scale: 30, // 30m resolution
  crs: 'EPSG:32637', // UTM Zone 37N
  maxPixels: 1e13,   
  tileScale: 16
});

// ==============================================================================
// 4. SERVER-SIDE STATS PREPARATION (For Excel/CSV Export)
// ==============================================================================
var minVal = socStats.getNumber('C_Soil_Percent_min');
var maxVal = socStats.getNumber('C_Soil_Percent_max');
var meanVal = socStats.getNumber('C_Soil_Percent_mean');
var sdVal = socStats.getNumber('C_Soil_Percent_stdDev');

var cvVal = sdVal.divide(meanVal).multiply(100);

var statsFeature = ee.Feature(null, {
  'Region': 'Jemma Basin',
  'Min_CSoil_Percent': minVal,
  'Max_CSoil_Percent': maxVal,
  'Mean_CSoil_Percent': meanVal,
  'StdDev_CSoil_Percent': sdVal,
  'CV_Percent': cvVal
});

var statsFC = ee.FeatureCollection([statsFeature]);

// ==============================================================================
// 5. ASYNCHRONOUS EVALUATION (For Map Display & Console)
// ==============================================================================
socStats.evaluate(function(stats, error) {
  if (error) {
    print('Error calculating stats:', error);
    legend.clear();
    legend.add(ui.Label('Error calculating stats. See console.', {color: 'red'}));
    return;
  }

  var actualMin = stats.C_Soil_Percent_min;
  var actualMax = stats.C_Soil_Percent_max;
  var actualMean = stats.C_Soil_Percent_mean;
  var actualSd = stats.C_Soil_Percent_stdDev;
  var actualCv = (actualSd / actualMean) * 100;

  print('--- Jemma Basin CSoil (%) Statistics (Continuous 0-30cm, 30m Res) ---');
  print('Min:', actualMin);
  print('Max:', actualMax);
  print('Mean:', actualMean);
  print('Standard Deviation:', actualSd);
  print('Coefficient of Variation (CV %):', actualCv);

  // Added .clip(jemma) to ensure the gap-filling doesn't bleed outside the boundary
  Map.addLayer(cSoil_Percentage.clip(jemma),
    {min: actualMin, max: actualMax, palette: palette},
    'CSoil Percentage (%) - Continuous Filled'
  );

  // Update Legend
  legend.clear();
  var legendTitle = ui.Label({
    value: 'CSoil Concentration (0-30cm)\nMean: ' + actualMean.toFixed(2) + '%\nMin: ' + actualMin.toFixed(2) + '% | Max: ' + actualMax.toFixed(2) + '%',
    style: { fontWeight: 'bold', fontSize: '14px', margin: '0 0 8px 0', whiteSpace: 'pre-wrap' }
  });
  legend.add(legendTitle);

  var step = (actualMax - actualMin) / palette.length;
  var makeRow = function(color, name) {
    var colorBox = ui.Label({ style: { backgroundColor: '#' + color, padding: '8px', margin: '0 0 4px 0' }});
    var description = ui.Label({ value: name, style: { margin: '0 0 4px 6px' }});
    return ui.Panel({ widgets: [colorBox, description], layout: ui.Panel.Layout.Flow('horizontal')});
  };

  for (var i = 0; i < palette.length; i++) {
    var rangeStart = actualMin + (i * step);
    var rangeEnd = actualMin + ((i + 1) * step);
    var className = rangeStart.toFixed(2) + '% - ' + rangeEnd.toFixed(2) + '%';
    legend.add(makeRow(palette[i], className));
  }
});

// ==============================================================================
// 6. EXPORTS TO DRIVE (Image and Excel/CSV Table)
// ==============================================================================

Export.image.toDrive({
  image: cSoil_Percentage.clip(jemma),
  description: 'Jemma_Basin_CSoil_Percentage_Image_GapFilled', 
  folder: 'GEE_Exports',
  scale: 30,
  crs: 'EPSG:32637',
  region: jemma.geometry(),
  maxPixels: 1e13
});

Export.table.toDrive({
  collection: statsFC,
  description: 'Jemma_Basin_CSoil_Statistics_Table_GapFilled', 
  folder: 'GEE_Exports',
  fileFormat: 'CSV'
});