import * as vscode from "vscode";
import { Store } from "../utils/store";
import { DeviceService } from "./service";
import { DeviceNode, GroupNode, NetboxDevice, TreeNode } from "../constants/types";
import { getUsername, isAssignedToCurrentUser } from "../utils/helpers";
import { DEVICE_INACTIVE_COLOUR, DEVICE_MINE_COLOUR, DEVICE_OTHER_COLOUR } from "../constants";


export class AllDevicesTree implements vscode.TreeDataProvider<TreeNode> {
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;
    private grouping: "model" | "contact" = "model";

    private currentId: number | undefined;

    constructor(private readonly store: Store, private readonly devicesService: DeviceService) {
    }

    refresh() {
        this.changed.fire();
    }

    toggleGrouping(): void {
        this.grouping = this.grouping === "model" ? "contact" : "model";
        this.refresh();
    }

    getModels(): string[] {
        const modelTypes = new Map<string, number>();
        for (const device of this.devicesService.devices) {
            const model = device.device_type?.model ?? "Unknown";
            if (modelTypes.has(model)) {
                modelTypes.set(model, modelTypes.get(model)! + 1);
            } else {
                modelTypes.set(model, 1);
            }
        }

        return Array.from(modelTypes.entries())
            .map(([model, count]) => `${model} (${count})`)
            .sort((a, b) => a.localeCompare(b));
    }

    getParent(_node: TreeNode): TreeNode | undefined { return undefined; } // groups are top-level; devices are never revealed

    private groupsForDevice(device: NetboxDevice): { key: string; label: string }[] {
        if (this.grouping === "model") {
            const model = device.device_type?.model ?? "Unknown";
            return [{ key: `model:${model}`, label: model }];
        }

        const contacts = new Map<number, string>();
        for (const assignment of device.assignments ?? []) {
            contacts.set(assignment.contact.id, assignment.contact.display);
        }

        if (contacts.size === 0) {
            return [{ key: "unassigned", label: "Unassigned" }];
        }

        return Array.from(contacts, ([id, label]) => ({
            key: `contact:${id}`,
            label,
        }));
    }

    getGroups(): TreeNode[] {
        const groups = new Map<string, { label: string; count: number }>();

        for (const device of this.devicesService.devices) {
            for (const group of this.groupsForDevice(device)) {
                const existing = groups.get(group.key);
                if (existing) {
                    existing.count++;
                } else {
                    groups.set(group.key, { label: group.label, count: 1 });
                }
            }
        }

        return Array.from(groups, ([key, group]) => ({
            kind: "group" as const,
            key,
            label: `${group.label} (${group.count})`,
        })).sort((a, b) => a.label.localeCompare(b.label));
    }

    getChildren(node?: TreeNode): vscode.ProviderResult<TreeNode[]> {
        if (!node) return this.getGroups();
        if (!("kind" in node)) return [];

        return this.devicesService.devices
            .filter(device =>
                this.groupsForDevice(device).some(group => group.key === node.key)
            )
            .map((device): DeviceNode => ({
                id: device.id,
                name: device.name ?? "Unknown",
                display: device.display,
                url: device.url,
                assignments: device.assignments,
                device_type: device.device_type,
                comments: device.comments,
                description: device.description,
                groupKey: node.key,
            }));
    }

    getTreeItem(node: TreeNode): vscode.TreeItem {
        if ("kind" in node) {
            const item = new vscode.TreeItem(
                node.label,
                vscode.TreeItemCollapsibleState.Expanded
            );
            item.id = `all-group-${node.key}`;
            return item;
        }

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

        item.id = `all-device-${JSON.stringify([node.groupKey, node.id])}`;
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