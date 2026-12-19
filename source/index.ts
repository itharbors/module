import { ModuleContainer } from './module.js';
import { ModuleData } from './module-data.js';
import type {
    DataChange,
    ModuleContainerOptions,
    ModuleContext,
    TData,
    TDisposer,
    TMethod,
    TModule,
    TModuleLifeCycle,
    TModuleLifeCycleKeys,
    TModuleStatus,
    TStash,
    TStatusListener,
} from './types.js';

/**
 * Create a new `ModuleContainer` instance with full zero-annotation generic inference.
 */
export function generateModule<
    Data extends TData = {},
    Stash extends TStash = {},
    Method extends TMethod = {},
>(
    module: TModule<Data, Stash, Method>,
    options?: ModuleContainerOptions
): ModuleContainer<Data, Stash, Method> {
    return new ModuleContainer<Data, Stash, Method>(module, options);
}

export { ModuleContainer, ModuleData };

export type {
    TModule,
    ModuleContext,
    ModuleContainerOptions,
    TModuleStatus,
    TModuleLifeCycle,
    TModuleLifeCycleKeys,
    DataChange,
    TDisposer,
    TStatusListener,
    TData,
    TStash,
    TMethod,
};
