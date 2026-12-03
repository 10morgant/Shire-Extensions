import * as vscode from "vscode";
import {Store} from "../utils/store";
import {DeviceService} from "./service";
import {DeviceNode, GroupNode, TreeNode} from "../constants/types";


export class MyDevicesTree implements vscode.TreeDataProvider<TreeNode> {
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;

    private currentId: number | undefined;

    constructor(private readonly store: Store, private readonly devicesService: DeviceService) {
    }

    refresh() {
        this.changed.fire();
    }

    getChildren(node?: TreeNode): vscode.ProviderResult<TreeNode[]> {
        if (!node) {
            let groups = [{
                kind: "group",
                key: "active",
                label: "active",
            } as GroupNode];
            if (this.store.hasPinnedDevices()) {
                groups.push({
                    kind: "group",
                    key: "pinned",
                    label: "pinned",
                } as GroupNode)
            }
            return groups;
        }

        if (!("kind" in node)) return [];
        if (node.key === "active") {

            const username = vscode.workspace
                .getConfiguration("bilbo-devices")
                .get<string>("netbox.username") ?? "-";

            return this.devicesService.devices
                .filter(device => {
                    const assignments = device.assignments ?? [];
                    return assignments.map(a => a.contact.display).includes(username);
                })
                .map(device => ({
                    id: device.id,
                    name: device.name ?? "Unknown",
                    display: device.display,
                    url: device.url,
                    assignments: device.assignments,
                    device_type: device.device_type,
                    comments: device.comments,
                    description: device.description,
                })) as DeviceNode[];
        }
        if (node.key === "pinned") {
            return this.devicesService.devices
                .filter(device => this.store.isPinned(device.id))
                .map(device => ({
                    id: device.id,
                    name: device.name ?? "Unknown",
                    display: device.display,
                    url: device.url,
                    assignments: device.assignments,
                    device_type: device.device_type,
                    comments: device.comments,
                    description: device.description,
                })) as DeviceNode[];
        }
    }

    getTreeItem(node: TreeNode): vscode.TreeItem {
        if ("kind" in node) {
            const item = new vscode.TreeItem(
                node.label,
                vscode.TreeItemCollapsibleState.Expanded
            );
            item.id = `my-group-${node.key}`;
            item.iconPath = new vscode.ThemeIcon(
                node.key === "pinned" ? "star-full" : "chip"
            );
            return item;
        }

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

        const linkState = node.url ? "linked" : "unlinked";
        const pinState = this.store.isPinned(node.id) ? "pinned" : "unpinned";
        item.contextValue = `device.${linkState}.${pinState}`;

        const md = new vscode.MarkdownString(undefined, true); // true = supportThemeIcons
        md.supportHtml = true;
        md.appendMarkdown(
            `$(chip) **${node.display}**\n\n` +
            `Description: ${node.description ?? "None"}\n\n` +
            `Type: ${node.device_type.display}\n\n` +
            `Checked out to: ${node.assignments?.map(a => a.contact.display).join(", ") ?? "Unassigned"}\n\n` +
            `Model: ${node.device_type.model}\n\n` +
            `Manufacturer: ${node.device_type.manufacturer.display}\n\n` +
            `Comments: ${node.comments ?? "None"}\n\n`
        );
        item.tooltip = md;

        return item;
    }
}