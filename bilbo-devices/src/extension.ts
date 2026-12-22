// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import { AllDevicesTree } from './devices/allDevicesView';
import { Store } from './utils/store';
import { DeviceService } from './devices/service';
import { openDevicePage, updateAllHeader, updateMyHeader } from "./devices/functions";
import { openLink } from "./utils/helpers";
import { MyDevicesTree } from "./devices/myDevicesView";
import { DeviceNode } from "./constants/types";

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {
    const cfg = vscode.workspace.getConfiguration("bilbo-devices");
    const store = new Store(context.globalState);

    const devicesService = new DeviceService();
    context.subscriptions.push(devicesService);
    devicesService.refresh();
    const allDevicesProvider = new AllDevicesTree(store, devicesService)
    const myDevicesProvider = new MyDevicesTree(store, devicesService)

    const autoRefreshInterval = cfg.get<number>("netbox.autoRefreshInterval", 0) * 1000;
    if (autoRefreshInterval > 0) devicesService.startPolling(autoRefreshInterval);

    // vscode.window.registerTreeDataProvider('bilbo-devices.my-devices', myDevicesProvider);
    const myDevicesTree = vscode.window.createTreeView('bilbo-devices.my-devices', {
        treeDataProvider: myDevicesProvider,
        showCollapseAll: true
    });
    myDevicesTree.title = `My devices`
    updateMyHeader(myDevicesTree, devicesService.devices);


    // vscode.window.registerTreeDataProvider('bilbo-devices.all-devices', allDevicesProvider);
    const allDevicesTree = vscode.window.createTreeView('bilbo-devices.all-devices', {
        treeDataProvider: allDevicesProvider,
        showCollapseAll: false,
    });
    updateAllHeader(allDevicesTree, devicesService.devices);
    const setCollapsed = (v: boolean) =>
        vscode.commands.executeCommand('setContext', 'bilbo-devices.allCollapsed', v);
    setCollapsed(false); // groups start expanded

    context.subscriptions.push(
        vscode.commands.registerCommand('bilbo-devices.collapseAll', async () => {
            await vscode.commands.executeCommand('workbench.actions.treeView.bilbo-devices.all-devices.collapseAll');
            await setCollapsed(true);
        }),
        vscode.commands.registerCommand('bilbo-devices.expandAll', async () => {
            for (const g of allDevicesProvider.getGroups()) {
                await allDevicesTree.reveal(g, { expand: true, select: false, focus: false });
            }
            await setCollapsed(false);
        }),
    );

    vscode.commands.registerCommand('bilbo-devices.openDevicePage', openDevicePage);
    vscode.commands.registerCommand("bilbo-devices.refresh", () =>
        vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: "Refreshing netbox devices...",
                cancellable: false,
            },
            () => devicesService.refresh()
        )
    );
    vscode.commands.registerCommand("bilbo-devices.toggleBrowser", async () => {
        const cfg = vscode.workspace.getConfiguration("bilbo-devices");
        const current = cfg.get<boolean>("netbox.integratedBrowser", true);

        // Write to wherever the value is currently set, so a workspace override doesn't mask the change
        const i = cfg.inspect<boolean>("netbox.integratedBrowser");
        const target = i?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder
            : i?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace
                : vscode.ConfigurationTarget.Global;

        await cfg.update("netbox.integratedBrowser", !current, target);
    });

    vscode.commands.registerCommand("bilbo-devices.openDevicesPage", async () => {
        const cfg = vscode.workspace.getConfiguration("bilbo-devices");
        const base_url = cfg.get<string>("netbox.url");
        if (!base_url) {
            vscode.window.showErrorMessage("No devices page URL configured. Please set 'bilbo-devices.netbox.devicesPageUrl' in your settings.");
            return;
        }
        const filter = cfg.get<Record<string, string>>("netbox.filters", {});
        const url = new URL("/dcim/devices/", base_url);
        url.search = new URLSearchParams(filter).toString();

        await openLink(url.toString(), "Failed to open devices page.");
    })
    vscode.commands.registerCommand('bilbo-devices.toggleGrouping', async () => {
        allDevicesProvider.toggleGrouping();

        for (const group of allDevicesProvider.getGroups()) {
            await allDevicesTree.reveal(group, {
                expand: true,
                select: false,
                focus: false,
            });
        }
        await setCollapsed(false);
    })

    context.subscriptions.push(
        devicesService.onDidChange(() => {
            allDevicesProvider.refresh()
            myDevicesProvider.refresh()
            updateAllHeader(allDevicesTree, devicesService.devices)
            updateMyHeader(myDevicesTree, devicesService.devices)
        }), // tree updates
    );

    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration("bilbo-devices.netbox.apiPath") ||
                e.affectsConfiguration("bilbo-devices.netbox.userPath") ||
                e.affectsConfiguration("bilbo-devices.netbox.url")
            ) {
                vscode.window.withProgress(
                    {
                        location: vscode.ProgressLocation.Notification,
                        title: "Refreshing netbox devices...",
                        cancellable: false,
                    },
                    async () => {
                        devicesService.refresh().then(() => {
                            allDevicesProvider.refresh()
                            myDevicesProvider.refresh()
                        }).catch(err => {
                            vscode.window.showErrorMessage(`Failed to refresh devices: ${err.message}`);
                        });
                    }
                )
            }
            if (e.affectsConfiguration("bilbo-devices.netbox")) void devicesService.refresh();
            if (e.affectsConfiguration("bilbo-devices.netbox.autoRefreshInterval")) {
                const autoRefreshInterval = cfg.get<number>("netbox.autoRefreshInterval", 0) * 1000;
                if (autoRefreshInterval > 0) devicesService.startPolling(autoRefreshInterval);
                else devicesService.stopPolling();
            }
        })
    );
    context.subscriptions.push(myDevicesTree, allDevicesTree);

    const setPinned = async (node: DeviceNode | undefined, pinned: boolean) => {
        if (!node) {
            vscode.window.showErrorMessage("Select a device first.");
            return;
        }

        try {
            await store.setPinnedDevices(node.id, pinned);
            myDevicesProvider.refresh();
            allDevicesProvider.refresh();
        } catch (error) {
            console.error("Failed to update pinned devices", error);
            vscode.window.showErrorMessage("Failed to update pinned devices.");
        }
    };

    context.subscriptions.push(
        vscode.commands.registerCommand("bilbo-devices.pinDevice",
            (node?: DeviceNode) => setPinned(node, true)),
        vscode.commands.registerCommand("bilbo-devices.unpinDevice",
            (node?: DeviceNode) => setPinned(node, false)),
    )

}

// This method is called when your extension is deactivated
export function deactivate() {
}
