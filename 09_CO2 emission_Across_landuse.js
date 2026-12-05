// ==============================================================================
// 1. DEFINE INPUTS & SETUP
// ==============================================================================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");
var co2_raw = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_CO2_Emissions_Map").clip(jemma);
var LULC1 = ee.Image("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_LULC_30m_P").clip(jemma);

var scale_resolution = 30; // 30m resolution

// ==============================================================================
// 2. MASK WATER BODIES FOR CO2 EMISSIONS
// ==============================================================================
// Water bodies = Class 7. We create a mask where LULC is NOT 7.
var validLandMask = LULC1.neq(7);

// Apply the mask so CO2 emissions are completely excluded over water bodies
var co2_emission = co2_raw.updateMask(validLandMask).rename('CO2_Emission_t_ha_yr');

// ==============================================================================
// 3. DEFINE LULC CLASSES (7 Classes)
// ==============================================================================
var classValuesList = ee.List([1, 2, 3, 4, 5, 6, 7]);
var classNamesList = ee.List([
  'Cropland',      // 1
  'Grazing land',  // 2
  'Bare land',     // 3
  'Shrub',         // 4
  'Forest',        // 5
  'Built up',      // 6 
  'Waterbody',     // 7 (CO2 Masked out)
]);

// Distinct colors for each of the 7 classes
var classPalette = [
  '#ffbb22', // 1: Cropland (Yellow/Orange)
  '#006400', // 2: Grazing land (Dark Green)
  '#7cfc00', // 3: Bare (Light Green)
  '#808000', // 4: Shrub (Olive Green)
  '#a52a2a', // 5: Forest (Brown)
  '#0000ff', // 6: Built up (Blue)
  '#cc0013', // 7: Waterbody (Red)
];

// ==============================================================================
// 4. PREPARE BASE IMAGES (AREA & ABSOLUTE CO2 EMISSION)
// ==============================================================================
// Create an image representing pixel area in Hectares
var pixelAreaHa = ee.Image.pixelArea().divide(10000).rename('Area_ha');

// Calculate absolute total CO2 emission (tons) per pixel (automatically inherits the mask)
var total_co2_img = co2_emission.multiply(pixelAreaHa).rename('Total_CO2_Emission_tons');

// ==============================================================================
// 5. CALCULATE OVERALL BASIN STATISTICS
// ==============================================================================
print('Calculating Overall Basin CO2 Statistics (Excluding Water)... Please wait.');

// Total Area of the entire basin
var totalAreaDict = pixelAreaHa.reduceRegion({
  reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});
var totalAreaHa = ee.Number(totalAreaDict.get('Area_ha'));

// Total CO2 Emission (Tons) - Masked areas excluded
var totalCO2Dict = total_co2_img.reduceRegion({
  reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});
var overallTotalCO2 = ee.Number(totalCO2Dict.get('Total_CO2_Emission_tons'));

// CO2 Rate Stats (Min, Max, Mean, SD) - Masked areas excluded
var overallRateStats = co2_emission.reduceRegion({
  reducer: ee.Reducer.minMax()
    .combine(ee.Reducer.mean(), '', true)
    .combine(ee.Reducer.stdDev(), '', true),
  geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
});

// Extract Overall Mean and SD to calculate CV
var meanOverall = ee.Number(overallRateStats.get('CO2_Emission_t_ha_yr_mean'));
var sdOverall = ee.Number(overallRateStats.get('CO2_Emission_t_ha_yr_stdDev'));

// Calculate Overall CV = (SD / Mean) * 100
var cvOverall = ee.Algorithms.If(
  meanOverall.eq(0), 
  0, 
  sdOverall.divide(meanOverall).multiply(100)
);

var overallStatsFC = ee.FeatureCollection([
  ee.Feature(null, {
    'Region': 'Entire Jemma Basin (Excluding Water)',
    'Total_Basin_Area_Ha': totalAreaHa,
    'Min_CO2_t_ha_yr': overallRateStats.get('CO2_Emission_t_ha_yr_min'),
    'Max_CO2_t_ha_yr': overallRateStats.get('CO2_Emission_t_ha_yr_max'),
    'Mean_CO2_t_ha_yr': meanOverall,
    'SD_CO2_t_ha_yr': sdOverall,
    'CV_CO2_Percent': cvOverall,
    'Total_CO2_Emission_Tons': overallTotalCO2
  })
]);

print('📊 OVERALL BASIN CO2 STATISTICS:', overallStatsFC);

