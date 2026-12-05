// ==============================================================================
// 1. DEFINE INPUTS & CONSTANTS
// ==============================================================================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");
var soil_loss = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Soilloss_jemma");
var slopeClass_img = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_Slope_Classified_1-6");

// 🔴 NEW: Load your LULC Map
var LULC1 = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_LULC_30m_P").clip(jemma);

// 🔴 NEW: Define the pixel value representing water 
var waterClassValue = 7; 

var scale_resolution = 30; // 30m resolution

// 🔴 NEW: Create a mask where pixels are NOT equal to water.
// This creates a binary image (1 = Land, 0 = Water)
var nonWaterMask = LULC1.neq(waterClassValue);

// Rename, clip, AND apply the non-water mask to the input images
var soil_loss_clipped = soil_loss.clip(jemma).rename('Soil_Loss_t_ha_yr').updateMask(nonWaterMask);
var slopeClass = slopeClass_img.clip(jemma).rename('Slope_Class').updateMask(nonWaterMask);

// ==============================================================================
// 2. CALCULATE ABSOLUTE SOIL LOSS (TONS)
// ==============================================================================
// Calculate Total Absolute Soil Loss (tons/year) per pixel
// Formula: Soil Loss per hectare rate * pixel area in hectares
// 🔴 NEW: Mask the area image so water surface area is NOT counted
var pixelAreaHa = ee.Image.pixelArea().divide(10000).updateMask(nonWaterMask); 

var total_soil_image = soil_loss_clipped.multiply(pixelAreaHa).rename('Total_Soil_Loss_tons');

