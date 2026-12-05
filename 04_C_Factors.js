// ===============================
// 1. LOAD STUDY AREA
// ===============================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");

Map.centerObject(jemma, 7);
Map.addLayer(jemma, {}, 'Jemma Basin Outline', false);

// ===============================
// 2. LOAD & PREPROCESS SATELLITE IMAGERY (Landsat 8 & 9)
// Using 30m Surface Reflectance for accurate NDVI calculation
// ===============================
var startDate = '2018-01-01'; // Adjust year as needed for your specific study timeframe
var endDate = '2025-12-31';

// Cloud masking function for Landsat Collection 2
function maskL89Clouds(image) {
  var qa = image.select('QA_PIXEL');
  // Bit 3 is cloud, Bit 4 is cloud shadow
  var cloudShadowBitMask = (1 << 4);
  var cloudsBitMask = (1 << 3);
  var mask = qa.bitwiseAnd(cloudShadowBitMask).eq(0)
    .and(qa.bitwiseAnd(cloudsBitMask).eq(0));
  
  // Apply scaling factors for surface reflectance
  var opticalBands = image.select('SR_B.').multiply(0.0000275).add(-0.2);
  return image.addBands(opticalBands, null, true)
              .updateMask(mask);
}

// Combine Landsat 8 and 9 for a dense, cloud-free time series
var l8 = ee.ImageCollection("LANDSAT/LC08/C02/T1_L2")
  .filterBounds(jemma)
  .filterDate(startDate, endDate)
  .map(maskL89Clouds);

var l9 = ee.ImageCollection("LANDSAT/LC09/C02/T1_L2")
  .filterBounds(jemma)
  .filterDate(startDate, endDate)
  .map(maskL89Clouds);

var l89_combined = l8.merge(l9);

// Calculate the median to get a seamless, cloud-free composite for the year
var composite = l89_combined.median().clip(jemma);

// ===============================
// 3. CALCULATE NDVI
// ===============================
// Landsat 8/9: Band 5 is NIR, Band 4 is Red
var ndvi = composite.normalizedDifference(['SR_B5', 'SR_B4']).rename('NDVI');

// ===============================
// 4. CALCULATE COVER MANAGEMENT FACTOR (C)
// Eq (10): C = exp( -2.5 * NDVI / (1 - NDVI) )
// (Tamene & Le, 2015; van der Knijff et al., 2000)
// ===============================

// Rule 1: Cap NDVI at 0.99 to prevent Division by Zero in the denominator
var ndvi_calc = ndvi.where(ndvi.gte(1), 0.99);

// Calculate formula components
var numerator = ndvi_calc;
var denominator = ee.Image(1).subtract(ndvi_calc);
var fraction = numerator.divide(denominator);

// Apply the exponential function: exp(-2.5 * fraction)
var C_raw = ee.Image(-2.5).multiply(fraction).exp().rename('C_factor');

// Rule 2: Handle Water Bodies (NDVI < 0). 
// The mathematical formula generates C > 1 for negative NDVI. 
// Since water/snow doesn't erode in RUSLE, we assign C = 0 for NDVI < 0.
var C = C_raw.where(ndvi.lt(0), 0);

// Rule 3: Restrict C-factor precisely between 0 (well-protected) and 1 (bare soil)
C = C.where(C.gt(1), 1).where(C.lt(0), 0);

// Remove negative artifacts to ensure transparent background
C = C.updateMask(C.gte(0));

// ===============================
// 5. DYNAMIC MAP VISUALIZATION & LEGEND
// ===============================
// Palette: Dark Green (High Vegetation/Low C) -> Yellow -> Red (Bare Soil/High C)
var palette = ['006400', '32CD32', 'FFFF00', 'FFA500', 'FF0000']; 

var legend = ui.Panel({
  style: { position: 'bottom-right', padding: '8px 15px', backgroundColor: 'white' }
});
legend.add(ui.Label('Calculating area real C-factor values...', {fontWeight: 'bold', color: 'gray'}));
Map.add(legend);

var cStats = C.reduceRegion({
  reducer: ee.Reducer.minMax(),
  geometry: jemma.geometry(),
  scale: 30, // 30m resolution 
  crs: 'EPSG:32637', 
  maxPixels: 1e12,
  tileScale: 16
});

cStats.evaluate(function(stats, error) {
  if (error) {
    print('Error calculating stats:', error);
    legend.clear();
    legend.add(ui.Label('Error calculating stats. See console.', {color: 'red'}));
    return;
  }
  
  var actualMin = stats.C_factor_min;
  var actualMax = stats.C_factor_max;
  
  print('Real Minimum C-factor:', actualMin);
  print('Real Maximum C-factor:', actualMax);

  Map.addLayer(C, {min: actualMin, max: actualMax, palette: palette}, 'C-factor Map');

  legend.clear();
  var legendTitle = ui.Label({
    value: 'C-Factor (Vegetation Cover)\nReal Min: ' + actualMin.toFixed(4) + '\nReal Max: ' + actualMax.toFixed(4),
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
    var className = rangeStart.toFixed(4) + ' - ' + rangeEnd.toFixed(4);
    legend.add(makeRow(palette[i], className));
  }
});

// ===============================
// 6. EXPORT C-MAP TO DRIVE
// ===============================
Export.image.toDrive({
  image: C,
  description: 'C_factor_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'C_Jemma_Real_Values',
  region: jemma.geometry(),
  scale: 30, // Exported strictly at 30m resolution
  crs: 'EPSG:32637',
  maxPixels: 1e13
});

// ===============================
// 7. CALCULATE & EXPORT STATS TO EXCEL (CSV)
// ===============================
var combinedReducer = ee.Reducer.min()
  .combine(ee.Reducer.max(), null, true)
  .combine(ee.Reducer.mean(), null, true) 
  .combine(ee.Reducer.stdDev(), null, true);

var cFactorStats = C.select([0], ['Value']).reduceRegion({
  reducer: combinedReducer,
  geometry: jemma.geometry(),
  scale: 30, // 30m scale ensures precise area-weighted math
  crs: 'EPSG:32637', 
  maxPixels: 1e12,
  tileScale: 16 
});

var cMean = ee.Number(cFactorStats.get('Value_mean'));
var cSd = ee.Number(cFactorStats.get('Value_stdDev'));
var cCv = cSd.divide(cMean).multiply(100);

var cFactorFeature = ee.Feature(null, {
  'Parameter': 'C_Factor_Cover_Management',
  'Min': cFactorStats.get('Value_min'),
  'Max': cFactorStats.get('Value_max'),
  'Area_Weighted_Mean': cMean,
  'Standard_Deviation_SD': cSd,
  'Coefficient_of_Variation_CV_Percent': cCv
});

var finalExportCollection = ee.FeatureCollection([cFactorFeature]);

Export.table.toDrive({
  collection: finalExportCollection,
  description: 'C_Factor_Stats_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'C_Factor_Statistics_Jemma_Real',
  fileFormat: 'CSV' 
});