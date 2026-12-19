import type { DataChange, TData } from './types.js';

interface PropertyListenerEntry<V> {
    readonly fn: (value: V, legacy: V) => void;
}

interface SubscriberEntry<Data extends TData> {
    readonly fn: (changes: ReadonlyArray<DataChange<Data>>) => void;
}

/**
 * Atomic reactive key-value state store with snapshot caching and safe event dispatch.
 */
export class ModuleData<Data extends TData = {}> {
    private _data: Data;
    private _snapshot: Readonly<Data> | null = null;
    private _propertyListeners = new Map<keyof Data, Array<PropertyListenerEntry<any>>>();
    private _subscribers: Array<SubscriberEntry<Data>> = [];

    constructor(data: Data) {
        this._data = data;
    }

    /**
     * Read the current value for `key`.
     */
    public get<K extends keyof Data>(key: K): Data[K] {
        return this._data[key];
    }

    /**
     * Update `key` if `!Object.is(prev, value)`, invalidate snapshot cache,
     * and notify property and transaction listeners.
     */
    public set<K extends keyof Data>(key: K, value: Data[K]): void {
        const legacy = this._data[key];
        if (Object.is(legacy, value)) {
            return;
        }
        this._data[key] = value;
        this._snapshot = null;

        const change: DataChange<Data, K> = Object.freeze({
            key,
            value,
            legacy,
        });
        this._emitProperty(key, value, legacy);
        this._emitSubscribers(Object.freeze([change]));
    }

    /**
     * Perform a two-phase atomic batch update across multiple fields.
     * Phase 1 writes all changed fields and invalidates the snapshot cache;
     * Phase 2 dispatches per-field listeners in order and fires global subscribers once.
     */
    public patch(partial: Partial<Data>): void {
        if (!partial || typeof partial !== 'object') {
            return;
        }

        const changes: Array<DataChange<Data>> = [];
        for (const rawKey in partial) {
            if (!Object.prototype.hasOwnProperty.call(partial, rawKey)) {
                continue;
            }
            const key = rawKey as keyof Data;
            const value = partial[key] as Data[keyof Data];
            const legacy = this._data[key];
            if (!Object.is(legacy, value)) {
                changes.push(
                    Object.freeze({
                        key,
                        value,
                        legacy,
                    })
                );
            }
        }

        if (changes.length === 0) {
            return;
        }

        // Phase 1: atomic write + snapshot invalidation
        for (const change of changes) {
            this._data[change.key] = change.value;
        }
        this._snapshot = null;

        // Phase 2: notify property listeners, then global transaction subscribers once
        for (const change of changes) {
            this._emitProperty(change.key, change.value, change.legacy);
        }
        this._emitSubscribers(Object.freeze(changes));
    }

    /**
     * Force-notify listeners for `key` (e.g., after in-place mutation of a reference value)
     * and invalidate the cached snapshot reference.
     */
    public touch<K extends keyof Data>(key: K): void {
        const current = this._data[key];
        this._snapshot = null;

        const change: DataChange<Data, K> = Object.freeze({
            key,
            value: current,
            legacy: current,
        });
        this._emitProperty(key, current, current);
        this._emitSubscribers(Object.freeze([change]));
    }

    /**
     * Return a shallowly frozen snapshot of the current data.
     * Preserves strict `Object.is` reference identity until a mutation or `touch` occurs.
     */
    public getSnapshot(): Readonly<Data> {
        if (this._snapshot === null) {
            this._snapshot = Object.freeze({ ...this._data });
        }
        return this._snapshot;
    }

    /**
     * Subscribe to changes on a single property `key`.
     * Returns an idempotent unsubscribe function bound strictly to this registration slot.
     */
    public addListener<K extends keyof Data>(
        key: K,
        handle: (value: Data[K], legacy: Data[K]) => void
    ): () => void {
        let list = this._propertyListeners.get(key);
        if (!list) {
            list = [];
            this._propertyListeners.set(key, list);
        }
        const entry: PropertyListenerEntry<Data[K]> = { fn: handle };
        list.push(entry);

        let disposed = false;
        return () => {
            if (disposed) {
                return;
            }
            disposed = true;
            const currentList = this._propertyListeners.get(key);
            if (!currentList) {
                return;
            }
            const index = currentList.indexOf(entry);
            if (index !== -1) {
                currentList.splice(index, 1);
            }
        };
    }

    /**
     * Remove the first matching property listener for `key` by function reference.
     */
    public removeListener<K extends keyof Data>(
        key: K,
        handle: (value: Data[K], legacy: Data[K]) => void
    ): void {
        const list = this._propertyListeners.get(key);
        if (!list) {
            return;
        }
        const index = list.findIndex((entry) => entry.fn === handle);
        if (index !== -1) {
            list.splice(index, 1);
        }
    }

    /**
     * Subscribe to atomic data transactions (`set`, `patch`, `touch`).
     * Invoked at most once per transaction with a readonly array of actual changes.
     * Returns an idempotent unsubscribe function.
     */
    public subscribe(
        listener: (changes: ReadonlyArray<DataChange<Data>>) => void
    ): () => void {
        const entry: SubscriberEntry<Data> = { fn: listener };
        this._subscribers.push(entry);

        let disposed = false;
        return () => {
            if (disposed) {
                return;
            }
            disposed = true;
            const index = this._subscribers.indexOf(entry);
            if (index !== -1) {
                this._subscribers.splice(index, 1);
            }
        };
    }

    /**
     * Clear listeners for a specific `key`, or clear all property and global subscribers when omitted.
     */
    public clearListeners<K extends keyof Data>(key?: K): void {
        if (key !== undefined) {
            this._propertyListeners.delete(key);
            return;
        }
        this._propertyListeners.clear();
        this._subscribers = [];
    }

    private _emitProperty<K extends keyof Data>(
        key: K,
        value: Data[K],
        legacy: Data[K]
    ): void {
        const list = this._propertyListeners.get(key);
        if (!list || list.length === 0) {
            return;
        }
        const snapshot = [...list];
        for (const entry of snapshot) {
            entry.fn.call(this, value, legacy);
        }
    }

    private _emitSubscribers(changes: ReadonlyArray<DataChange<Data>>): void {
        if (this._subscribers.length === 0) {
            return;
        }
        const snapshot = [...this._subscribers];
        for (const entry of snapshot) {
            entry.fn.call(this, changes);
        }
    }
}
