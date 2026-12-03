import * as vscode from "vscode";
import {mergeUnique} from "./core";
import {DEVICE_IDS} from "../constants";


const KEYS = {
    customDevices: "bilbo.customDevices",
    currentDeviceName: "bilbo.currentDeviceName",
    pinnedDevices: "bilbo.pinnedDevices",
};

export class Store {
    private pinUpdates: Promise<void> = Promise.resolve();

    constructor(private readonly state: vscode.Memento) {
    }

    get devices(): string[] {
        return mergeUnique(Object.keys(DEVICE_IDS), this.list(KEYS.customDevices));
    }

    get currentDeviceName(): string | undefined {
        return this.state.get(KEYS.currentDeviceName);
    }

    set currentDeviceName(name: string | undefined) {
        this.state.update(KEYS.currentDeviceName, name);
    }

    private list<T>(key: string): T[] {
        return this.state.get(key, []);
    }

    get pinnedDevices(): number[] {
        return this.list(KEYS.pinnedDevices);
    }

    setPinnedDevices(deviceId: number, pinned: boolean): Promise<void> {
        const update = this.pinUpdates.then(async () => {
            const pins = this.state.get<number[]>("bilbo.pinnedDevices", []);
            const ids = new Set(pins ?? []);

            if (pinned) ids.add(deviceId);
            else ids.delete(deviceId);

            await this.state.update(KEYS.pinnedDevices, [...ids]);
        });

        // Keep later updates usable if this update fails; the caller handles the error.
        this.pinUpdates = update.catch(() => {});
        return update;
    }

    isPinned(deviceName: number): boolean {
        return this.pinnedDevices.includes(deviceName);
    }

    hasPinnedDevices(): boolean {
        return this.pinnedDevices.length > 0;
    }
}