// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from 'vscode';
import {DevicesProvider} from './devices/view';
import {Store} from './utils/store';
import {DeviceService} from './devices/service';
import {openDevicePage, updateHeader} from "./devices/functions";
import {openLink} from "./utils/helpers";

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {
    const cfg = vscode.workspace.getConfiguration("bilbo-devices");
    const store = new Store(context.globalState);

    const devicesService = new DeviceService();
    context.subscriptions.push(devicesService);
    devicesService.refresh();
    const devicesProvider = new DevicesProvider(store, devicesService)

    const autoRefreshInterval = cfg.get<number>("netbox.autoRefreshInterval", 0) * 1000;
    if (autoRefreshInterval > 0) devicesService.startPolling(autoRefreshInterval);


    vscode.window.registerTreeDataProvider('bilbo-devices.devices', devicesProvider);
    const devicesTree = vscode.window.createTreeView('bilbo-devices.devices', {treeDataProvider: devicesProvider});
    updateHeader(devicesTree, devicesService.devices);

    vscode.commands.registerCommand('bilbo-devices.openDevicePage', openDevicePage);
    vscode.commands.registerCommand("bilbo-devices.refresh", () => devicesService.refresh());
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

    context.subscriptions.push(
        devicesService.onDidChange(() => {
            devicesProvider.refresh()
            updateHeader(devicesTree, devicesService.devices)
        }), // tree updates
        vscode.commands.registerCommand("bilbo-devices.refresh", () => devicesService.refresh()),
    );

    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration("bilbo-devices.netbox.username")) devicesProvider.refresh();
            if (e.affectsConfiguration("bilbo-devices.netbox")) void devicesService.refresh();
            if (e.affectsConfiguration("bilbo-devices.netbox.autoRefreshInterval")) {
                const autoRefreshInterval = cfg.get<number>("netbox.autoRefreshInterval", 0) * 1000;
                if (autoRefreshInterval > 0) devicesService.startPolling(autoRefreshInterval);
                else devicesService.stopPolling();
            }
        })
    );


}

// This method is called when your extension is deactivated
export function deactivate() {
}
