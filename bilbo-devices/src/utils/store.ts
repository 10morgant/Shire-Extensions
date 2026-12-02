import * as vscode from "vscode";
import {mergeUnique} from "./core";
import {DEVICE_IDS} from "../constants";


const KEYS = {
    customDevices: "bilbo.customDevices",
    currentDeviceName: "bilbo.currentDeviceName"
};

export class Store {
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

    private list(key: string): string[] {
        return this.state.get(key, []);
    }
}