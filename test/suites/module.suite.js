const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ALL_LIFECYCLE_HOOKS = ['register', 'load', 'unload', 'unregister'];

function registerModuleContainerSuite(
    { generateModule, ModuleContainer, ModuleData },
    formatLabel = 'CJS'
) {
    describe(`ModuleContainer & generateModule (${formatLabel})`, () => {
        it('supports both generateModule() and direct new ModuleContainer() with optional fields omitted', async () => {
            for (const mod of [generateModule({}), new ModuleContainer({})]) {
                assert.equal(mod instanceof ModuleContainer, true);
                assert.equal(mod.data instanceof ModuleData, true);
                assert.equal(mod.status, 'idle');
                assert.deepEqual(mod.stash, {});
                assert.deepEqual(mod.data.getSnapshot(), {});
                assert.equal('execture' in mod, false);

                await mod.run('register');
                assert.equal(mod.status, 'registered');
                await mod.run('load');
                assert.equal(mod.status, 'running');

                await assert.rejects(
                    () => mod.execute('anyMethod'),
                    new Error('Method "anyMethod" is not defined on module')
                );

                await mod.run('unload');
                assert.equal(mod.status, 'registered');
                await mod.run('unregister');
                assert.equal(mod.status, 'idle');
            }
        });

        it('provides an isolated, frozen ModuleContext without polluting stash with .data', async () => {
            let capturedContext = null;
            const statusesInHooks = [];

            const mod = generateModule({
                data: () => ({ count: 10 }),
                stash: () => ({ cache: new Map(), data: 'user-owned-stash-field' }),
                register() {
                    capturedContext = this;
                    statusesInHooks.push(['register', this.status]);
                    this.stash.cache.set('init', 1);
                },
                load() {
                    statusesInHooks.push(['load', this.status]);
                },
                unload() {
                    statusesInHooks.push(['unload', this.status]);
                },
                unregister() {
                    statusesInHooks.push(['unregister', this.status]);
                },
                method: {
                    readAll() {
                        return {
                            count: this.data.get('count'),
                            stashDataProp: this.stash.data,
                            initVal: this.stash.cache.get('init'),
                            status: this.status,
                        };
                    },
                },
            });

            assert.equal(mod.stash.data, 'user-owned-stash-field');
            assert.throws(() => {
                'use strict';
                mod.status = 'running';
            }, TypeError);
            assert.throws(() => {
                'use strict';
                mod.data = null;
            }, TypeError);
            assert.throws(() => {
                'use strict';
                mod.stash = {};
            }, TypeError);

            await mod.run('register');
            assert.equal(Object.isFrozen(capturedContext), true);
            assert.throws(() => {
                'use strict';
                capturedContext.extra = 1;
            }, TypeError);
            await mod.run('load');

            const res = await mod.execute('readAll');
            assert.deepEqual(res, {
                count: 10,
                stashDataProp: 'user-owned-stash-field',
                initVal: 1,
                status: 'running',
            });

            await mod.run('unload');
            await mod.run('unregister');

            assert.deepEqual(statusesInHooks, [
                ['register', 'registering'],
                ['load', 'loading'],
                ['unload', 'unloading'],
                ['unregister', 'unregistering'],
            ]);
        });

        it('emits all 7-state transitions synchronously to onStatusChange() and persists across full re-registration cycles', async () => {
            let cycleCounter = 0;
            const disposerLog = [];
            const mod = generateModule({
                data: () => ({ cycle: ++cycleCounter, hits: 0 }),
                stash: () => ({ token: `token-${cycleCounter}` }),
                register() {
                    const c = cycleCounter;
                    this.onUnregister(() => {
                        disposerLog.push(`unreg-cycle-${c}`);
                    });
                },
                load() {
                    const c = cycleCounter;
                    this.onUnload(() => {
                        disposerLog.push(`unload-cycle-${c}`);
                    });
                },
                method: {
                    inspectAndHit() {
                        this.data.set('hits', this.data.get('hits') + 1);
                        return {
                            cycle: this.data.get('cycle'),
                            hits: this.data.get('hits'),
                            token: this.stash.token,
                        };
                    },
                },
            });

            const transitions = [];
            const unsubTemp = mod.onStatusChange((next, prev) => {
                transitions.push(`temp:${prev}->${next}`);
                unsubTemp();
            });
            const unsubMain = mod.onStatusChange((next, prev) => {
                transitions.push(`${prev}->${next}`);
            });

            // Cycle 1
            await mod.run('register');
            await mod.run('load');
            assert.deepEqual(await mod.execute('inspectAndHit'), {
                cycle: 1,
                hits: 1,
                token: 'token-1',
            });
            await mod.run('unload');
            await mod.run('unregister');

            // Cycle 2 (must operate on freshly recreated data & stash without cycle-1 residue)
            await mod.run('register');
            await mod.run('load');
            assert.deepEqual(await mod.execute('inspectAndHit'), {
                cycle: 2,
                hits: 1,
                token: 'token-2',
            });
            await mod.run('unload');
            await mod.run('unregister');

            unsubTemp();
            unsubMain();
            unsubMain();

            await mod.run('register'); // no longer recorded after unsubMain()

            assert.deepEqual(disposerLog, [
                'unload-cycle-1',
                'unreg-cycle-1',
                'unload-cycle-2',
                'unreg-cycle-2',
            ]);
            assert.deepEqual(transitions, [
                'temp:idle->registering',
                'idle->registering',
                'registering->registered',
                'registered->loading',
                'loading->running',
                'running->unloading',
                'unloading->registered',
                'registered->unregistering',
                'unregistering->idle',
                'idle->registering',
                'registering->registered',
                'registered->loading',
                'loading->running',
                'running->unloading',
                'unloading->registered',
                'registered->unregistering',
                'unregistering->idle',
            ]);
        });

        it('enforces the complete 7x4 (28-cell) lifecycle transition matrix and rejects all concurrent run() calls', async () => {
            let releaseGate;
            let hookExecutions = 0;

            const makeGate = () =>
                new Promise((resolve) => {
                    releaseGate = resolve;
                });

            const mod = generateModule({
                async register() {
                    hookExecutions += 1;
                    await makeGate();
                },
                async load() {
                    hookExecutions += 1;
                    await makeGate();
                },
                async unload() {
                    hookExecutions += 1;
                    await makeGate();
                },
                async unregister() {
                    hookExecutions += 1;
                    await makeGate();
                },
            });

            // 1. Steady 'idle': rejects load, unload, unregister (and unknown)
            for (const illegal of ['load', 'unload', 'unregister', 'unknown']) {
                await assert.rejects(
                    () => mod.run(illegal),
                    new Error(
                        `Invalid lifecycle transition: cannot run "${illegal}" while module status is "idle"`
                    )
                );
            }

            // 2. Transitional 'registering': rejects ALL 4 hooks
            const pRegister = mod.run('register');
            assert.equal(mod.status, 'registering');
            for (const cmd of ALL_LIFECYCLE_HOOKS) {
                await assert.rejects(
                    () => mod.run(cmd),
                    new Error(
                        `Invalid lifecycle transition: cannot run "${cmd}" while module status is "registering"`
                    )
                );
            }
            assert.equal(hookExecutions, 1);
            releaseGate();
            await pRegister;
            assert.equal(mod.status, 'registered');

            // 3. Steady 'registered': rejects register, unload
            for (const illegal of ['register', 'unload']) {
                await assert.rejects(
                    () => mod.run(illegal),
                    new Error(
                        `Invalid lifecycle transition: cannot run "${illegal}" while module status is "registered"`
                    )
                );
            }

            // 4. Transitional 'loading': rejects ALL 4 hooks
            const pLoad = mod.run('load');
            assert.equal(mod.status, 'loading');
            for (const cmd of ALL_LIFECYCLE_HOOKS) {
                await assert.rejects(
                    () => mod.run(cmd),
                    new Error(
                        `Invalid lifecycle transition: cannot run "${cmd}" while module status is "loading"`
                    )
                );
            }
            assert.equal(hookExecutions, 2);
            releaseGate();
            await pLoad;
            assert.equal(mod.status, 'running');

            // 5. Steady 'running': rejects register, load, unregister
            for (const illegal of ['register', 'load', 'unregister']) {
                await assert.rejects(
                    () => mod.run(illegal),
                    new Error(
                        `Invalid lifecycle transition: cannot run "${illegal}" while module status is "running"`
                    )
                );
            }

            // 6. Transitional 'unloading': rejects ALL 4 hooks
            const pUnload = mod.run('unload');
            assert.equal(mod.status, 'unloading');
            for (const cmd of ALL_LIFECYCLE_HOOKS) {
                await assert.rejects(
                    () => mod.run(cmd),
                    new Error(
                        `Invalid lifecycle transition: cannot run "${cmd}" while module status is "unloading"`
                    )
                );
            }
            assert.equal(hookExecutions, 3);
            releaseGate();
            await pUnload;
            assert.equal(mod.status, 'registered');

            // 7. Transitional 'unregistering': rejects ALL 4 hooks
            const pUnregister = mod.run('unregister');
            assert.equal(mod.status, 'unregistering');
            for (const cmd of ALL_LIFECYCLE_HOOKS) {
                await assert.rejects(
                    () => mod.run(cmd),
                    new Error(
                        `Invalid lifecycle transition: cannot run "${cmd}" while module status is "unregistering"`
                    )
                );
            }
            assert.equal(hookExecutions, 4);
            releaseGate();
            await pUnregister;
            assert.equal(mod.status, 'idle');
        });

        it('rolls back forward transitions (register / load) on sync/async errors with sequential LIFO disposer awaiting and AggregateError support', async () => {
            const log = [];
            let shouldFailRegister = true;
            let shouldFailLoad = true;
            let failDisposerOnRollback = true;

            const mod = generateModule({
                async register() {
                    this.onUnregister(async () => {
                        log.push('unreg-1:start');
                        await delay(5);
                        log.push('unreg-1:end');
                    });
                    this.onUnregister(async () => {
                        log.push('unreg-2:start');
                        await delay(10);
                        log.push('unreg-2:end');
                        if (failDisposerOnRollback) {
                            throw new Error('unreg-2 rollback error');
                        }
                    });
                    if (shouldFailRegister) {
                        throw new Error('register boom');
                    }
                },
                async load() {
                    this.onUnload(async () => {
                        log.push('unload-1:start');
                        await delay(5);
                        log.push('unload-1:end');
                    });
                    this.onUnload(async () => {
                        log.push('unload-2:start');
                        await delay(10);
                        log.push('unload-2:end');
                        if (failDisposerOnRollback) {
                            throw new Error('unload-2 rollback error');
                        }
                    });
                    if (shouldFailLoad) {
                        throw new Error('load boom');
                    }
                },
            });

            // 1. register fails + disposer fails -> sequential LIFO await + AggregateError + rolls back to 'idle'
            let regErr = null;
            try {
                await mod.run('register');
            } catch (err) {
                regErr = err;
            }
            assert.equal(mod.status, 'idle');
            assert.equal(regErr instanceof AggregateError, true);
            assert.equal(regErr.errors.length, 2);
            // Proves unreg-2 finished completely BEFORE unreg-1 started (sequential LIFO, not parallel)
            assert.deepEqual(log, [
                'unreg-2:start',
                'unreg-2:end',
                'unreg-1:start',
                'unreg-1:end',
            ]);

            log.length = 0;
            shouldFailRegister = false;
            failDisposerOnRollback = false;
            await mod.run('register');
            assert.equal(mod.status, 'registered');

            // 2. load fails (single error when disposers succeed) -> drains ONLY onUnload in sequential LIFO -> rolls back to 'registered'
            await assert.rejects(() => mod.run('load'), /load boom/);
            assert.equal(mod.status, 'registered');
            assert.deepEqual(log, [
                'unload-2:start',
                'unload-2:end',
                'unload-1:start',
                'unload-1:end',
            ]);

            // 3. load fails + disposer fails -> AggregateError + rolls back to 'registered'
            log.length = 0;
            failDisposerOnRollback = true;
            let loadErr = null;
            try {
                await mod.run('load');
            } catch (err) {
                loadErr = err;
            }
            assert.equal(mod.status, 'registered');
            assert.equal(loadErr instanceof AggregateError, true);
            assert.equal(loadErr.errors.length, 2);

            // 4. Retry load succeeds and register's onUnregister disposers remain intact
            log.length = 0;
            shouldFailLoad = false;
            failDisposerOnRollback = false;
            await mod.run('load');
            assert.equal(mod.status, 'running');

            await mod.run('unload');
            assert.deepEqual(log, [
                'unload-2:start',
                'unload-2:end',
                'unload-1:start',
                'unload-1:end',
            ]);
            log.length = 0;
            await mod.run('unregister');
            assert.deepEqual(log, [
                'unreg-2:start',
                'unreg-2:end',
                'unreg-1:start',
                'unreg-1:end',
            ]);
        });

        it('forces teardown landing on reverse transition errors (including factory reset errors)', async () => {
            const log = [];
            let dataFactoryCalls = 0;
            let stashFactoryCalls = 0;

            const mod = generateModule({
                data: () => {
                    dataFactoryCalls += 1;
                    return { count: 0 };
                },
                stash: () => {
                    stashFactoryCalls += 1;
                    return { tag: `stash-${stashFactoryCalls}` };
                },
                register() {
                    this.onUnregister(() => {
                        log.push('disposer:unreg');
                    });
                },
                load() {
                    this.data.set('count', 99);
                    this.stash.dirty = true;
                    this.onUnload(() => {
                        log.push('disposer:unload-1');
                    });
                    this.onUnload(() => {
                        log.push('disposer:unload-2');
                    });
                },
                async unload() {
                    log.push('hook:unload');
                    throw new Error('unload defect');
                },
                async unregister() {
                    log.push('hook:unregister');
                    throw new Error('unregister defect');
                },
            });

            await mod.run('register');
            await mod.run('load');

            const oldDataRef = mod.data;
            const oldStashRef = mod.stash;
            let staleListenerFired = false;
            oldDataRef.addListener('count', () => {
                staleListenerFired = true;
            });

            await assert.rejects(() => mod.run('unload'), /unload defect/);
            assert.equal(mod.status, 'registered');
            assert.deepEqual(log, [
                'hook:unload',
                'disposer:unload-2',
                'disposer:unload-1',
            ]);
            assert.equal(mod.data, oldDataRef);
            assert.equal(mod.data.get('count'), 99);
            assert.equal(mod.stash, oldStashRef);

            log.length = 0;
            await assert.rejects(() => mod.run('unregister'), /unregister defect/);
            assert.equal(mod.status, 'idle');
            assert.deepEqual(log, ['hook:unregister', 'disposer:unreg']);

            assert.notEqual(mod.data, oldDataRef);
            assert.notEqual(mod.stash, oldStashRef);
            assert.equal(dataFactoryCalls, 2);
            assert.equal(stashFactoryCalls, 2);
            assert.equal(mod.data.get('count'), 0);
            assert.equal(mod.stash.tag, 'stash-2');
            assert.equal('dirty' in mod.stash, false);

            oldDataRef.set('count', 123);
            assert.equal(staleListenerFired, false);

            // Faulty data() and stash() factories throwing during unregister reset STILL land in 'idle'
            let failFactories = false;
            const faultyResetMod = generateModule({
                data: () => {
                    if (failFactories) {
                        throw new Error('data factory reset error');
                    }
                    return {};
                },
                stash: () => {
                    if (failFactories) {
                        throw new Error('stash factory reset error');
                    }
                    return {};
                },
            });
            await faultyResetMod.run('register');
            failFactories = true;
            let resetErr = null;
            try {
                await faultyResetMod.run('unregister');
            } catch (err) {
                resetErr = err;
            }
            assert.equal(faultyResetMod.status, 'idle');
            assert.equal(resetErr instanceof AggregateError, true);
            assert.equal(resetErr.errors.length, 2);
        });

        it('enforces onUnload / onUnregister across all 7 states, validates function types, and aggregates multiple errors', async () => {
            let capturedCtx = null;
            const executedDisposers = [];

            const mod = generateModule({
                register() {
                    capturedCtx = this;
                    // 'registering': onUnload forbidden, onUnregister allowed
                    assert.throws(
                        () => this.onUnload(() => {}),
                        /Cannot register onUnload disposer while module status is "registering"/
                    );
                    assert.throws(
                        () => this.onUnregister(null),
                        new TypeError('Disposer must be a function')
                    );
                    this.onUnregister(() => {});
                },
                load() {
                    // 'loading': both allowed
                    assert.throws(
                        () => this.onUnload('not-a-fn'),
                        new TypeError('Disposer must be a function')
                    );
                    this.onUnload(() => {
                        executedDisposers.push('d1-ok');
                    });
                    this.onUnload(() => {
                        executedDisposers.push('d2-err');
                        throw new Error('disposer-2 failure');
                    });
                    this.onUnload(() => {
                        executedDisposers.push('d3-ok');
                    });
                    this.onUnregister(() => {});
                },
                unload() {
                    // 'unloading': both forbidden
                    assert.throws(
                        () => this.onUnload(() => {}),
                        /Cannot register onUnload disposer while module status is "unloading"/
                    );
                    assert.throws(
                        () => this.onUnregister(() => {}),
                        /Cannot register onUnregister disposer while module status is "unloading"/
                    );
                    throw new Error('hook-unload failure');
                },
                unregister() {
                    // 'unregistering': both forbidden
                    assert.throws(
                        () => this.onUnload(() => {}),
                        /Cannot register onUnload disposer while module status is "unregistering"/
                    );
                    assert.throws(
                        () => this.onUnregister(() => {}),
                        /Cannot register onUnregister disposer while module status is "unregistering"/
                    );
                },
                method: {
                    registerRuntimeDisposer() {
                        // 'running': both allowed
                        this.onUnload(() => {
                            executedDisposers.push('d4-err');
                            throw new Error('disposer-4 failure');
                        });
                        this.onUnregister(() => {});
                    },
                },
            });

            await mod.run('register');
            // 'registered': onUnload forbidden, onUnregister allowed
            assert.throws(
                () => capturedCtx.onUnload(() => {}),
                /Cannot register onUnload disposer while module status is "registered"/
            );
            capturedCtx.onUnregister(() => {});

            await mod.run('load');
            await mod.execute('registerRuntimeDisposer');

            let caught = null;
            try {
                await mod.run('unload');
            } catch (err) {
                caught = err;
            }

            assert.equal(mod.status, 'registered');
            assert.deepEqual(executedDisposers, [
                'd4-err',
                'd3-ok',
                'd2-err',
                'd1-ok',
            ]);
            assert.equal(caught instanceof AggregateError, true);
            assert.equal(caught.errors.length, 3);
            assert.equal(caught.errors[0].message, 'hook-unload failure');
            assert.equal(caught.errors[1].message, 'disposer-4 failure');
            assert.equal(caught.errors[2].message, 'disposer-2 failure');

            await mod.run('unregister');
            // 'idle': both forbidden
            assert.throws(
                () => capturedCtx.onUnload(() => {}),
                /Cannot register onUnload disposer while module status is "idle"/
            );
            assert.throws(
                () => capturedCtx.onUnregister(() => {}),
                /Cannot register onUnregister disposer while module status is "idle"/
            );
        });

        it('rethrows a single disposer error directly without wrapping in AggregateError when hook succeeds', async () => {
            const singleErr = new Error('only disposer failed');
            const mod = generateModule({
                load() {
                    this.onUnload(() => {
                        throw singleErr;
                    });
                },
            });

            await mod.run('register');
            await mod.run('load');

            let caught = null;
            try {
                await mod.run('unload');
            } catch (err) {
                caught = err;
            }
            assert.equal(caught, singleErr);
            assert.equal(mod.status, 'registered');
        });

        it('prevents listener leaks across repeated load -> unload -> load hot cycles via onUnload', async () => {
            let internalReactions = 0;
            let hostReactions = 0;

            const mod = generateModule({
                data: () => ({ count: 0 }),
                load() {
                    this.onUnload(
                        this.data.addListener('count', () => {
                            internalReactions += 1;
                        })
                    );
                },
                method: {
                    bump() {
                        this.data.set('count', this.data.get('count') + 1);
                    },
                },
            });

            mod.data.addListener('count', () => {
                hostReactions += 1;
            });

            await mod.run('register');
            for (let cycle = 0; cycle < 3; cycle += 1) {
                await mod.run('load');
                await mod.execute('bump');
                await mod.run('unload');
            }

            assert.equal(internalReactions, 3);
            assert.equal(hostReactions, 3);
        });

        it('guards execute() across all 7 states for both default and allowExecuteWhenNotRunning modes, plus method error propagation', async () => {
            let releaseGate;
            const makeGate = () =>
                new Promise((resolve) => {
                    releaseGate = resolve;
                });

            const createGatedModule = (options) =>
                generateModule(
                    {
                        async register() {
                            await makeGate();
                        },
                        async load() {
                            await makeGate();
                        },
                        async unload() {
                            await makeGate();
                        },
                        async unregister() {
                            await makeGate();
                        },
                        method: {
                            add(a, b) {
                                return a + b;
                            },
                            failSync() {
                                throw new Error('method sync error');
                            },
                            async failAsync() {
                                throw new Error('method async error');
                            },
                            nonFunctionField: 42,
                        },
                    },
                    options
                );

            // 1. Default strict mode: ONLY 'running' allows execute()
            const strictMod = createGatedModule();

            // 'idle'
            await assert.rejects(
                () => strictMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "idle" (expected "running")'
                )
            );

            // 'registering'
            const pReg1 = strictMod.run('register');
            await assert.rejects(
                () => strictMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "registering" (expected "running")'
                )
            );
            releaseGate();
            await pReg1;

            // 'registered'
            await assert.rejects(
                () => strictMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "registered" (expected "running")'
                )
            );

            // 'loading'
            const pLoad1 = strictMod.run('load');
            await assert.rejects(
                () => strictMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "loading" (expected "running")'
                )
            );
            releaseGate();
            await pLoad1;

            // 'running': valid methods succeed; method errors propagate while preserving 'running' status
            assert.equal(await strictMod.execute('add', 2, 3), 5);
            await assert.rejects(
                () => strictMod.execute('failSync'),
                /method sync error/
            );
            await assert.rejects(
                () => strictMod.execute('failAsync'),
                /method async error/
            );
            assert.equal(strictMod.status, 'running');

            await assert.rejects(
                () => strictMod.execute('missing'),
                new Error('Method "missing" is not defined on module')
            );
            await assert.rejects(
                () => strictMod.execute('nonFunctionField'),
                new Error('Method "nonFunctionField" is not defined on module')
            );
            await assert.rejects(
                () => strictMod.execute('toString'),
                new Error('Method "toString" is not defined on module')
            );

            // 'unloading'
            const pUnload1 = strictMod.run('unload');
            await assert.rejects(
                () => strictMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "unloading" (expected "running")'
                )
            );
            releaseGate();
            await pUnload1;

            // 'unregistering'
            const pUnreg1 = strictMod.run('unregister');
            await assert.rejects(
                () => strictMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "unregistering" (expected "running")'
                )
            );
            releaseGate();
            await pUnreg1;

            // 2. Relaxed mode: ONLY 'registered' and 'running' allow execute()
            const relaxedMod = createGatedModule({
                allowExecuteWhenNotRunning: true,
            });

            // 'idle' forbidden
            await assert.rejects(
                () => relaxedMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "idle" (expected "registered" or "running")'
                )
            );

            // 'registering' forbidden
            const pReg2 = relaxedMod.run('register');
            await assert.rejects(
                () => relaxedMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "registering" (expected "registered" or "running")'
                )
            );
            releaseGate();
            await pReg2;

            // 'registered' ALLOWED
            assert.equal(await relaxedMod.execute('add', 10, 20), 30);

            // 'loading' forbidden
            const pLoad2 = relaxedMod.run('load');
            await assert.rejects(
                () => relaxedMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "loading" (expected "registered" or "running")'
                )
            );
            releaseGate();
            await pLoad2;

            // 'running' ALLOWED
            assert.equal(await relaxedMod.execute('add', 30, 40), 70);

            // 'unloading' forbidden
            const pUnload2 = relaxedMod.run('unload');
            await assert.rejects(
                () => relaxedMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "unloading" (expected "registered" or "running")'
                )
            );
            releaseGate();
            await pUnload2;

            // 'unregistering' forbidden
            const pUnreg2 = relaxedMod.run('unregister');
            await assert.rejects(
                () => relaxedMod.execute('add', 1, 2),
                new Error(
                    'Cannot execute method "add" while module status is "unregistering" (expected "registered" or "running")'
                )
            );
            releaseGate();
            await pUnreg2;
        });

        it('validates lifecycleTimeoutMs and enforces timeout across all 4 hooks (rollback & forced teardown)', async () => {
            for (const badTimeout of [
                0,
                -50,
                1.5,
                Number.NaN,
                Number.POSITIVE_INFINITY,
            ]) {
                assert.throws(
                    () => generateModule({}, { lifecycleTimeoutMs: badTimeout }),
                    (err) =>
                        err instanceof RangeError &&
                        /Invalid lifecycleTimeoutMs/.test(err.message)
                );
            }

            const cleaned = [];
            let registerMode = 'sync-throw'; // 'sync-throw' | 'timeout' | 'ok'
            let hangLoad = true;

            const mod = generateModule(
                {
                    data: () => ({ value: 'initial' }),
                    stash: () => ({ dirty: false }),
                    register() {
                        this.onUnregister(() => {
                            cleaned.push(`unreg:${registerMode}`);
                        });
                        if (registerMode === 'sync-throw') {
                            throw new Error('sync throw under timeout config');
                        }
                        if (registerMode === 'timeout') {
                            return delay(150);
                        }
                        return delay(5);
                    },
                    async load() {
                        this.data.set('value', 'mutated');
                        this.stash.dirty = true;
                        this.onUnload(() => {
                            cleaned.push(hangLoad ? 'unload:rollback' : 'unload:teardown');
                        });
                        if (hangLoad) {
                            await delay(150);
                        }
                    },
                    async unload() {
                        await delay(150);
                    },
                    async unregister() {
                        await delay(150);
                    },
                },
                { lifecycleTimeoutMs: 25 }
            );

            // 1. Sync throw before timer allocation cleans up disposers and rolls back to 'idle'
            await assert.rejects(
                () => mod.run('register'),
                /sync throw under timeout config/
            );
            assert.equal(mod.status, 'idle');
            assert.deepEqual(cleaned, ['unreg:sync-throw']);

            // 2. 'register' timeout -> runs onUnregister disposer and rolls back to 'idle'
            cleaned.length = 0;
            registerMode = 'timeout';
            await assert.rejects(
                () => mod.run('register'),
                new Error('Lifecycle "register" timed out after 25ms')
            );
            assert.equal(mod.status, 'idle');
            assert.deepEqual(cleaned, ['unreg:timeout']);

            // 3. Fast 'register' within timeout succeeds
            cleaned.length = 0;
            registerMode = 'ok';
            await mod.run('register');
            assert.equal(mod.status, 'registered');

            // 4. 'load' timeout -> runs onUnload disposer and rolls back to 'registered'
            await assert.rejects(
                () => mod.run('load'),
                new Error('Lifecycle "load" timed out after 25ms')
            );
            assert.equal(mod.status, 'registered');
            assert.deepEqual(cleaned, ['unload:rollback']);

            // 5. Fast 'load' succeeds
            cleaned.length = 0;
            hangLoad = false;
            await mod.run('load');
            assert.equal(mod.status, 'running');

            // 6. 'unload' timeout -> forces onUnload cleanup and lands in 'registered'
            await assert.rejects(
                () => mod.run('unload'),
                new Error('Lifecycle "unload" timed out after 25ms')
            );
            assert.equal(mod.status, 'registered');
            assert.deepEqual(cleaned, ['unload:teardown']);

            // 7. 'unregister' timeout -> forces onUnregister cleanup, resets data & stash, and lands in 'idle'
            cleaned.length = 0;
            await assert.rejects(
                () => mod.run('unregister'),
                new Error('Lifecycle "unregister" timed out after 25ms')
            );
            assert.equal(mod.status, 'idle');
            assert.deepEqual(cleaned, ['unreg:ok']);
            assert.equal(mod.data.get('value'), 'initial');
            assert.equal(mod.stash.dirty, false);

            // 8. Missing hook under timeout config fast-paths cleanly
            const emptyHookMod = generateModule({}, { lifecycleTimeoutMs: 25 });
            await emptyHookMod.run('register');
            assert.equal(emptyHookMod.status, 'registered');
        });
    });
}

module.exports = { registerModuleContainerSuite };
