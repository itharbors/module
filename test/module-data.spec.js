const { ModuleData } = require('../dist/cjs/index.js');
const { registerModuleDataSuite } = require('./suites/module-data.suite.js');

registerModuleDataSuite(ModuleData, 'CommonJS');
