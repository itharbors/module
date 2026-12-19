const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

function registerModuleDataSuite(ModuleData, formatLabel = 'CJS') {
    describe(`ModuleData (${formatLabel})`, () => {
        it('reads existing and missing keys via get()', () => {
            const store = new ModuleData({ count: 1 });
            assert.equal(store.get('count'), 1);
            assert.equal(store.get('missing'), undefined);
        });

        it('updates values via set() and uses Object.is equality short-circuiting (+0/-0/NaN)', () => {
            const store = new ModuleData({
                num: 1,
                nanVal: Number.NaN,
                zero: +0,
            });

            const numEvents = [];
            const nanEvents = [];
            const zeroEvents = [];
            const txEvents = [];

            store.addListener('num', (val, prev) => numEvents.push([val, prev]));
            store.addListener('nanVal', (val, prev) => nanEvents.push([val, prev]));
            store.addListener('zero', (val, prev) => zeroEvents.push([val, prev]));
            store.subscribe((changes) => txEvents.push(changes));

            // Same primitive -> short-circuits
            store.set('num', 1);
            assert.equal(numEvents.length, 0);
            assert.equal(txEvents.length, 0);

            // NaN -> NaN -> Object.is(NaN, NaN) === true -> short-circuits
            store.set('nanVal', Number.NaN);
            assert.equal(nanEvents.length, 0);
            assert.equal(txEvents.length, 0);

            // +0 -> -0 -> Object.is(+0, -0) === false -> updates and emits frozen change payload
            store.set('zero', -0);
            assert.equal(Object.is(store.get('zero'), -0), true);
            assert.equal(zeroEvents.length, 1);
            assert.equal(Object.is(zeroEvents[0][0], -0), true);
            assert.equal(Object.is(zeroEvents[0][1], +0), true);
            assert.equal(txEvents.length, 1);
            assert.equal(Object.isFrozen(txEvents[0]), true);
            assert.equal(Object.isFrozen(txEvents[0][0]), true);
            assert.equal(txEvents[0][0].key, 'zero');

            // -0 -> +0 -> updates back to +0
            store.set('zero', +0);
            assert.equal(Object.is(store.get('zero'), +0), true);
            assert.equal(zeroEvents.length, 2);

            // Normal update + previously undefined key without listeners
            store.set('num', 42);
            assert.deepEqual(numEvents, [[42, 1]]);
            store.set('dynamicKey', 'hello');
            assert.equal(store.get('dynamicKey'), 'hello');
        });

        it('binds `this` inside normal function listeners to the ModuleData instance', () => {
            const store = new ModuleData({ count: 0 });
            let propThis = null;
            let subThis = null;

            store.addListener('count', function () {
                propThis = this;
            });
            store.subscribe(function () {
                subThis = this;
            });

            store.set('count', 1);
            assert.equal(propThis, store);
            assert.equal(subThis, store);
        });

        it('isolates listener snapshots during both property and global subscribe dispatch', () => {
            const store = new ModuleData({ count: 0 });
            const propOrder = [];
            const subOrder = [];

            let unsubPropB;
            const propA = () => {
                propOrder.push('A');
                store.removeListener('count', propA);
                store.addListener('count', () => {
                    propOrder.push('D');
                });
            };
            const propB = () => {
                propOrder.push('B');
                unsubPropB();
            };
            const propC = () => {
                propOrder.push('C');
            };

            store.addListener('count', propA);
            unsubPropB = store.addListener('count', propB);
            store.addListener('count', propC);

            let unsubSub2;
            const unsubSub1 = store.subscribe(() => {
                subOrder.push('S1');
                unsubSub1();
                // Removing S2 during S1 must STILL execute S2 in the current snapshotted pass
                unsubSub2();
                // Adding S3 during S1 must NOT execute S3 in the current pass
                store.subscribe(() => {
                    subOrder.push('S3');
                });
            });
            unsubSub2 = store.subscribe(() => {
                subOrder.push('S2');
            });

            store.set('count', 1);
            assert.deepEqual(propOrder, ['A', 'B', 'C']);
            assert.deepEqual(subOrder, ['S1', 'S2']);

            propOrder.length = 0;
            subOrder.length = 0;
            store.set('count', 2);
            assert.deepEqual(propOrder, ['C', 'D']);
            assert.deepEqual(subOrder, ['S3']);
        });

        it('maintains snapshot consistency across nested re-entrant mutations inside listeners', () => {
            const store = new ModuleData({ step: 0, derived: 0 });
            const snapshots = [];

            store.addListener('step', (next) => {
                snapshots.push(store.getSnapshot());
                if (next === 1) {
                    // Nested mutation inside listener
                    store.set('derived', 100);
                }
            });

            store.set('step', 1);
            assert.deepEqual(snapshots[0], { step: 1, derived: 0 });
            const finalSnap = store.getSnapshot();
            assert.deepEqual(finalSnap, { step: 1, derived: 100 });
            assert.notEqual(finalSnap, snapshots[0]);
        });

        it('returns slot-specific idempotent unsubscribe functions and handles post-clear unsubscription', () => {
            const store = new ModuleData({ count: 0 });
            let calls = 0;
            const sharedFn = () => {
                calls += 1;
            };
            const otherFn = () => {};

            const unsub1 = store.addListener('count', sharedFn);
            const unsub2 = store.addListener('count', sharedFn);

            store.removeListener('count', otherFn);

            store.set('count', 1);
            assert.equal(calls, 2);

            unsub1();
            unsub1();

            calls = 0;
            store.set('count', 2);
            assert.equal(calls, 1);

            store.removeListener('count', sharedFn);
            const unsub3 = store.addListener('count', sharedFn);
            unsub2();

            calls = 0;
            store.set('count', 3);
            assert.equal(calls, 1);

            unsub3();
            calls = 0;
            store.set('count', 4);
            assert.equal(calls, 0);

            const unsubAfterClear = store.addListener('count', sharedFn);
            store.clearListeners('count');
            unsubAfterClear();
            unsubAfterClear();

            store.removeListener('nonExistent', sharedFn);
        });

        it('performs two-phase atomic batch updates via patch() with Object.is and anti-tearing guarantees', () => {
            const store = new ModuleData({
                a: 1,
                b: 10,
                c: 100,
                nanVal: Number.NaN,
                zero: +0,
            });
            const observedDuringFieldListeners = [];
            const txLog = [];

            store.patch(null);
            store.patch(undefined);
            store.patch('not-an-object');

            store.addListener('a', (val, prev) => {
                observedDuringFieldListeners.push({
                    listener: 'a',
                    val,
                    prev,
                    bNow: store.get('b'),
                    zeroNow: store.get('zero'),
                    snap: store.getSnapshot(),
                });
            });

            store.addListener('b', (val, prev) => {
                observedDuringFieldListeners.push({
                    listener: 'b',
                    val,
                    prev,
                    aNow: store.get('a'),
                    snap: store.getSnapshot(),
                });
            });

            store.addListener('c', () => {
                throw new Error('Unchanged field c listener must not be called');
            });
            store.addListener('nanVal', () => {
                throw new Error('NaN -> NaN field listener must not be called');
            });

            store.subscribe((changes) => {
                txLog.push(changes);
            });

            const proto = { inherited: 999 };
            const patchPayload = Object.create(proto);
            patchPayload.a = 2;
            patchPayload.b = 20;
            patchPayload.c = 100; // unchanged
            patchPayload.nanVal = Number.NaN; // unchanged via Object.is
            patchPayload.zero = -0; // changed via Object.is(+0, -0) === false

            store.patch(patchPayload);

            assert.equal(observedDuringFieldListeners.length, 2);
            assert.equal(observedDuringFieldListeners[0].listener, 'a');
            assert.equal(observedDuringFieldListeners[0].bNow, 20);
            assert.equal(
                Object.is(observedDuringFieldListeners[0].zeroNow, -0),
                true
            );
            assert.equal(observedDuringFieldListeners[1].listener, 'b');
            assert.equal(observedDuringFieldListeners[1].aNow, 2);
            assert.equal(
                Object.is(
                    observedDuringFieldListeners[0].snap,
                    observedDuringFieldListeners[1].snap
                ),
                true
            );

            assert.equal(txLog.length, 1);
            assert.equal(Object.isFrozen(txLog[0]), true);
            assert.equal(Object.isFrozen(txLog[0][0]), true);
            assert.equal(txLog[0].length, 3);
            assert.deepEqual(
                txLog[0].map((c) => c.key),
                ['a', 'b', 'zero']
            );

            const snapBeforeNoop = store.getSnapshot();
            store.patch({ a: 2, b: 20, nanVal: Number.NaN, zero: -0 });
            store.patch({});
            assert.equal(txLog.length, 1);
            assert.equal(Object.is(store.getSnapshot(), snapBeforeNoop), true);
        });

        it('caches frozen snapshots in getSnapshot() and invalidates on set, patch, and touch', () => {
            const items = ['x'];
            const store = new ModuleData({ count: 0, items });

            const s1 = store.getSnapshot();
            const s2 = store.getSnapshot();
            assert.equal(Object.isFrozen(s1), true);
            assert.equal(Object.is(s1, s2), true);
            assert.throws(() => {
                'use strict';
                s1.count = 99;
            }, TypeError);

            store.set('count', 0);
            assert.equal(Object.is(store.getSnapshot(), s1), true);

            store.set('count', 1);
            const s3 = store.getSnapshot();
            assert.equal(Object.is(s3, s1), false);
            assert.equal(s3.count, 1);
            assert.equal(Object.is(store.getSnapshot(), s3), true);

            const touchEvents = [];
            const txEvents = [];
            store.addListener('items', (val, prev) => touchEvents.push([val, prev]));
            store.subscribe((changes) => txEvents.push(changes));

            items.push('y');
            store.touch('items');

            const s4 = store.getSnapshot();
            assert.equal(Object.is(s4, s3), false);
            assert.deepEqual(s4.items, ['x', 'y']);
            assert.equal(touchEvents.length, 1);
            assert.equal(touchEvents[0][0], items);
            assert.equal(touchEvents[0][1], items);
            assert.equal(Object.isFrozen(txEvents[0]), true);
            assert.equal(Object.isFrozen(txEvents[0][0]), true);
            assert.deepEqual(txEvents, [
                [{ key: 'items', value: items, legacy: items }],
            ]);
        });

        it('supports subscribe() unsubscription and selective/full clearListeners()', () => {
            const store = new ModuleData({ a: 1, b: 2 });
            let aCalls = 0;
            let bCalls = 0;
            let sub1Calls = 0;
            let sub2Calls = 0;

            store.addListener('a', () => {
                aCalls += 1;
            });
            store.addListener('b', () => {
                bCalls += 1;
            });

            const unsub1 = store.subscribe(() => {
                sub1Calls += 1;
                unsub1();
            });
            const unsub2 = store.subscribe(() => {
                sub2Calls += 1;
            });

            store.set('a', 10);
            assert.equal(aCalls, 1);
            assert.equal(sub1Calls, 1);
            assert.equal(sub2Calls, 1);

            unsub1();

            store.clearListeners('a');
            store.patch({ a: 20, b: 30 });
            assert.equal(aCalls, 1);
            assert.equal(bCalls, 1);
            assert.equal(sub1Calls, 1);
            assert.equal(sub2Calls, 2);

            store.clearListeners();
            unsub2();
            store.patch({ a: 30, b: 40 });
            assert.equal(aCalls, 1);
            assert.equal(bCalls, 1);
            assert.equal(sub2Calls, 2);
        });
    });
}

module.exports = { registerModuleDataSuite };
