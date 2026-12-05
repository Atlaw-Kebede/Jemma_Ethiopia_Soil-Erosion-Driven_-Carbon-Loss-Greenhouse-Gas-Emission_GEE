// ===============================
// 1. Load Data
// ===============================

// Study area
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");

// LULC (your classified raster)
var lulc = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_LULC_30m_P");

// DEM (SRTM)
var dem = ee.Image("USGS/SRTMGL1_003");

// ===============================
// 2. Generate Slope (%)
// ===============================
// NOTE: ee.Terrain.slope() returns degrees. We must convert it to percent (%).
// Formula: tan(slope in radians) * 100 = slope in percent
var slopeDeg = ee.Terrain.slope(dem);
var slopeRad = slopeDeg.multiply(Math.PI).divide(180);
var slopePct = slopeRad.tan().multiply(100);

// ===============================
// 3. Initialize P-factor
// ===============================

// Default P = 1 for all land uses, cast as float to support decimals
var pFactor = ee.Image.constant(1).float();

// Create a boolean mask for Cropland (LULC = 1) to make code cleaner
var isCropland = lulc.eq(1);

// ===============================
// 4. Apply P-values for Cropland (LULC = 1)
// ===============================

// Chain the .where() statements to update the P-factor based on slope %
pFactor = pFactor
  .where(isCropland.and(slopePct.gte(0)).and(slopePct.lt(5)), 0.10)
  .where(isCropland.and(slopePct.gte(5)).and(slopePct.lt(10)), 0.12)
  .where(isCropland.and(slopePct.gte(10)).and(slopePct.lt(20)), 0.14)
  .where(isCropland.and(slopePct.gte(20)).and(slopePct.lt(30)), 0.19)
  .where(isCropland.and(slopePct.gte(30)).and(slopePct.lt(50)), 0.25)
  .where(isCropland.and(slopePct.gte(50)), 0.33); // Captures everything >= 50%

// Clip datasets at the END to prevent edge-artifacts during slope calculation
var lulcClip = lulc.clip(jemma);
var slopePctClip = slopePct.clip(jemma);
var pFactorClip = pFactor.clip(jemma);

// ===============================
// 5. Visualization
// ===============================

Map.centerObject(jemma, 8);

// LULC display
Map.addLayer(lulcClip, {
  min: 1, max: 8,
  palette: ['yellow','green','lightgreen','orange','brown','blue','gray','black']
}, 'LULC', false); // Set to 'false' so it doesn't turn on automatically

// Slope display
Map.addLayer(slopePctClip, {
  min: 0, max: 60,
  palette: ['white','yellow','orange','red']
}, 'Slope (%)', false);

// P-factor visualization parameters
var pVisParams = {min: 0.1, max: 1, palette: ['green','yellow','red']};
Map.addLayer(pFactorClip, pVisParams, 'P-factor');

// ===============================
// 6. Map Legend Generation
// ===============================

// Create the legend panel
var legend = ui.Panel({
  style: {
    position: 'bottom-right',
    padding: '8px 15px',
    backgroundColor: 'rgba(255, 255, 255, 0.9)' // slightly transparent white
  }
});

// Create legend title
var legendTitle = ui.Label({
  value: 'RUSLE P-factor',
  style: {
    fontWeight: 'bold',
    fontSize: '16px',
    margin: '0 0 6px 0',
    padding: '0'
  }
});
legend.add(legendTitle);

// Create a color bar for the legend gradient
var makeColorBarParams = function(palette) {
  return {
    bbox: [0, 0, 1, 0.1],
    dimensions: '100x10',
    format: 'png',
    min: 0,
    max: 1,
    palette: palette,
  };
};

var colorBar = ui.Thumbnail({
  image: ee.Image.pixelLonLat().select(0),
  params: makeColorBarParams(pVisParams.palette),
  style: {stretch: 'horizontal', margin: '0px 8px', maxHeight: '24px'},
});

// Create a panel to hold the min and max numbers for the color bar
var legendLabels = ui.Panel({
  widgets: [
    ui.Label(pVisParams.min, {margin: '4px 8px'}),
    ui.Label(((pVisParams.max + pVisParams.min) / 2).toFixed(2), {margin: '4px 8px', textAlign: 'center', stretch: 'horizontal'}),
    ui.Label(pVisParams.max, {margin: '4px 8px'})
  ],
  layout: ui.Panel.Layout.flow('horizontal')
});

// Add the color bar and labels to the legend panel
legend.add(colorBar);
legend.add(legendLabels);

// Add descriptive text below the gradient bar
legend.add(ui.Label('• 0.10 - 0.33: Cropland (Slope-dependent)', {margin: '6px 0 0 0', fontSize: '11px', color: '#444'}));
legend.add(ui.Label('• 1.00: Other Land Uses', {margin: '2px 0 0 0', fontSize: '11px', color: '#444'}));

// Add the complete legend to the Map
Map.add(legend);

// ===============================
// 7. Export P-factor Map
// ===============================

Export.image.toDrive({
  image: pFactorClip,
  description: 'P_factor_Jemma_Basin_2025',
  folder: 'GEE_Exports',
  fileNamePrefix: 'P_factor_Jemma',
  region: jemma.geometry(),
  scale: 30,
  crs: 'EPSG:32637', // WGS 84 / UTM zone 37N
  maxPixels: 1e13
});

// ===============================
// 8. CALCULATE & EXPORT STATS TO EXCEL (CSV)
// ===============================

// Setup combined reducer for Min, Max, Mean, and Standard Deviation
var combinedReducer = ee.Reducer.min()
  .combine(ee.Reducer.max(), null, true)
  .combine(ee.Reducer.mean(), null, true) 
  .combine(ee.Reducer.stdDev(), null, true);

// Calculate statistics over the study area
// Selecting [0] and renaming to 'Value' ensures consistent column names in the output
var pFactorStats = pFactorClip.select([0], ['Value']).reduceRegion({
  reducer: combinedReducer,
  geometry: jemma.geometry(),
  scale: 30, // Using 30m resolution to match DEM and LULC processing
  crs: 'EPSG:32637', 
  maxPixels: 1e13,
  tileScale: 16 
});

// Extract Mean and Standard Deviation to calculate CV
var pMean = ee.Number(pFactorStats.get('Value_mean'));
var pSd = ee.Number(pFactorStats.get('Value_stdDev'));
var pCv = pSd.divide(pMean).multiply(100);

// Create a Feature to store the properties
var pFactorFeature = ee.Feature(null, {
  'Parameter': 'P_Factor_Support_Practice',
  'Min': pFactorStats.get('Value_min'),
  'Max': pFactorStats.get('Value_max'),
  'Area_Weighted_Mean': pMean,
  'Standard_Deviation_SD': pSd,
  'Coefficient_of_Variation_CV_Percent': pCv
});

// Wrap the feature in a FeatureCollection
var finalExportCollection = ee.FeatureCollection([pFactorFeature]);

// Export the FeatureCollection to Google Drive as a CSV
Export.table.toDrive({
  collection: finalExportCollection,
  description: 'P_Factor_Stats_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'P_Factor_Statistics_Jemma_2025',
  fileFormat: 'CSV' 
});