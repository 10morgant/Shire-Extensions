import * as vscode from "vscode";
import { Store } from "../utils/store";
import { DeviceService } from "./service";
import { DeviceNode, GroupNode, TreeNode } from "../constants/types";
import { getUsername, isAssignedToCurrentUser, readUserFromFile } from "../utils/helpers";
import { DEVICE_INACTIVE_COLOUR, DEVICE_MINE_COLOUR, DEVICE_OTHER_COLOUR } from "../constants";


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

            const username = getUsername();
            console.log("Current user name 1:", username);

            return this.devicesService.devices
                .filter(device => {
                    const assignments = device.assignments ?? [];
                    return isAssignedToCurrentUser(assignments);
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
                node.key === "pinned" ? "star-full" : "chip",
                new vscode.ThemeColor(DEVICE_MINE_COLOUR)
            );
            return item;
        }

        const currentUserName = getUsername();
        console.log("Current user name:", currentUserName);

        const display = `${node.display} (${node.device_type?.display ?? "Unknown type"})`;

        const item = new vscode.TreeItem(display);
        const assignments = node.assignments ?? [];
        const assignedToCurrentUser = isAssignedToCurrentUser(assignments)
        let icon_colour;
        if (assignedToCurrentUser) {
            icon_colour = DEVICE_MINE_COLOUR;
        } else {
            if (assignments.length > 0) {
                icon_colour = DEVICE_OTHER_COLOUR;
            } else {
                icon_colour = DEVICE_INACTIVE_COLOUR;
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
            `Type: ${node.device_type?.display ?? "Unknown"}\n\n` +
            `Checked out to: ${node.assignments?.map(a => a.contact.display).join(", ") ?? "Unassigned"}\n\n` +
            `Model: ${node.device_type?.model ?? "Unknown"}\n\n` +
            `Manufacturer: ${node.device_type?.manufacturer.display ?? "Unknown"}\n\n` +
            `Comments: ${node.comments ?? "None"}\n\n`
        );
        item.tooltip = md;

        return item;
    }
}