// ==============================================================================
// 1. DEFINE INPUTS & SETUP
// ==============================================================================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");
var co2_raw = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_CO2_Emissions_Map_last").clip(jemma);
var slope_raw = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_Slope_Classified_1-6").clip(jemma);

// Your LULC Map
var LULC1 = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_LULC_30m_P").clip(jemma);

// Define the pixel value representing water. 
// LULC class for Water is 7. 
var waterClassValue = 7; 

var scale_resolution = 30; // 30m resolution

// Create a mask where pixels are NOT equal to water.
// This creates a binary image (1 = Land, 0 = Water)
var nonWaterMask = LULC1.neq(waterClassValue);

// Rename for clean variables AND apply the non-water mask
var co2_emission = co2_raw.rename('CO2_Emission_t_ha_yr').updateMask(nonWaterMask);
var slopeClass = slope_raw.rename('Slope_Class').updateMask(nonWaterMask);

// ==============================================================================
// 2. DEFINE SLOPE CLASSES (1 to 6)
// ==============================================================================
var classValuesList = ee.List([1, 2, 3, 4, 5, 6]);

// NOTE: You can change 'Class 1', etc., to your exact slope percentage ranges!
var classNamesList = ee.List([
  'Class 1', 
  'Class 2', 
  'Class 3', 
  'Class 4', 
  'Class 5', 
  'Class 6'
]);

// Distinct colors for each of the 6 slope classes (Flat/Green to Steep/Red)
var slopePalette = [
  '#1a9850', // 1: Flat/Gentle
  '#91cf60', // 2
  '#d9ef8b', // 3
  '#fee08b', // 4
  '#fc8d59', // 5
  '#d73027'  // 6: Steepest
];

// ==============================================================================
// 3. PREPARE BASE IMAGES (AREA & ABSOLUTE CO2 EMISSION)
// ==============================================================================
// Create an image representing pixel area in Hectares
// Mask the area image so water area is NOT counted in your total basin area!
var pixelAreaHa = ee.Image.pixelArea().divide(10000).rename('Area_ha').updateMask(nonWaterMask);

// Calculate absolute total CO2 emission (tons) per pixel
var total_co2_img = co2_emission.multiply(pixelAreaHa).rename('Total_CO2_Emission_tons');

// ==============================================================================
// 4. CALCULATE OVERALL BASIN STATISTICS
// ==============================================================================
print('Calculating Overall Basin CO2 Statistics... Please wait.');

// Total Area of the entire basin (now automatically excludes water)
var totalAreaDict = pixelAreaHa.reduceRegion({
  reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});
var totalAreaHa = ee.Number(totalAreaDict.get('Area_ha'));

// Total CO2 Emission (Tons) for the whole basin
var totalCO2Dict = total_co2_img.reduceRegion({
  reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});
var overallTotalCO2 = ee.Number(totalCO2Dict.get('Total_CO2_Emission_tons'));

// CO2 Rate Stats (Min, Max, Mean, SD, Median, Skewness, Kurtosis) for the whole basin
var overallRateStats = co2_emission.reduceRegion({
  reducer: ee.Reducer.minMax()
    .combine(ee.Reducer.mean(), '', true)
    .combine(ee.Reducer.stdDev(), '', true)
    .combine(ee.Reducer.median(), '', true)
    .combine(ee.Reducer.skew(), '', true)
    .combine(ee.Reducer.kurtosis(), '', true),
  geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});

// Extract Mean and SD to calculate CV for the overall basin
var meanOverall = ee.Number(overallRateStats.get('CO2_Emission_t_ha_yr_mean'));
var sdOverall = ee.Number(overallRateStats.get('CO2_Emission_t_ha_yr_stdDev'));

// Calculate Overall CV
var cvOverall = ee.Algorithms.If(
  meanOverall.eq(0), 
  0, 
  sdOverall.divide(meanOverall).multiply(100)
);

