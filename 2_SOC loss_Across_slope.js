// ==============================================================================
// 1. DEFINE INPUTS & CONSTANTS
// ==============================================================================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");
var soc_loss_raw = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Carbonloss_last");
var slopeClass_img = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_Slope_Classified_1-6");

// 🔴 NEW: Load your ESA LULC Map
var LULC1 = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_LULC_30m_P").clip(jemma);

// 🔴 NEW: Define the pixel value representing water 
var waterClassValue = 7; 

var scale_resolution = 30; // 30m resolution

// 🔴 NEW: Create a mask where pixels are NOT equal to water.
// This creates a binary image (1 = Land, 0 = Water)
var nonWaterMask = LULC1.neq(waterClassValue);

// Clip, rename, AND apply the non-water mask to the input images
var slopeClass = slopeClass_img.clip(jemma).rename('Slope_Class').updateMask(nonWaterMask);
var soc_loss_clipped = soc_loss_raw.clip(jemma).rename('SOC_Loss').updateMask(nonWaterMask);

// ==============================================================================
// 2. PREPARE SOC LOSS IMAGE & CALCULATE OVERALL STATISTICS
// ==============================================================================

// Total SOC Loss (tons/year) - per-hectare rate * pixel area in hectares
// 🔴 NEW: Mask the area image so water surface area is NOT counted
var pixelAreaHa = ee.Image.pixelArea().divide(10000).updateMask(nonWaterMask); 

var total_soc_image = soc_loss_clipped.multiply(pixelAreaHa).rename('Total_SOC_Loss_tons');

// Calculate OVERALL Basin Min, Max, Mean, SD, Median, Skewness, Kurtosis (water automatically excluded)
var overallStats = soc_loss_clipped.reduceRegion({
  reducer: ee.Reducer.minMax()
    .combine(ee.Reducer.mean(), '', true)
    .combine(ee.Reducer.stdDev(), '', true)
    .combine(ee.Reducer.median(), '', true)
    .combine(ee.Reducer.skew(), '', true)
    .combine(ee.Reducer.kurtosis(), '', true),
  geometry: jemma.geometry(),
  scale: scale_resolution,
  crs: 'EPSG:32637',
  maxPixels: 1e13
});

// Calculate OVERALL Basin Total (Needed for percentage calculations later)
var sumStats = total_soc_image.reduceRegion({
  reducer: ee.Reducer.sum(),
  geometry: jemma.geometry(),
  scale: scale_resolution,
  crs: 'EPSG:32637',
  maxPixels: 1e13
});
var totalSOC = ee.Number(sumStats.get('Total_SOC_Loss_tons'));

// Extract Overall Mean and SD to calculate CV
var meanOverall = ee.Number(overallStats.get('SOC_Loss_mean'));
var sdOverall = ee.Number(overallStats.get('SOC_Loss_stdDev'));

// Calculate Overall CV = (SD / Mean) * 100
var cvOverall = ee.Algorithms.If(
  meanOverall.eq(0), 
  0, 
  sdOverall.divide(meanOverall).multiply(100)
);

// Create a FeatureCollection for overall exports (matching the soil script)
var overallStatsFC = ee.FeatureCollection([
  ee.Feature(null, {
    'Region': 'Entire Jemma Basin (Excluding Water)',
    'Min_SOC_t_ha_yr': overallStats.get('SOC_Loss_min'),
    'Max_SOC_t_ha_yr': overallStats.get('SOC_Loss_max'),
    'Mean_SOC_t_ha_yr': meanOverall,
    'Median_SOC_t_ha_yr': overallStats.get('SOC_Loss_median'),
    'SD_SOC_t_ha_yr': sdOverall,
    'CV_SOC_Percent': cvOverall,
    'Skewness_SOC': overallStats.get('SOC_Loss_skew'),
    'Kurtosis_SOC': overallStats.get('SOC_Loss_kurtosis'),
    'Total_SOC_Lost_Tons': totalSOC
  })
]);

print('📊 --- OVERALL SOC LOSS STATISTICS (NO WATER) ---', overallStatsFC);

// ==============================================================================
// 3. CALCULATE ZONAL STATISTICS BY SLOPE CLASS (1 to 6)
// ==============================================================================
var classValues = ee.List([1, 2, 3, 4, 5, 6]);

// NOTE: You can change 'Class 1', etc., to your exact slope percentage ranges!
var classNames = ee.List(['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6']);

