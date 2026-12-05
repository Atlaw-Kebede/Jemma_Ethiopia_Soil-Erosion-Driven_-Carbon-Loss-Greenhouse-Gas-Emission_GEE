// ===============================
// 1. LOAD STUDY AREA
// ===============================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");

Map.centerObject(jemma, 7);
Map.addLayer(jemma, {}, 'Jemma Basin Outline', false); 

// ===============================
// 2. LOAD DEM & CALCULATE TERRAIN (30m Scale)
// Using NASA SRTM 30m Digital Elevation Model
// ===============================
var dem = ee.Image("USGS/SRTMGL1_003").clip(jemma);

var slope_deg = ee.Terrain.slope(dem);
var aspect_deg = ee.Terrain.aspect(dem);

// Rule 1: Slope angle restricted to 26.6° to avoid overestimation in steep areas
slope_deg = slope_deg.where(slope_deg.gt(26.6), 26.6);

// Convert to radians for trigonometric math
var slope_rad = slope_deg.multiply(Math.PI / 180);
var aspect_rad = aspect_deg.multiply(Math.PI / 180);
var sin_s = slope_rad.sin();

// ===============================
// 3. CALCULATE SLOPE STEEPNESS FACTOR (S)
// Piecewise equations (Liu et al., 2002; Renard et al., 1997)
// Note: OCR text '50' and '100' corrected to 5° and 10° based on text context
// ===============================
var S = ee.Image(0).clip(jemma);

// Condition 1: s < 5°
S = S.where(slope_deg.lt(5), 
            sin_s.multiply(10.8).add(0.03));

// Condition 2: 5° <= s < 10°
S = S.where(slope_deg.gte(5).and(slope_deg.lt(10)), 
            sin_s.multiply(16.80).subtract(0.50));

// Condition 3: s >= 10° (Steep slope formulation)
S = S.where(slope_deg.gte(10), 
            sin_s.multiply(21.91).subtract(0.96));

// ===============================
// 4. PREPARE FLOW ACCUMULATION (FA)
// Using MERIT Hydro Upslope Area as a precise proxy for FA in Earth Engine
// ===============================
var merit_upa = ee.Image("MERIT/Hydro/v1_0_1").select('upa').clip(jemma); // Area in km2
var upa_m2 = merit_upa.multiply(1e6); // Convert km2 to m2

// Calculate FA as 30m equivalent pixel count
var FA_pixels = upa_m2.divide(30 * 30);

// Rule 2: Flow accumulation limited to 10 pixels to prevent channel extension
FA_pixels = FA_pixels.where(FA_pixels.gt(10), 10);

// ===============================
// 5. CALCULATE SLOPE LENGTH FACTOR (L)
// Desmet & Govers (1996) continuous raster framework
// ===============================
var scale = 30; // 30m cell size
var FA_area = FA_pixels.multiply(scale * scale); // Convert pixel limit back to area (m2)

// Calculate m (Slope length exponent)
// F = ((Sin s)/0.0896) / (3*(Sin s)^0.8 + 0.5)
var F_num = sin_s.divide(0.0896);
var F_denom = sin_s.pow(0.8).multiply(3).add(0.5);
var F = F_num.divide(F_denom);
var m = F.divide(F.add(1));

// Calculate X = |Sin a| + |Cos a|
var X = aspect_rad.sin().abs().add(aspect_rad.cos().abs());

// Numerator: (FA + scale^2 / 2)^(m+1) - FA^(m+1)
var term1 = FA_area.add((scale * scale) / 2).pow(m.add(1));
var term2 = FA_area.pow(m.add(1));
var L_num = term1.subtract(term2);

// Denominator: scale^(m+1) * X^m * 22.13^m
var denom1 = ee.Image(scale).pow(m.add(1));
var denom2 = X.pow(m);
var denom3 = ee.Image(22.13).pow(m);
var L_denom = denom1.multiply(denom2).multiply(denom3);

var L = L_num.divide(L_denom);