var overallStatsFC = ee.FeatureCollection([
  ee.Feature(null, {
    'Region': 'Entire Jemma Basin (Excluding Water)',
    'Total_Basin_Area_Ha': totalAreaHa,
    'Mean_CO2_t_ha_yr': meanOverall,
    'Median_CO2_t_ha_yr': overallRateStats.get('CO2_Emission_t_ha_yr_median'),
    'Min_CO2_t_ha_yr': overallRateStats.get('CO2_Emission_t_ha_yr_min'),
    'Max_CO2_t_ha_yr': overallRateStats.get('CO2_Emission_t_ha_yr_max'),
    'SD_CO2_t_ha_yr': sdOverall,
    'CV_CO2_Percent': cvOverall,
    'Skewness_CO2': overallRateStats.get('CO2_Emission_t_ha_yr_skew'),
    'Kurtosis_CO2': overallRateStats.get('CO2_Emission_t_ha_yr_kurtosis'),
    'Total_CO2_Emission_Tons': overallTotalCO2
  })
]);

print('📊 OVERALL BASIN CO2 STATISTICS:', overallStatsFC);

// ==============================================================================
// 5. ZONAL STATISTICS BY SLOPE CLASS
// ==============================================================================
// Map over each slope class to calculate area and CO2 stats
var zonalStats = classValuesList.map(function(val) {
  val = ee.Number(val);
  var idx = classValuesList.indexOf(val);
  var cName = classNamesList.get(idx);
  
  // Create a mask for the current slope class
  var mask = slopeClass.eq(val);
  
  // 1. Calculate Area for this class
  var areaDict = pixelAreaHa.updateMask(mask).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });
  var classAreaHa = ee.Number(areaDict.get('Area_ha'));
  var areaPercent = classAreaHa.divide(totalAreaHa).multiply(100);
  
  // 2. Calculate Total Absolute CO2 Emission for this class
  var totalEmissionDict = total_co2_img.updateMask(mask).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });
  var classTotalCO2 = ee.Number(totalEmissionDict.get('Total_CO2_Emission_tons'));
  var co2Percent = classTotalCO2.divide(overallTotalCO2).multiply(100);
  
  // 3. Calculate Mean/Min/Max/SD/Median/Skewness/Kurtosis rate for this class
  var rateStats = co2_emission.updateMask(mask).reduceRegion({
    reducer: ee.Reducer.minMax()
      .combine(ee.Reducer.mean(), '', true)
      .combine(ee.Reducer.stdDev(), '', true)
      .combine(ee.Reducer.median(), '', true)
      .combine(ee.Reducer.skew(), '', true)
      .combine(ee.Reducer.kurtosis(), '', true),
    geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });

  // Extract Zonal Mean and SD
  var meanZonal = ee.Number(rateStats.get('CO2_Emission_t_ha_yr_mean'));
  var sdZonal = ee.Number(rateStats.get('CO2_Emission_t_ha_yr_stdDev'));
  
  // Calculate Zonal CV
  var cvZonal = ee.Algorithms.If(
    meanZonal.eq(0), 
    0, 
    sdZonal.divide(meanZonal).multiply(100)
  );

  return ee.Feature(null, {
    'Slope_Value': val,
    'Slope_Class': cName,
    'Area_Hectares': classAreaHa,
    'Area_Share_Percent': areaPercent,
    'Mean_CO2_t_ha_yr': meanZonal,
    'Median_CO2_t_ha_yr': rateStats.get('CO2_Emission_t_ha_yr_median'),
    'Min_CO2_t_ha_yr': rateStats.get('CO2_Emission_t_ha_yr_min'),
    'Max_CO2_t_ha_yr': rateStats.get('CO2_Emission_t_ha_yr_max'),
    'SD_CO2_t_ha_yr': sdZonal,
    'CV_CO2_Percent': cvZonal,
    'Skewness_CO2': rateStats.get('CO2_Emission_t_ha_yr_skew'),
    'Kurtosis_CO2': rateStats.get('CO2_Emission_t_ha_yr_kurtosis'),
    'Total_CO2_Emission_Tons': classTotalCO2,
    'CO2_Emission_Share_Percent': co2Percent
  });
});

var slopeStatsFC = ee.FeatureCollection(zonalStats);
print('📈 CO2 EMISSIONS BY SLOPE CLASS (Data Table):', slopeStatsFC);

// ==============================================================================
// 6. MAP VISUALIZATION & LEGEND
// ==============================================================================
Map.centerObject(jemma, 9);

// Visualization Parameters
var slopeVis = { min: 1, max: 6, palette: slopePalette };
var co2Palette = ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'];

// Add Layers
Map.addLayer(co2_emission, {min: 0, max: 4, palette: co2Palette}, 'CO2 Emissions (Water Masked)', false);
Map.addLayer(slopeClass, slopeVis, 'Slope Classes (Water Masked)');
Map.addLayer(ee.Image().paint(jemma, 0, 2), {palette: ['black']}, 'Jemma Basin Boundary');

