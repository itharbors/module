const cjsEntry = require('../dist/cjs/index.js');
const { registerModuleContainerSuite } = require('./suites/module.suite.js');

registerModuleContainerSuite(cjsEntry, 'CommonJS');
