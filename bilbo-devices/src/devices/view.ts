import * as vscode from "vscode";
import {Store} from "../utils/store";
import {DeviceService} from "./service";
import {DeviceNode} from "../constants/types";


export class DevicesProvider implements vscode.TreeDataProvider<DeviceNode> {
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;

    private currentId: string | undefined;

    constructor(private readonly store: Store, private readonly devicesService: DeviceService) {
    }

    refresh() {
        this.changed.fire();
    }

    getChildren(): vscode.ProviderResult<DeviceNode[]> {
        return this.devicesService.devices.map(device => ({
            id: String(device.id),
            name: device.name ?? "Unknown",
            display: device.display,
            url: device.url,
            assignments: device.assignments,
            device_type: device.device_type ?? {id: 0, url: "", display: "Unknown type"},
        }));
    }

    getTreeItem(node: DeviceNode): vscode.TreeItem {
        // const url = deviceUrl(node.name);
        const cfg = vscode.workspace.getConfiguration("bilbo-devices");
        const currentUserName = cfg.get<string>("netbox.username") ?? "-";

        const display = `${node.display} (${node.device_type?.display ?? "Unknown type"})`;

        const item = new vscode.TreeItem(display);
        const assignments = node.assignments ?? [];
        const assignedToCurrentUser = assignments.map(a => a.contact.display).includes(currentUserName);
        let icon_colour;
        if (assignedToCurrentUser) {
            icon_colour = "charts.blue";
        } else {
            if (assignments.length > 0) {
                icon_colour = "charts.red";
            } else {
                icon_colour = "charts.green";
            }
        }

        item.id = `device-${node.id}`;
        item.description = `${assignments.map(a => a.contact.display).join(", ")}`

        const isCurrent = node.id === this.currentId;
        item.iconPath = new vscode.ThemeIcon(isCurrent ? "pass-filled" : "chip", new vscode.ThemeColor(icon_colour));

        item.contextValue = node.url ? "device.linked" : "device.unlinked";
        const md = new vscode.MarkdownString(undefined, true); // true = supportThemeIcons
        md.supportHtml = true;
        md.appendMarkdown(
            `$(chip) **${node.display}**\n\n` +
            `Type: ${node.device_type.display}\n\n` +
            `Checked out to: ${node.assignments?.map(a => a.contact.display).join(", ") ?? "Unassigned"}\n\n`
        );
        item.tooltip = md;

        return item;
    }
}