// ==============================================================================
// 6. ZONAL STATISTICS BY LULC CLASS
// ==============================================================================
// Map over each LULC class to calculate area and CO2 stats
var zonalStats = classValuesList.map(function(val) {
  val = ee.Number(val);
  var idx = classValuesList.indexOf(val);
  var cName = classNamesList.get(idx);
  
  // Create a mask for the current LULC class
  var mask = LULC1.eq(val);
  
  // 1. Calculate Area for this class (Water area will still be calculated normally)
  var areaDict = pixelAreaHa.updateMask(mask).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });
  var classAreaHa = ee.Number(areaDict.get('Area_ha'));
  var areaPercent = classAreaHa.divide(totalAreaHa).multiply(100);
  
  // 2. Calculate Total Absolute CO2 Emission for this class
  // We use unmask(0) so that Class 7 (Water) evaluates to exactly 0 tons instead of causing math errors
  var totalEmissionDict = total_co2_img.unmask(0).updateMask(mask).reduceRegion({
    reducer: ee.Reducer.sum(), geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });
  var classTotalCO2 = ee.Number(totalEmissionDict.get('Total_CO2_Emission_tons'));
  var co2Percent = classTotalCO2.divide(overallTotalCO2).multiply(100);
  
  // 3. Calculate Mean/Min/Max/SD rate for this class (Safely returns null for masked classes)
  var rateStats = co2_emission.updateMask(mask).reduceRegion({
    reducer: ee.Reducer.minMax()
      .combine(ee.Reducer.mean(), '', true)
      .combine(ee.Reducer.stdDev(), '', true),
    geometry: jemma.geometry(), scale: scale_resolution, maxPixels: 1e13
  });

  // Extract raw Mean and SD (these will be null for Class 7 / Waterbody)
  var meanRaw = rateStats.get('CO2_Emission_t_ha_yr_mean');
  var sdRaw = rateStats.get('CO2_Emission_t_ha_yr_stdDev');
  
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
    'Min_CO2_t_ha_yr': rateStats.get('CO2_Emission_t_ha_yr_min'),
    'Max_CO2_t_ha_yr': rateStats.get('CO2_Emission_t_ha_yr_max'),
    'Mean_CO2_t_ha_yr': meanZonal,
    'SD_CO2_t_ha_yr': sdZonal,
    'CV_CO2_Percent': cvZonal,
    'Total_CO2_Emission_Tons': classTotalCO2,
    'CO2_Emission_Share_Percent': co2Percent
  });
});

var lulcStatsFC = ee.FeatureCollection(zonalStats);
print('📈 CO2 EMISSIONS BY LULC CLASS (Data Table):', lulcStatsFC);

// ==============================================================================
// 7. MAP VISUALIZATION & LEGEND
// ==============================================================================
Map.centerObject(jemma, 9);

// Visualization Parameters
var lulcVis = { min: 1, max: 7, palette: classPalette };
var co2Palette = ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'];

// Add Layers (Notice CO2 will now be invisible over Water)
Map.addLayer(co2_emission, {min: 0, max: 4, palette: co2Palette}, 'CO2 Emissions (Masked over Water)', false);
Map.addLayer(LULC1, lulcVis, 'Land Use / Land Cover (LULC)');
Map.addLayer(ee.Image().paint(jemma, 0, 2), {palette: ['black']}, 'Jemma Basin Boundary');

// Create Map Legend for LULC
var legend = ui.Panel({ style: {position: 'bottom-left', padding: '8px 15px'} });
var legendTitle = ui.Label({ value: 'LULC Classes', style: {fontWeight: 'bold', fontSize: '16px', margin: '0 0 4px 0'} });
legend.add(legendTitle);

// Retrieve local JS arrays for the legend loop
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

// Chart 1: Total CO2 Emissions per LULC Class
var co2Chart = ui.Chart.feature.byFeature({
  features: lulcStatsFC,
  xProperty: 'LULC_Class',
  yProperties: ['Total_CO2_Emission_Tons']
})
.setChartType('ColumnChart')
.setOptions({
  title: 'Total CO2 Emissions by LULC Class (Tons)',
  hAxis: {title: 'LULC Class', titleTextStyle: {italic: false, bold: true}},
  vAxis: {title: 'Total CO2 Emitted (Tons)', titleTextStyle: {italic: false, bold: true}},
  colors: ['#2171b5'], // Matching the dark blue of the map
  legend: {position: 'none'}
});
print(co2Chart);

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
  colors: ['#006400'], // Dark Green
  legend: {position: 'none'}
});
print(areaChart);

// ==============================================================================
// 9. EXPORT TASKS (Run via "Tasks" tab)
// ==============================================================================

// A. Export LULC Zonal Statistics Table (CSV)
Export.table.toDrive({
  collection: lulcStatsFC,
  description: 'Jemma_Basin_CO2_Emissions_by_LULC_Stats',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'LULC_Value', 
    'LULC_Class', 
    'Area_Hectares', 
    'Area_Share_Percent', 
    'Mean_CO2_t_ha_yr', 
    'Min_CO2_t_ha_yr', 
    'Max_CO2_t_ha_yr', 
    'SD_CO2_t_ha_yr',            // Added SD here
    'CV_CO2_Percent',            // Added CV here
    'Total_CO2_Emission_Tons', 
    'CO2_Emission_Share_Percent'
  ]
});

// B. Export Overall Basin Statistics Table (CSV)
Export.table.toDrive({
  collection: overallStatsFC,
  description: 'Jemma_Basin_Overall_CO2_Emissions_Stats',
  folder: 'GEE_Exports',
  fileFormat: 'CSV',
  selectors: [
    'Region', 
    'Total_Basin_Area_Ha', 
    'Mean_CO2_t_ha_yr', 
    'Min_CO2_t_ha_yr', 
    'Max_CO2_t_ha_yr', 
    'SD_CO2_t_ha_yr',            // Added SD here
    'CV_CO2_Percent',            // Added CV here
    'Total_CO2_Emission_Tons'
  ]
});

// C. Export the Masked CO2 Map (GeoTIFF)
Export.image.toDrive({
  image: co2_emission,
  description: 'Jemma_Basin_CO2_Emissions_Map_Masked',
  folder: 'GEE_Exports', 
  scale: scale_resolution, 
  region: jemma.geometry(), 
  crs: 'EPSG:32637', 
  maxPixels: 1e13
});