// Rule 3: Maximum slope length capped at 122m 
// We calculate the maximum equivalent L-factor for 122m and cap L to that value
var L_max = ee.Image(122).divide(22.13).pow(m);
L = L.where(L.gt(L_max), L_max);

// ===============================
// 6. CALCULATE FINAL LS-FACTOR
// ===============================
var LS = L.multiply(S).rename('LS_factor');

// Remove zero/negative artifacts to ensure transparent background
LS = LS.updateMask(LS.gt(0));

// ===============================
// 7. DYNAMIC MAP VISUALIZATION & LEGEND
// ===============================
// Standard LS Palette: Dark Green (Low) -> Yellow -> Red -> Dark Red (High)
var palette = ['006400', '32CD32', 'FFFF00', 'FFA500', 'FF0000', '8B0000']; 

var legend = ui.Panel({
  style: { position: 'bottom-right', padding: '8px 15px', backgroundColor: 'white' }
});
legend.add(ui.Label('Calculating area real LS-factor values...', {fontWeight: 'bold', color: 'gray'}));
Map.add(legend);

var lsStats = LS.reduceRegion({
  reducer: ee.Reducer.minMax(),
  geometry: jemma.geometry(),
  scale: 30, // LS must be calculated at 30m scale!
  crs: 'EPSG:32637', 
  maxPixels: 1e12,
  tileScale: 16
});

lsStats.evaluate(function(stats, error) {
  if (error) {
    print('Error calculating stats:', error);
    legend.clear();
    legend.add(ui.Label('Error calculating stats. See console.', {color: 'red'}));
    return;
  }
  
  var actualMin = stats.LS_factor_min;
  var actualMax = stats.LS_factor_max;
  
  print('Real Minimum LS-factor:', actualMin);
  print('Real Maximum LS-factor:', actualMax);

  Map.addLayer(LS, {min: actualMin, max: actualMax, palette: palette}, 'LS-factor (Dimensionless)');

  legend.clear();
  var legendTitle = ui.Label({
    value: 'LS-Factor\nReal Min: ' + actualMin.toFixed(4) + '\nReal Max: ' + actualMax.toFixed(4),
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
// 8. EXPORT LS-MAP TO DRIVE
// ===============================
Export.image.toDrive({
  image: LS,
  description: 'LS_factor_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'LS_Jemma_Real_Values',
  region: jemma.geometry(),
  scale: 30, // Exported strictly at 30m resolution
  crs: 'EPSG:32637',
  maxPixels: 1e13
});

// ===============================
// 9. CALCULATE & EXPORT STATS TO EXCEL (CSV)
// ===============================
var combinedReducer = ee.Reducer.min()
  .combine(ee.Reducer.max(), null, true)
  .combine(ee.Reducer.mean(), null, true) 
  .combine(ee.Reducer.stdDev(), null, true);

var lsFactorStats = LS.select([0], ['Value']).reduceRegion({
  reducer: combinedReducer,
  geometry: jemma.geometry(),
  scale: 30, // 30m scale ensures precise area-weighted math
  crs: 'EPSG:32637', 
  maxPixels: 1e12,
  tileScale: 16 
});

var lsMean = ee.Number(lsFactorStats.get('Value_mean'));
var lsSd = ee.Number(lsFactorStats.get('Value_stdDev'));
var lsCv = lsSd.divide(lsMean).multiply(100);

var lsFactorFeature = ee.Feature(null, {
  'Parameter': 'LS_Factor_Topography',
  'Min': lsFactorStats.get('Value_min'),
  'Max': lsFactorStats.get('Value_max'),
  'Area_Weighted_Mean': lsMean,
  'Standard_Deviation_SD': lsSd,
  'Coefficient_of_Variation_CV_Percent': lsCv
});

var finalExportCollection = ee.FeatureCollection([lsFactorFeature]);

Export.table.toDrive({
  collection: finalExportCollection,
  description: 'LS_Factor_Stats_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'LS_Factor_Statistics_Jemma_Real',
  fileFormat: 'CSV' 
});