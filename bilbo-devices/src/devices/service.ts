import * as vscode from "vscode";
import {ContactAssignment, NetboxDevice, Page} from "../constants/types";
import { readApiFromFile } from "../utils/helpers";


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
        const token = readApiFromFile(cfg.get<string>("netbox.apiPath", ""));
        if (!token) {
            throw new Error("NetBox API token is not configured (setting 'bilbo-devices.netbox.apiPath').");
        }

        if (!nb_url && !/^https?:\/\//i.test(path)) {
            throw new Error("NetBox URL is not configured (setting 'bilbo-devices.netbox.url').");
        }

        // Pagination "next" links from NetBox are absolute URLs.
        const url = /^https?:\/\//i.test(path) ? path : `${nb_url.replace(/\/+$/, "")}${path}`;

        // console.log(`Fetching URL: ${url}`);
        // console.table({path, nb_url, url, token});


        let res: Response;
        try {
            res = await fetch(url, {
            headers: {
                // v1 tokens use "Token <key>". NetBox 4.5+ v2 tokens use "Bearer nbt_<key>.<token>".
                Authorization: token.startsWith("nbt_") ? `Bearer ${token}` : `Token ${token}`,
                Accept: "application/json",
            },
            });
        } catch (err) {
            console.error(`Network error fetching URL: ${url}`, err);
            throw new Error(`Request to ${url} failed: ${describeError(err)}`, {cause: err});
        }

        if (!res.ok) {
            const errorText = await res.text().catch(() => "");
            console.error(`Error fetching URL: ${url}`);
            console.error(`Status: ${res.status} ${res.statusText}`);
            console.error(`Response: ${errorText}`);
            const detail = extractDetail(errorText);
            throw new Error(`Request to ${url} failed with HTTP ${res.status} ${res.statusText}${detail ? `: ${detail}` : ""}`);
        }

        try {
            return await res.json() as T;
        } catch (err) {
            throw new Error(`Invalid JSON response from ${url}: ${describeError(err)}`, {cause: err});
        }
    }

    async getAll<T>(path: string, params: URLSearchParams): Promise<T[]> {
        params.set("limit", params.get("limit") ?? "500");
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

            const contacts = await this.contactsByDevice(devices.map(d => d.id));
            for (const d of devices) {
                d.assignments = contacts.get(d.id) ?? [];
            }

            this._error = undefined;
            if (devices !== this._devices) {
                this._devices = devices;
                this._onDidChange.fire(this._devices);
            }

        } catch (error) {
            this._error = error instanceof Error ? error : new Error(String(error));
            this._onDidChange.fire([]);
            console.error(error);
            vscode.window.showErrorMessage(`Failed to load devices: ${this._error.message}`);
        }
    }
}

/** Walks the `cause` chain (undici hides the real reason behind "fetch failed"). */
function describeError(err: unknown): string {
    const parts: string[] = [];
    const seen = new Set<unknown>();
    let cur: unknown = err;
    while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (cur instanceof Error) {
            const e = cur as Error & { code?: string; errors?: unknown[] };
            let msg = e.message || e.name;
            if (e.code && !msg.includes(e.code)) msg = `${e.code}: ${msg}`;
            if (Array.isArray(e.errors) && e.errors.length) {
                msg += ` (${e.errors.map(describeError).join("; ")})`;
            }
            parts.push(msg);
            cur = e.cause;
        } else {
            parts.push(String(cur));
            break;
        }
    }
    return parts.filter((p, i) => p !== parts[i - 1]).join(" → ") || "Unknown error";
}

function extractDetail(body: string): string {
    if (!body) return "";
    try {
        const json = JSON.parse(body);
        if (typeof json?.detail === "string") return json.detail;
        return JSON.stringify(json).slice(0, 300);
    } catch {
        return body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    }
}