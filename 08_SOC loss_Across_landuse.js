// ==============================================================================
// 1. DEFINE INPUTS & SETUP
// ==============================================================================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");
var LULC1 = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_LULC_30m_P").clip(jemma);
var carbonloss_raw = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Carbonloss_last").clip(jemma);

var scale_resolution = 30; // 30m resolution

// ==============================================================================
// 2. MASK WATER BODIES FOR CARBON LOSS
// ==============================================================================
// Water bodies are Class 7. We create a mask where LULC is NOT equal to 7.
var nonWaterMask = LULC1.neq(7);

// Apply the mask so carbon loss is completely excluded over water bodies
var carbonloss = carbonloss_raw.updateMask(nonWaterMask).rename('Carbon_Loss_t_ha_yr');

// ==============================================================================
// 3. DEFINE LULC CLASSES (7 Classes)
// ==============================================================================
var classValuesList = ee.List([1, 2, 3, 4, 5, 6, 7]);
var classNamesList = ee.List([
  'Cropland',      // 1
  'Grazing land',  // 2
  'Bare land',     // 3
  'Shrub',         // 4
  'Forst land',    // 5
  'Builtup',       // 6 
  'Water bodies',  // 7 (Carbon Loss Masked out)
]);

// Distinct colors for each of the 7 classes
var classPalette = [
  '#ffbb22', // 1: Cropland (Yellow/Orange)
  '#006400', // 2: Grazing land (Dark Green)
  '#7cfc00', // 3: Bare land (Light Green)
  '#808000', // 4: Shrub (Olive Green)
  '#a52a2a', // 5: Forst land (Brown)
  '#0000ff', // 6: Builtup (Blue)
  '#cc0013', // 7: Water bodies (Red)
];

// ==============================================================================
// 4. PREPARE BASE IMAGES (AREA & ABSOLUTE CARBON LOSS)
// ==============================================================================
// Create an image representing pixel area in Hectares
var pixelAreaHa = ee.Image.pixelArea().divide(10000).rename('Area_ha');

// Calculate absolute total carbon loss (tons) per pixel (automatically inherits the water mask)
var total_carbonloss_img = carbonloss.multiply(pixelAreaHa).rename('Total_Carbon_Loss_tons');

// ==============================================================================
// 5. CALCULATE OVERALL BASIN STATISTICS
// ==============================================================================
print('Calculating Overall Basin Statistics (Excluding Water)... Please wait.');

// Total Area of the entire basin
var totalAreaDict = pixelAreaHa.reduceRegion({
  reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});
var totalAreaHa = ee.Number(totalAreaDict.get('Area_ha'));

// Total Carbon Loss (Tons) - Non-water area only
var totalCarbonLossDict = total_carbonloss_img.reduceRegion({
  reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});
var overallTotalCarbonLoss = ee.Number(totalCarbonLossDict.get('Total_Carbon_Loss_tons'));

// Carbon Loss Rate Stats (Min, Max, Mean, SD, Median, Skewness, Kurtosis) - Non-water area only
var overallRateStats = carbonloss.reduceRegion({
  reducer: ee.Reducer.minMax()
    .combine(ee.Reducer.mean(), '', true)
    .combine(ee.Reducer.stdDev(), '', true)
    .combine(ee.Reducer.median(), '', true)
    .combine(ee.Reducer.skew(), '', true)
    .combine(ee.Reducer.kurtosis(), '', true),
  geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});

// Extract Overall Mean and SD to calculate CV
var meanOverall = ee.Number(overallRateStats.get('Carbon_Loss_t_ha_yr_mean'));
var sdOverall = ee.Number(overallRateStats.get('Carbon_Loss_t_ha_yr_stdDev'));

// Calculate Overall CV = (SD / Mean) * 100
var cvOverall = ee.Algorithms.If(
  meanOverall.eq(0), 
  0, 
  sdOverall.divide(meanOverall).multiply(100)
);

var overallStatsFC = ee.FeatureCollection([
  ee.Feature(null, {
    'Region': 'Entire Jemma Basin (Excluding Water for Carbon Stats)',
    'Total_Basin_Area_Ha': totalAreaHa,
    'Min_Carbon_Loss_t_ha_yr': overallRateStats.get('Carbon_Loss_t_ha_yr_min'),
    'Max_Carbon_Loss_t_ha_yr': overallRateStats.get('Carbon_Loss_t_ha_yr_max'),
    'Mean_Carbon_Loss_t_ha_yr': meanOverall,
    'Median_Carbon_Loss_t_ha_yr': overallRateStats.get('Carbon_Loss_t_ha_yr_median'),
    'SD_Carbon_Loss_t_ha_yr': sdOverall,
    'CV_Carbon_Loss_Percent': cvOverall,
    'Skewness_Carbon_Loss': overallRateStats.get('Carbon_Loss_t_ha_yr_skew'),
    'Kurtosis_Carbon_Loss': overallRateStats.get('Carbon_Loss_t_ha_yr_kurtosis'),
    'Total_Carbon_Loss_Tons': overallTotalCarbonLoss
  })
]);

