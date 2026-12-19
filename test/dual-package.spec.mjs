import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import * as esmEntry from '@itharbors/module';
import * as esmTypesRuntime from '../dist/esm/types.js';

const require = createRequire(import.meta.url);
const cjsEntry = require('@itharbors/module');
const cjsTypesRuntime = require('../dist/cjs/types.js');
const { registerModuleDataSuite } = require('./suites/module-data.suite.js');
const { registerModuleContainerSuite } = require('./suites/module.suite.js');

describe('Dual ESM + CommonJS package exports surface', () => {
    it('exports identical runtime symbols across ESM import and CommonJS require()', () => {
        assert.deepEqual(
            Object.keys(esmEntry).sort(),
            ['ModuleContainer', 'ModuleData', 'generateModule']
        );
        assert.deepEqual(
            Object.keys(cjsEntry).sort(),
            ['ModuleContainer', 'ModuleData', 'generateModule']
        );
        assert.deepEqual(Object.keys(esmTypesRuntime), []);
        assert.deepEqual(Object.keys(cjsTypesRuntime), []);
    });
});

// Run the full core test suites against the native ESM package entrypoint as well
registerModuleDataSuite(esmEntry.ModuleData, 'ESM');
registerModuleContainerSuite(esmEntry, 'ESM');
