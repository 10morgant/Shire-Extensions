import * as vscode from "vscode";
import { Store } from "../utils/store";
import { DeviceService } from "./service";
import { DeviceNode, TreeNode } from "../constants/types";
import { getUsername, isAssignedToCurrentUser } from "../utils/helpers";
import { DEVICE_INACTIVE_COLOUR, DEVICE_MINE_COLOUR, DEVICE_OTHER_COLOUR } from "../constants";


export class AllDevicesTree implements vscode.TreeDataProvider<TreeNode> {
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.changed.event;

    private currentId: number | undefined;

    constructor(private readonly store: Store, private readonly devicesService: DeviceService) {
    }

    refresh() {
        this.changed.fire();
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

    getGroups(): TreeNode[] {
        return this.getModels().map(model => ({ kind: "group", key: model, label: model }) as TreeNode);
    }

    // getUsername(): string {
    //     const cfg = vscode.workspace.getConfiguration("bilbo-devices");
    //     const username = readUserFromFile(cfg.get<string>("netbox.userPath", ""));
    //     return username ?? "-";
    // }

    getChildren(node?: TreeNode): vscode.ProviderResult<TreeNode[]> {
        if (!node) {
            const models = this.getModels();
            return models.map(model => ({
                kind: "group",
                key: model,
                label: model,
            }))
        }

        if (!("kind" in node)) return [];

        return this.devicesService.devices
            .filter(device => {
                const model = device.device_type?.model ?? "Unknown";
                return node.key.startsWith(model);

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