// Map over each slope class to calculate detailed statistics
var zonalStats = classValues.map(function(val) {
  val = ee.Number(val);
  var idx = classValues.indexOf(val);
  var cName = classNames.get(idx);
  
  // Isolate the current slope class
  var mask = slopeClass.eq(val);
  var soc_masked = soc_loss_clipped.updateMask(mask);
  var total_masked = total_soc_image.updateMask(mask);
  
  // Calculate Min, Max, Mean, SD, Median, Skewness, Kurtosis for this specific slope class
  var statsA = soc_masked.reduceRegion({
    reducer: ee.Reducer.minMax()
      .combine(ee.Reducer.mean(), '', true)
      .combine(ee.Reducer.stdDev(), '', true)
      .combine(ee.Reducer.median(), '', true)
      .combine(ee.Reducer.skew(), '', true)
      .combine(ee.Reducer.kurtosis(), '', true),
    geometry: jemma.geometry(),
    scale: scale_resolution,
    crs: 'EPSG:32637',
    maxPixels: 1e13
  });
  
  // Extract Zonal Mean and SD
  var meanZonal = ee.Number(statsA.get('SOC_Loss_mean'));
  var sdZonal = ee.Number(statsA.get('SOC_Loss_stdDev'));
  
  // Calculate Zonal CV = (SD / Mean) * 100
  var cvZonal = ee.Algorithms.If(
    meanZonal.eq(0), 
    0, 
    sdZonal.divide(meanZonal).multiply(100)
  );
  
  // Calculate total tons of Carbon lost for this specific slope class
  var statsTotal = total_masked.reduceRegion({
    reducer: ee.Reducer.sum(),
    geometry: jemma.geometry(),
    scale: scale_resolution,
    crs: 'EPSG:32637',
    maxPixels: 1e13
  });
  
  var sumVal = ee.Number(statsTotal.get('Total_SOC_Loss_tons'));
  var percentage = sumVal.divide(totalSOC).multiply(100);
  
  return ee.Feature(null, {
    'Slope_Class': cName,
    'Min_SOC_t_ha_yr': statsA.get('SOC_Loss_min'),
    'Max_SOC_t_ha_yr': statsA.get('SOC_Loss_max'),
    'Mean_SOC_t_ha_yr': meanZonal,
    'Median_SOC_t_ha_yr': statsA.get('SOC_Loss_median'),
    'SD_SOC_t_ha_yr': sdZonal,
    'CV_SOC_Percent': cvZonal,
    'Skewness_SOC': statsA.get('SOC_Loss_skew'),
    'Kurtosis_SOC': statsA.get('SOC_Loss_kurtosis'),
    'Total_SOC_Lost_Tons': sumVal,
    'Percentage_of_Basin_Loss': percentage
  });
});

var slopeStatsFC = ee.FeatureCollection(zonalStats);

print('📈 --- Carbon Loss Stats by Slope Class (1-6) (NO WATER) ---', slopeStatsFC);

// ==============================================================================
// 4. MAP VISUALIZATION
// ==============================================================================
Map.centerObject(jemma, 9);

var socPalette = ['#ffffcc', '#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#b10026'];
// Slope visualizer for 6 colors
var slopeVis = { min: 1, max: 6, palette: ['#1a9850', '#91cf60', '#d9ef8b', '#fee08b', '#fc8d59', '#d73027'] };

Map.addLayer(slopeClass, slopeVis, 'Slope Classes (Masked)', false);
Map.addLayer(soc_loss_clipped, {min: 0, max: 5, palette: socPalette}, 'SOC Loss Rate (Masked - t/ha/yr)');
Map.addLayer(ee.Image().paint(jemma, 0, 2), {palette: ['black']}, 'Jemma Basin Boundary');

// ==============================================================================
// 5. EXPORT TASKS
// ==============================================================================

// A. Export OVERALL Basin SOC Statistics (CSV)
Export.table.toDrive({
  collection: overallStatsFC,
  description: 'Jemma_Basin_Overall_SOC_Loss_NoWater',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Region',
    'Mean_SOC_t_ha_yr', 
    'Median_SOC_t_ha_yr',  // Added Median
    'Min_SOC_t_ha_yr', 
    'Max_SOC_t_ha_yr', 
    'SD_SOC_t_ha_yr', 
    'CV_SOC_Percent', 
    'Skewness_SOC',        // Added Skewness
    'Kurtosis_SOC',        // Added Kurtosis
    'Total_SOC_Lost_Tons'
  ]
});

// B. Export the ZONAL Statistics by Slope Table to Excel (CSV)
Export.table.toDrive({
  collection: slopeStatsFC,
  description: 'Jemma_Basin_SOC_Loss_By_Slope_Classified_NoWater',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Slope_Class', 
    'Mean_SOC_t_ha_yr', 
    'Median_SOC_t_ha_yr',  // Added Median
    'Min_SOC_t_ha_yr', 
    'Max_SOC_t_ha_yr', 
    'SD_SOC_t_ha_yr', 
    'CV_SOC_Percent', 
    'Skewness_SOC',        // Added Skewness
    'Kurtosis_SOC',        // Added Kurtosis
    'Total_SOC_Lost_Tons', 
    'Percentage_of_Basin_Loss'
  ]
});

// C. Export the SOC Loss Map to Drive as a GeoTIFF
Export.image.toDrive({
  image: soc_loss_clipped,
  description: 'Jemma_Basin_SOC_Loss_Map_NoWater',
  folder: 'GEE_Exports', 
  scale: scale_resolution, 
  region: jemma.geometry(),
  crs: 'EPSG:32637', 
  maxPixels: 1e13
});