// Create Map Legend for Slope
var legend = ui.Panel({ style: {position: 'bottom-left', padding: '8px 15px'} });
var legendTitle = ui.Label({ value: 'Slope Classes', style: {fontWeight: 'bold', fontSize: '16px', margin: '0 0 4px 0'} });
legend.add(legendTitle);

// Retrieve local JS arrays for the legend loop
var localNames = classNamesList.getInfo();

for (var i = 0; i < localNames.length; i++) {
  var colorBox = ui.Label({ style: {backgroundColor: slopePalette[i], padding: '8px', margin: '0 0 4px 0'} });
  var description = ui.Label({ value: localNames[i], style: {margin: '0 0 4px 6px'} });
  legend.add(ui.Panel({ widgets: [colorBox, description], layout: ui.Panel.Layout.Flow('horizontal') }));
}
Map.add(legend);

// ==============================================================================
// 7. INTERACTIVE CHARTS (Printed to Console)
// ==============================================================================

// Chart 1: Total CO2 Emissions per Slope Class
var co2Chart = ui.Chart.feature.byFeature({
  features: slopeStatsFC,
  xProperty: 'Slope_Class',
  yProperties: ['Total_CO2_Emission_Tons']
})
.setChartType('ColumnChart')
.setOptions({
  title: 'Total CO2 Emissions by Slope Class (Tons)',
  hAxis: {title: 'Slope Class', titleTextStyle: {italic: false, bold: true}},
  vAxis: {title: 'Total CO2 Emitted (Tons)', titleTextStyle: {italic: false, bold: true}},
  colors: ['#2171b5'], // Dark blue matching CO2 map
  legend: {position: 'none'}
});
print(co2Chart);

// Chart 2: Total Area per Slope Class
var areaChart = ui.Chart.feature.byFeature({
  features: slopeStatsFC,
  xProperty: 'Slope_Class',
  yProperties: ['Area_Hectares']
})
.setChartType('ColumnChart')
.setOptions({
  title: 'Total Land Area by Slope Class (Hectares - Water Excluded)',
  hAxis: {title: 'Slope Class', titleTextStyle: {italic: false, bold: true}},
  vAxis: {title: 'Area (Hectares)', titleTextStyle: {italic: false, bold: true}},
  colors: ['#fc8d59'], // Orange matching steep slope color
  legend: {position: 'none'}
});
print(areaChart);

// ==============================================================================
// 8. EXPORT TASKS (Run via "Tasks" tab)
// ==============================================================================

// A. Export Slope Zonal Statistics Table (CSV)
Export.table.toDrive({
  collection: slopeStatsFC,
  description: 'Jemma_Basin_CO2_Emissions_by_Slope_Stats_NoWater',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Slope_Value', 'Slope_Class', 'Area_Hectares', 'Area_Share_Percent', 
    'Mean_CO2_t_ha_yr', 'Median_CO2_t_ha_yr', 'Min_CO2_t_ha_yr', 'Max_CO2_t_ha_yr', 
    'SD_CO2_t_ha_yr', 'CV_CO2_Percent', 'Skewness_CO2', 'Kurtosis_CO2',
    'Total_CO2_Emission_Tons', 'CO2_Emission_Share_Percent'
  ]
});

// B. Export Overall Basin Statistics Table (CSV)
Export.table.toDrive({
  collection: overallStatsFC,
  description: 'Jemma_Basin_Overall_CO2_Emissions_Stats_NoWater',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Region', 'Total_Basin_Area_Ha', 'Mean_CO2_t_ha_yr', 'Median_CO2_t_ha_yr', 
    'Min_CO2_t_ha_yr', 'Max_CO2_t_ha_yr', 'SD_CO2_t_ha_yr', 'CV_CO2_Percent', 
    'Skewness_CO2', 'Kurtosis_CO2', 'Total_CO2_Emission_Tons'
  ]
});

// C. Export the CO2 Map (GeoTIFF)
Export.image.toDrive({
  image: co2_emission,
  description: 'Jemma_Basin_CO2_Emissions_Map_NoWater',
  folder: 'GEE_Exports', scale: scale_resolution, region: jemma.geometry(), crs: 'EPSG:32637', maxPixels: 1e13
});