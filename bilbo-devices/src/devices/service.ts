import * as vscode from "vscode";
import {NETBOX_TOKEN} from "../constants/main";
import {ContactAssignment, NetboxDevice, Page} from "../constants/types";


export class DeviceService implements vscode.Disposable {
    private readonly _onDidChange = new vscode.EventEmitter<readonly NetboxDevice[]>();
    readonly onDidChange = this._onDidChange.event;
    private timer?: NodeJS.Timeout;
    private inflight?: Promise<void>;

    constructor() {
    }

    private _devices: readonly NetboxDevice[] = [];

    get devices() {
        return this._devices;
    }

    private _error?: Error;

    get error() {
        return this._error;
    }

    refresh() {
        return (this.inflight ??= this.load().finally(() => (this.inflight = undefined)));   // Implementation for refreshing devices goes here
    }

    async nb<T>(path: string): Promise<T> {
        const cfg = vscode.workspace.getConfiguration("bilbo-devices");
        const nb_url = cfg.get<string>("netbox.url", "");
        const token = NETBOX_TOKEN;

        const url = `${nb_url}${path}`;

        console.log(`Fetching URL: ${url}`);
        console.table({path, nb_url, url, token});


        const res = await fetch(url, {
            headers: {
                // v1 tokens use "Token <key>". NetBox 4.5+ v2 tokens use "Bearer nbt_<key>.<token>".
                Authorization: token.startsWith("nbt_") ? `Bearer ${token}` : `Token ${token}`,
                Accept: "application/json",
            },
        });
        if (!res.ok) {
            throw new Error(`${res.status} ${res.statusText}: ${await res.text()}`);
        }
        return res.json() as Promise<T>;
    }

    async getAll<T>(path: string, params: URLSearchParams): Promise<T[]> {
        params.set("limit", params.get("limit") ?? "100");
        let url: string | null = `${path}?${params}`;
        const out: T[] = [];
        while (url) {
            const page: Page<T> = await this.nb(url);
            out.push(...page.results);
            url = page.next;
        }
        return out;
    }

    async searchDevices(filters: URLSearchParams): Promise<NetboxDevice[]> {
        return this.getAll<NetboxDevice>("/api/dcim/devices/", filters);
    }

    async contactsByDevice(deviceIds: number[]): Promise<Map<number, ContactAssignment[]>> {
        const byDevice = new Map<number, ContactAssignment[]>();
        for (let i = 0; i < deviceIds.length; i += 50) {
            const params = new URLSearchParams({object_type: "dcim.device"});
            for (const id of deviceIds.slice(i, i + 50)) params.append("object_id", String(id));

            for (const a of await this.getAll<ContactAssignment>("/api/tenancy/contact-assignments/", params)) {
                const list = byDevice.get(a.object_id) ?? [];
                list.push(a);
                byDevice.set(a.object_id, list);
            }
        }
        return byDevice;
    }

    startPolling(ms: number) {
        this.stopPolling();
        void this.refresh();
        this.timer = setInterval(() => void this.refresh(), ms);
    }

    stopPolling() {
        if (this.timer) clearInterval(this.timer);
    }

    dispose() {
        this.stopPolling();
        this._onDidChange.dispose();
    }

    private async load() {
        try {
            const cfg = vscode.workspace.getConfiguration("bilbo-devices");
            const filter = cfg.get<Record<string, string>>("netbox.filters", {});
            const params = new URLSearchParams(filter);   // feeds straight into your service

            const devices = await this.searchDevices(params);
            console.table({devices: devices.map(d => ({id: d.id, name: d.name, display: d.display, url: d.url, device_type: d.device_type}))});

            const contacts = await this.contactsByDevice(devices.map(d => d.id));
            for (const d of devices) {
                d.assignments = contacts.get(d.id) ?? [];
            }

            if (devices !== this._devices) {
                this._devices = devices;
                this._onDidChange.fire(this._devices);
            }

        } catch (error) {
            this._error = error as Error;
            this._onDidChange.fire([]);
            console.error(error);
        }
    }
}