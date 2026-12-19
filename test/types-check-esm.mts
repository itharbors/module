import {
    generateModule,
    ModuleContainer,
    ModuleData,
    type TModuleStatus,
    type DataChange,
} from '@itharbors/module';

const mod = generateModule({
    data: () => ({ ready: false }),
    stash: () => ({ retries: 0 }),
    load() {
        this.stash.retries += 1;
        this.data.set('ready', true);
    },
    method: {
        isReady(): boolean {
            return this.data.get('ready');
        },
    },
});

async function checkEsmTypes() {
    const status: TModuleStatus = mod.status;
    const res: boolean = await mod.execute('isReady');
    mod.data.subscribe((changes: ReadonlyArray<DataChange<{ ready: boolean }>>) => {
        void changes;
    });
    void status;
    void res;
    void ModuleContainer;
    void ModuleData;
}

void checkEsmTypes;