print('📊 OVERALL BASIN STATISTICS:', overallStatsFC);

// ==============================================================================
// 6. ZONAL STATISTICS BY LULC CLASS
// ==============================================================================
// Map over each LULC class to calculate area and carbon loss stats
var zonalStats = classValuesList.map(function(val) {
  val = ee.Number(val);
  var idx = classValuesList.indexOf(val);
  var cName = classNamesList.get(idx);
  
  // Create a mask for the current LULC class
  var mask = LULC1.eq(val);
  
  // 1. Calculate Area for this class (Water area will still be calculated)
  var areaDict = pixelAreaHa.updateMask(mask).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });
  var classAreaHa = ee.Number(areaDict.get('Area_ha'));
  var areaPercent = classAreaHa.divide(totalAreaHa).multiply(100);
  
  // 2. Calculate Total Absolute Carbon Loss for this class
  // We use unmask(0) so that Class 7 (Water) evaluates to exactly 0 tons instead of causing math errors
  var totalLossDict = total_carbonloss_img.unmask(0).updateMask(mask).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });
  var classTotalLoss = ee.Number(totalLossDict.get('Total_Carbon_Loss_tons'));
  var lossPercent = classTotalLoss.divide(overallTotalCarbonLoss).multiply(100);
  
  // 3. Calculate Mean/Min/Max/SD/Median/Skewness/Kurtosis rate for this class 
  var rateStats = carbonloss.updateMask(mask).reduceRegion({
    reducer: ee.Reducer.minMax()
      .combine(ee.Reducer.mean(), '', true)
      .combine(ee.Reducer.stdDev(), '', true)
      .combine(ee.Reducer.median(), '', true)
      .combine(ee.Reducer.skew(), '', true)
      .combine(ee.Reducer.kurtosis(), '', true),
    geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });

  // Extract raw Mean and SD (these will be null for Class 7 / Water)
  var meanRaw = rateStats.get('Carbon_Loss_t_ha_yr_mean');
  var sdRaw = rateStats.get('Carbon_Loss_t_ha_yr_stdDev');
  
  // Safely convert to ee.Number, defaulting to 0 if null
  var meanZonal = ee.Number(ee.Algorithms.If(ee.Algorithms.IsEqual(meanRaw, null), 0, meanRaw));
  var sdZonal = ee.Number(ee.Algorithms.If(ee.Algorithms.IsEqual(sdRaw, null), 0, sdRaw));
  
  // Calculate Zonal CV = (SD / Mean) * 100
  var cvZonal = ee.Algorithms.If(
    meanZonal.eq(0), 
    0, 
    sdZonal.divide(meanZonal).multiply(100)
  );

  return ee.Feature(null, {
    'LULC_Value': val,
    'LULC_Class': cName,
    'Area_Hectares': classAreaHa,
    'Area_Share_Percent': areaPercent,
    'Min_Carbon_Loss_t_ha_yr': rateStats.get('Carbon_Loss_t_ha_yr_min'),
    'Max_Carbon_Loss_t_ha_yr': rateStats.get('Carbon_Loss_t_ha_yr_max'),
    'Mean_Carbon_Loss_t_ha_yr': meanZonal,
    'Median_Carbon_Loss_t_ha_yr': rateStats.get('Carbon_Loss_t_ha_yr_median'),
    'SD_Carbon_Loss_t_ha_yr': sdZonal,
    'CV_Carbon_Loss_Percent': cvZonal,
    'Skewness_Carbon_Loss': rateStats.get('Carbon_Loss_t_ha_yr_skew'),
    'Kurtosis_Carbon_Loss': rateStats.get('Carbon_Loss_t_ha_yr_kurtosis'),
    'Total_Carbon_Loss_Tons': classTotalLoss,
    'Carbon_Loss_Share_Percent': lossPercent
  });
});

var lulcStatsFC = ee.FeatureCollection(zonalStats);
print('📈 CARBON LOSS BY LULC CLASS (Data Table):', lulcStatsFC);

// ==============================================================================
// 7. MAP VISUALIZATION & LEGEND
// ==============================================================================
Map.centerObject(jemma, 9);

var lulcVis = { min: 1, max: 7, palette: classPalette }; // Corrected max to 7
var carbonLossVis = { min: 0, max: 5, palette: ['#ffffcc', '#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#b10026'] };

