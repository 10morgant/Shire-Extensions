import {openLink} from "../utils/helpers";
import {DEVICE_URL_TEMPLATE} from "../constants";
import {DeviceNode, NetboxDevice} from "../constants/types";
import * as vscode from "vscode";

export function deviceUrl(
    device: DeviceNode | undefined,
    // ids: Readonly<Record<string, string>> = DEVICE_IDS,
    template: string = DEVICE_URL_TEMPLATE,
): string | undefined {
    if (!device) return undefined;
    return template.replace("{id}", encodeURIComponent(device.id));
}

export async function openDevicePage(node?: DeviceNode) {
    if (!node) return;
    await openLink(deviceUrl(node), `Failed to generate URL for "${node.display}".`);
}

export function updateHeader(treeView: vscode.TreeView<DeviceNode>, devices: readonly NetboxDevice[]) {
    const used = devices.filter(d => (d.assignments?.length ?? 0) > 0).length;
    const free = devices.length - used;
    const username = vscode.workspace.getConfiguration("bilbo-devices").get<string>("netbox.username") ?? "-";
    const mine = devices.filter(d => d.assignments?.map(a => a.contact.display).includes(username)).length;

    treeView.title = `(${used} used · ${free} free)`;
    treeView.description = `${used} used · ${free} free`;   // greyed text next to the view title
    treeView.badge = mine > 0
        ? {value: mine, tooltip: `My devices ${mine}.\n${free} device${free === 1 ? "" : "s"} free`}
        : undefined;                                          // badge disappears when none are mine
}