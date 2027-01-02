require('electron').app.setPath('appData', process.env.ZOO_TEST_APP_DATA)
process.argv.splice(process.argv.indexOf('-r'), 2) // Keep the app path first.