// Add Layers (Notice Carbon Loss will now be invisible over Water Bodies)
Map.addLayer(carbonloss, carbonLossVis, 'Carbon Loss Rate (Masked over Water)', false);
Map.addLayer(LULC1, lulcVis, 'Land Use / Land Cover (LULC1)');
Map.addLayer(ee.Image().paint(jemma, 0, 2), {palette: ['black']}, 'Jemma Basin Boundary');

// Create Map Legend for LULC
var legend = ui.Panel({ style: {position: 'bottom-left', padding: '8px 15px'} });
var legendTitle = ui.Label({ value: 'LULC Classes', style: {fontWeight: 'bold', fontSize: '16px', margin: '0 0 4px 0'} });
legend.add(legendTitle);

var localNames = classNamesList.getInfo();
for (var i = 0; i < localNames.length; i++) {
  var colorBox = ui.Label({ style: {backgroundColor: classPalette[i], padding: '8px', margin: '0 0 4px 0'} });
  var description = ui.Label({ value: localNames[i], style: {margin: '0 0 4px 6px'} });
  legend.add(ui.Panel({ widgets: [colorBox, description], layout: ui.Panel.Layout.Flow('horizontal') }));
}
Map.add(legend);

// ==============================================================================
// 8. INTERACTIVE CHARTS (Printed to Console)
// ==============================================================================

// Chart 1: Total Carbon Loss per LULC Class
var carbonLossChart = ui.Chart.feature.byFeature({
  features: lulcStatsFC,
  xProperty: 'LULC_Class',
  yProperties: ['Total_Carbon_Loss_Tons']
})
.setChartType('ColumnChart')
.setOptions({
  title: 'Total Carbon Loss by LULC Class (Tons)',
  hAxis: {title: 'LULC Class', titleTextStyle: {italic: false, bold: true}},
  vAxis: {title: 'Total Carbon Loss (Tons)', titleTextStyle: {italic: false, bold: true}},
  colors: ['#fc4e2a'],
  legend: {position: 'none'}
});
print(carbonLossChart);

// Chart 2: Total Area per LULC Class
var areaChart = ui.Chart.feature.byFeature({
  features: lulcStatsFC,
  xProperty: 'LULC_Class',
  yProperties: ['Area_Hectares']
})
.setChartType('ColumnChart')
.setOptions({
  title: 'Total Area by LULC Class (Hectares)',
  hAxis: {title: 'LULC Class', titleTextStyle: {italic: false, bold: true}},
  vAxis: {title: 'Area (Hectares)', titleTextStyle: {italic: false, bold: true}},
  colors: ['#006400'],
  legend: {position: 'none'}
});
print(areaChart);

// ==============================================================================
// 9. EXPORT TASKS (Run via "Tasks" tab)
// ==============================================================================

// A. Export LULC Zonal Statistics Table (CSV)
Export.table.toDrive({
  collection: lulcStatsFC,
  description: 'Jemma_Basin_CarbonLoss_by_LULC_Stats',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'LULC_Value', 
    'LULC_Class', 
    'Area_Hectares', 
    'Area_Share_Percent', 
    'Mean_Carbon_Loss_t_ha_yr', 
    'Median_Carbon_Loss_t_ha_yr', // Added Median
    'Min_Carbon_Loss_t_ha_yr', 
    'Max_Carbon_Loss_t_ha_yr', 
    'SD_Carbon_Loss_t_ha_yr',     
    'CV_Carbon_Loss_Percent',     
    'Skewness_Carbon_Loss',       // Added Skewness
    'Kurtosis_Carbon_Loss',       // Added Kurtosis
    'Total_Carbon_Loss_Tons', 
    'Carbon_Loss_Share_Percent'
  ]
});

// B. Export Overall Basin Statistics Table (CSV)
Export.table.toDrive({
  collection: overallStatsFC,
  description: 'Jemma_Basin_Overall_CarbonLoss_Stats',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Region', 
    'Total_Basin_Area_Ha', 
    'Mean_Carbon_Loss_t_ha_yr', 
    'Median_Carbon_Loss_t_ha_yr', // Added Median
    'Min_Carbon_Loss_t_ha_yr', 
    'Max_Carbon_Loss_t_ha_yr', 
    'SD_Carbon_Loss_t_ha_yr',     
    'CV_Carbon_Loss_Percent',     
    'Skewness_Carbon_Loss',       // Added Skewness
    'Kurtosis_Carbon_Loss',       // Added Kurtosis
    'Total_Carbon_Loss_Tons'
  ]
});

// C. Export the Masked Carbon Loss Map (GeoTIFF)
Export.image.toDrive({
  image: carbonloss,
  description: 'Jemma_Basin_CarbonLoss_Map_Masked',
  folder: 'GEE_Exports', 
  scale: scale_resolution, 
  region: jemma.geometry(), 
  crs: 'EPSG:32637', 
  maxPixels: 1e13
});