// ===============================
// 1. LOAD STUDY AREA
// ===============================
var jemma = ee.FeatureCollection("projects/ee-kebedebekele19/assets/Thesis_files_jemma/Jemma_basin");

Map.centerObject(jemma, 7);
Map.addLayer(jemma, {}, 'Jemma Basin Outline', false); 

// ===============================
// 2. DEFINE TIME
// ===============================
var startYear = 1981;
var endYear = 2024; 
var numYears = endYear - startYear + 1; // 45 years

// ===============================
// 3. LOAD CHIRPS DATA
// ===============================
var rainfall = ee.ImageCollection("UCSB-CHG/CHIRPS/DAILY")
  .filterDate(ee.Date.fromYMD(startYear, 1, 1), ee.Date.fromYMD(endYear, 12, 31))
  .filterBounds(jemma);

// ===============================
// 4. MEAN ANNUAL RAINFALL (P)
// ===============================
// Sum all daily rainfall over the 45 years, then divide by the number of years
var totalRainfall = rainfall.sum();
var annualRainfall = totalRainfall.divide(numYears).clip(jemma).rename('Annual_Rainfall');

// ===============================
// 5. R-FACTOR (Hurni, 1985 formula for Ethiopia)
// ===============================
// Formula: R = -8.12 + (0.562 * P) 
// Where P is Mean Annual Rainfall in mm
var R = annualRainfall.multiply(0.562).subtract(8.12).rename('R_factor');

// Remove negative values (Just in case, though unlikely with standard rainfall)
R = R.where(R.lt(0), 0).clip(jemma);

// ===============================
// 6. DYNAMIC MAP VISUALIZATION & LEGEND
// ===============================
var palette = ['0000FF', '00FFFF', '00FF00', 'FFFF00', 'FFA500', 'FF0000']; // Blue, Cyan, Green, Yellow, Orange, Red

// Create a temporary legend panel to show while calculating
var legend = ui.Panel({
  style: { position: 'bottom-right', padding: '8px 15px', backgroundColor: 'white' }
});
legend.add(ui.Label('Calculating actual R-factor values...', {fontWeight: 'bold', color: 'gray'}));
Map.add(legend);

// Calculate the actual Min and Max values of the R-factor in the basin
var rStats = R.reduceRegion({
  reducer: ee.Reducer.minMax(),
  geometry: jemma.geometry(),
  scale: 5000, // Native CHIRPS scale
  maxPixels: 1e10
});

// Evaluate brings the actual numbers from the Google Server to your screen
rStats.evaluate(function(stats) {
  
  // Extract exact min and max
  var actualMin = stats.R_factor_min;
  var actualMax = stats.R_factor_max;
  
  print('Actual Minimum R-factor:', actualMin);
  print('Actual Maximum R-factor:', actualMax);

  // Add the perfectly stretched Layer to the Map
  Map.addLayer(R, {min: actualMin, max: actualMax, palette: palette}, 'R-factor (1981-2025)');

  // Clear the temporary "Calculating..." legend
  legend.clear();

  // Create the exact legend title
  var legendTitle = ui.Label({
    value: 'R-Factor (MJ mm/ha h yr)\nActual Min: ' + actualMin.toFixed(0) + '\nActual Max: ' + actualMax.toFixed(0),
    style: { fontWeight: 'bold', fontSize: '14px', margin: '0 0 8px 0', whiteSpace: 'pre-wrap' }
  });
  legend.add(legendTitle);

  // Calculate 6 exact intervals for the legend based on actual min/max
  var step = (actualMax - actualMin) / palette.length;
  
  var makeRow = function(color, name) {
    var colorBox = ui.Label({ style: { backgroundColor: '#' + color, padding: '8px', margin: '0 0 4px 0' }});
    var description = ui.Label({ value: name, style: { margin: '0 0 4px 6px' }});
    return ui.Panel({ widgets: [colorBox, description], layout: ui.Panel.Layout.Flow('horizontal')});
  };

  // Add dynamically generated classes to the legend
  for (var i = 0; i < palette.length; i++) {
    var rangeStart = actualMin + (i * step);
    var rangeEnd = actualMin + ((i + 1) * step);
    var className = rangeStart.toFixed(0) + ' - ' + rangeEnd.toFixed(0);
    legend.add(makeRow(palette[i], className));
  }
});

// ===============================
// 7. EXPORT R MAP
// ===============================
Export.image.toDrive({
  image: R,
  description: 'R_factor_Jemma_1981_2025_AnnualOnly',
  folder: 'GEE_Exports',
  fileNamePrefix: 'R_Jemma_AnnualMethod',
  region: jemma.geometry(),
  scale: 30, 
  crs: 'EPSG:32637',
  maxPixels: 1e13
});


// ===============================
// 8. CALCULATE & EXPORT STATS TO EXCEL (CSV)
// ===============================

// Combine reducers to calculate Min, Max, Mean, and SD in one go
var combinedReducer = ee.Reducer.min()
  .combine(ee.Reducer.max(), null, true)
  .combine(ee.Reducer.mean(), null, true)
  .combine(ee.Reducer.stdDev(), null, true);

// Function to calculate stats for an image and return a Feature
var calculateStats = function(img, rowName) {
  var stats = img.select([0], ['Value']).reduceRegion({
    reducer: combinedReducer,
    geometry: jemma.geometry(),
    scale: 5000,
    maxPixels: 1e10
  });
  
  var meanVal = ee.Number(stats.get('Value_mean'));
  var sdVal = ee.Number(stats.get('Value_stdDev'));
  var cvVal = sdVal.divide(meanVal).multiply(100); // CV = (SD / Mean) * 100
  
  return ee.Feature(null, {
    'Variable': rowName,
    'Min': stats.get('Value_min'),
    'Max': stats.get('Value_max'),
    'Mean': meanVal,
    'Standard_Deviation_SD': sdVal,
    'Coefficient_of_Variation_CV_Percent': cvVal
  });
};

// Calculate stats for Annual Rainfall
var statRainfall = calculateStats(annualRainfall, 'Mean_Annual_Rainfall_mm');

// Calculate stats for Annual R-Factor
var statR = calculateStats(R, 'Annual_R_Factor');

// Combine into one table
var finalExportCollection = ee.FeatureCollection([statRainfall, statR]);

// Export the table to Drive as a CSV file (opens perfectly in Excel)
Export.table.toDrive({
  collection: finalExportCollection,
  description: 'Annual_Rainfall_and_R_Stats_Jemma',
  folder: 'GEE_Exports',
  fileNamePrefix: 'Stats_AnnualRainfall_RFactor_Jemma',
  fileFormat: 'CSV' 
});