// ==============================================================================
// 3. CALCULATE OVERALL BASIN STATISTICS
// ==============================================================================
// Get Min, Max, Mean, SD, Median, Skewness, Kurtosis for the whole basin (water excluded automatically)
var overallStats = soil_loss_clipped.reduceRegion({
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

// Get Sum (Total tons) for the whole basin
var sumStats = total_soil_image.reduceRegion({
  reducer: ee.Reducer.sum(),
  geometry: jemma.geometry(),
  scale: scale_resolution,
  crs: 'EPSG:32637',
  maxPixels: 1e13
});
var totalSoil = ee.Number(sumStats.get('Total_Soil_Loss_tons'));

// Extract Mean and SD to calculate Coefficient of Variation (CV)
var meanOverall = ee.Number(overallStats.get('Soil_Loss_t_ha_yr_mean'));
var sdOverall = ee.Number(overallStats.get('Soil_Loss_t_ha_yr_stdDev'));

// Calculate CV = (SD / Mean) * 100. Included an 'If' condition to prevent dividing by zero.
var cvOverall = ee.Algorithms.If(
  meanOverall.eq(0), 
  0, 
  sdOverall.divide(meanOverall).multiply(100)
);

// Create a FeatureCollection for overall exports
var overallStatsFC = ee.FeatureCollection([
  ee.Feature(null, {
    'Region': 'Entire Jemma Basin (Excluding Water)',
    'Min_Soil_t_ha_yr': overallStats.get('Soil_Loss_t_ha_yr_min'),
    'Max_Soil_t_ha_yr': overallStats.get('Soil_Loss_t_ha_yr_max'),
    'Mean_Soil_t_ha_yr': meanOverall,
    'Median_Soil_t_ha_yr': overallStats.get('Soil_Loss_t_ha_yr_median'),
    'SD_Soil_t_ha_yr': sdOverall,
    'CV_Soil_Percent': cvOverall,
    'Skewness_Soil': overallStats.get('Soil_Loss_t_ha_yr_skew'),
    'Kurtosis_Soil': overallStats.get('Soil_Loss_t_ha_yr_kurtosis'),
    'Total_Soil_Loss_Tons': totalSoil
  })
]);

print('📊 --- OVERALL SOIL LOSS STATISTICS (NO WATER) ---', overallStatsFC);

// ==============================================================================
// 4. CALCULATE ZONAL STATISTICS BY SLOPE CLASS (1 to 6)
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
  var soil_masked = soil_loss_clipped.updateMask(mask);
  var total_masked = total_soil_image.updateMask(mask);
  
  // Calculate Min, Max, Mean, SD, Median, Skewness, Kurtosis for this specific slope class
  var statsA = soil_masked.reduceRegion({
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
  var meanZonal = ee.Number(statsA.get('Soil_Loss_t_ha_yr_mean'));
  var sdZonal = ee.Number(statsA.get('Soil_Loss_t_ha_yr_stdDev'));
  
  // Calculate Zonal CV
  var cvZonal = ee.Algorithms.If(
    meanZonal.eq(0), 
    0, 
    sdZonal.divide(meanZonal).multiply(100)
  );
  
  // Calculate total absolute tons of soil lost for this specific slope class
  var statsTotal = total_masked.reduceRegion({
    reducer: ee.Reducer.sum(),
    geometry: jemma.geometry(),
    scale: scale_resolution,
    crs: 'EPSG:32637',
    maxPixels: 1e13
  });
  
  var sumVal = ee.Number(statsTotal.get('Total_Soil_Loss_tons'));
  var percentage = sumVal.divide(totalSoil).multiply(100);
  
  return ee.Feature(null, {
    'Slope_Class': cName,
    'Min_Soil_t_ha_yr': statsA.get('Soil_Loss_t_ha_yr_min'),
    'Max_Soil_t_ha_yr': statsA.get('Soil_Loss_t_ha_yr_max'),
    'Mean_Soil_t_ha_yr': meanZonal,
    'Median_Soil_t_ha_yr': statsA.get('Soil_Loss_t_ha_yr_median'),
    'SD_Soil_t_ha_yr': sdZonal,
    'CV_Soil_Percent': cvZonal,
    'Skewness_Soil': statsA.get('Soil_Loss_t_ha_yr_skew'),
    'Kurtosis_Soil': statsA.get('Soil_Loss_t_ha_yr_kurtosis'),
    'Total_Soil_Loss_Tons': sumVal,
    'Percentage_of_Total_Soil_Loss': percentage
  });
});

var slopeStatsFC = ee.FeatureCollection(zonalStats);
print('📈 --- SOIL LOSS BY SLOPE CLASS (1-6) (NO WATER) ---', slopeStatsFC);

// ==============================================================================
// 5. MAP VISUALIZATION
// ==============================================================================
Map.centerObject(jemma, 9);

// Updated visualization for 6 distinct slope classes
var slopeVis = { min: 1, max: 6, palette: ['#1a9850', '#91cf60', '#d9ef8b', '#fee08b', '#fc8d59', '#d73027'] };
var soilLossVis = { min: 0, max: 50, palette: ['008000', 'FFFF00', 'FFA500', 'FF0000', '8B0000'] };

Map.addLayer(slopeClass, slopeVis, 'Slope Classes (Masked)', false);
Map.addLayer(soil_loss_clipped, soilLossVis, 'Soil Loss (Masked - t/ha/yr)');
Map.addLayer(ee.Image().paint(jemma, 0, 2), {palette: ['black']}, 'Jemma Basin Boundary');

// ==============================================================================
// 6. EXPORT TASKS (Run via "Tasks" tab)
// ==============================================================================

// A. Export OVERALL Basin Statistics (CSV)
Export.table.toDrive({
  collection: overallStatsFC,
  description: 'Jemma_Basin_Overall_Soil_Loss_NoWater',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Region',
    'Mean_Soil_t_ha_yr', 
    'Median_Soil_t_ha_yr',  // Added Median
    'Min_Soil_t_ha_yr', 
    'Max_Soil_t_ha_yr', 
    'SD_Soil_t_ha_yr', 
    'CV_Soil_Percent',      
    'Skewness_Soil',        // Added Skewness
    'Kurtosis_Soil',        // Added Kurtosis
    'Total_Soil_Loss_Tons'
  ]
});

// B. Export ZONAL Statistics by Slope Table (CSV)
Export.table.toDrive({
  collection: slopeStatsFC,
  description: 'Jemma_Basin_Soil_Loss_By_Slope_Classified_NoWater',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Slope_Class', 
    'Mean_Soil_t_ha_yr', 
    'Median_Soil_t_ha_yr',  // Added Median
    'Min_Soil_t_ha_yr', 
    'Max_Soil_t_ha_yr', 
    'SD_Soil_t_ha_yr', 
    'CV_Soil_Percent',      
    'Skewness_Soil',        // Added Skewness
    'Kurtosis_Soil',        // Added Kurtosis
    'Total_Soil_Loss_Tons', 
    'Percentage_of_Total_Soil_Loss'
  ]
});

// C. Export the Soil Loss Map (GeoTIFF)
Export.image.toDrive({
  image: soil_loss_clipped,
  description: 'Jemma_Basin_Soil_Loss_Map_NoWater',
  folder: 'GEE_Exports', 
  scale: scale_resolution, 
  region: jemma.geometry(),
  crs: 'EPSG:32637', 
  maxPixels: 1e13
});