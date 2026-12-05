// ===============================
// 1. LOAD STUDY AREA
// ===============================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");

Map.centerObject(jemma, 7);
Map.addLayer(jemma, {}, 'Jemma Basin Outline', false); 

// ===============================
// 2. LOAD OPENLANDMAP SOIL DATA & CALCULATE SILT
// ===============================
var sand_raw = ee.Image("OpenLandMap/SOL/SOL_SAND-WFRACTION_USDA-3A1A1A_M/v02").select('b0').clip(jemma);
var clay_raw = ee.Image("OpenLandMap/SOL/SOL_CLAY-WFRACTION_USDA-3A1A1A_M/v02").select('b0').clip(jemma);
var soc = ee.Image("OpenLandMap/SOL/SOL_ORGANIC-CARBON_USDA-6A1C_M/v02").select('b0').divide(10).clip(jemma);

// FIX: OpenLandMap doesn't have a Silt dataset. We calculate it: Silt = 100 - (Sand + Clay)
var silt_raw = ee.Image(100).subtract(sand_raw).subtract(clay_raw);
// Prevent any minor negative values caused by satellite resampling anomalies
silt_raw = silt_raw.where(silt_raw.lt(0), 0);

// Normalize to guarantee they perfectly sum to 100% for the mathematical equations
var total_soil = sand_raw.add(silt_raw).add(clay_raw);
var sand = sand_raw.divide(total_soil).multiply(100);
var silt = silt_raw.divide(total_soil).multiply(100);
var clay = clay_raw.divide(total_soil).multiply(100);

// ===============================
// 3. CALCULATE DERIVED SOIL VARIABLES 
// ===============================
var om = soc.multiply(1.724);
om = om.where(om.gt(4), 4); // Limit capped at 4% per Wischmeier rules

var vfs = sand.multiply(0.20);
var silt_vfs = silt.add(vfs);
silt_vfs = silt_vfs.where(silt_vfs.gt(70), 70);

var M = silt_vfs.multiply(ee.Image(100).subtract(clay));

// ===============================
// 4. ASSIGN STRUCTURE (s) AND PERMEABILITY (p) 
// ===============================
var s = ee.Image(2).clip(jemma); // Default Loam
var p = ee.Image(4).clip(jemma); // Default Loam

// Permeability (p) 1 = Rapid (Sand), 6 = Very Slow (Heavy Clay)
p = p.where(sand.gt(85), 1);                                     
p = p.where(sand.gt(70).and(sand.lte(85)), 2);                   
p = p.where(sand.gt(50).and(clay.lte(20)), 3);                   
p = p.where(clay.gt(20).and(clay.lte(35)), 4);                   
p = p.where(clay.gt(35).and(clay.lte(50)), 5);                   
p = p.where(clay.gt(50), 6);                                     

// Structure (s) 1 = Very fine granular, 4 = Blocky/Massive
s = s.where(sand.gt(70), 3);                                     
s = s.where(clay.gt(35), 4);                                     

// ===============================
// 5. CALCULATE K-FACTOR
// ===============================
var term1 = M.pow(1.14).multiply(0.00021).multiply(ee.Image(12).subtract(om));
var term2 = s.subtract(2).multiply(3.25);
var term3 = p.subtract(3).multiply(2.5);

var K = term1.add(term2).add(term3).divide(100).multiply(0.1317).rename('K_factor');

// CLAMP UNREALISTIC VALUES: Ensure no negative or zero K values 
// (Sets a realistic SI minimum for soils instead of producing map holes)
K = K.where(K.lt(0.001), 0.001);

// Ensure map is strictly bound to study area geometry
K = K.clip(jemma);

// ===============================
// 6. DYNAMIC MAP VISUALIZATION & LEGEND
// ===============================
var palette = ['00FF00', 'ADFF2F', 'FFFF00', 'FFA500', 'FF4500', 'FF0000']; 

var legend = ui.Panel({
  style: { position: 'bottom-right', padding: '8px 15px', backgroundColor: 'white' }
});
legend.add(ui.Label('Calculating area real K-factor values...', {fontWeight: 'bold', color: 'gray'}));
Map.add(legend);

var kStats = K.reduceRegion({
  reducer: ee.Reducer.minMax(),
  geometry: jemma.geometry(),
  scale: 250, 
  crs: 'EPSG:32637', 
  maxPixels: 1e12,
  tileScale: 16
});

kStats.evaluate(function(stats, error) {
  if (error) {
    print('Error calculating stats:', error);
    legend.clear();
    legend.add(ui.Label('Error calculating stats. See console.', {color: 'red'}));
    return;
  }
  
  var actualMin = stats.K_factor_min;
  var actualMax = stats.K_factor_max;
  
  print('Real Minimum K-factor:', actualMin);
  print('Real Maximum K-factor:', actualMax);

  Map.addLayer(K, {min: actualMin, max: actualMax, palette: palette}, 'K-factor (t ha h / ha MJ mm)');

  legend.clear();
  var legendTitle = ui.Label({
    value: 'K-Factor (t ha h / ha MJ mm)\nReal Min: ' + actualMin.toFixed(4) + '\nReal Max: ' + actualMax.toFixed(4),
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
// 7. EXPORT K-MAP TO DRIVE
// ===============================
Export.image.toDrive({
  image: K,
  description: 'K_factor_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'K_Jemma_Real_Values',
  region: jemma.geometry(),
  scale: 250, 
  crs: 'EPSG:32637',
  maxPixels: 1e13
});

// ===============================
// 8. CALCULATE & EXPORT STATS TO EXCEL (CSV)
// ===============================
var combinedReducer = ee.Reducer.min()
  .combine(ee.Reducer.max(), null, true)
  .combine(ee.Reducer.mean(), null, true) 
  .combine(ee.Reducer.stdDev(), null, true);

var kFactorStats = K.select([0], ['Value']).reduceRegion({
  reducer: combinedReducer,
  geometry: jemma.geometry(),
  scale: 250,
  crs: 'EPSG:32637', 
  maxPixels: 1e12,
  tileScale: 16 
});

var kMean = ee.Number(kFactorStats.get('Value_mean'));
var kSd = ee.Number(kFactorStats.get('Value_stdDev'));
var kCv = kSd.divide(kMean).multiply(100);

var kFactorFeature = ee.Feature(null, {
  'Parameter': 'K_Factor_Soil_Erodibility',
  'Min': kFactorStats.get('Value_min'),
  'Max': kFactorStats.get('Value_max'),
  'Area_Weighted_Mean': kMean,
  'Standard_Deviation_SD': kSd,
  'Coefficient_of_Variation_CV_Percent': kCv
});

var finalExportCollection = ee.FeatureCollection([kFactorFeature]);

Export.table.toDrive({
  collection: finalExportCollection,
  description: 'K_Factor_Stats_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'K_Factor_Statistics_Jemma_Real',
  fileFormat: 'CSV' 
});