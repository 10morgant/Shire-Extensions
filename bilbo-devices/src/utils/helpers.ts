import * as vscode from 'vscode';

export function isWebUrl(url: string): boolean {
    try {
        const { protocol } = new URL(url);
        return protocol === "https:" || protocol === "http:";
    } catch {
        return false;
    }
}

export async function openLink(url: string | undefined, missing: string) {
    if (!url) {
        vscode.window.showWarningMessage(missing);
    } else if (!isWebUrl(url)) {
        vscode.window.showErrorMessage(`Not a web link: ${url}. Check src/deviceLinks.ts.`);
    } else {
        const cfg = vscode.workspace.getConfiguration("bilbo-devices");
        const useIntegratedBrowser = cfg.get<boolean>("netbox.integratedBrowser", true);
        if (useIntegratedBrowser) {
            await vscode.commands.executeCommand('workbench.action.browser.open', url);
        } else {
            await vscode.env.openExternal(vscode.Uri.parse(url));
        }
    }
}

function expandHome(p: string): string {
    if (p === '~' || p.startsWith('~/')) {
        return require('os').homedir() + p.slice(1);
    }
    return p;
}

export function readApiFromFile(filePath: string): string | undefined {
    try {
        const fs = require('fs');
        return fs.readFileSync(expandHome(filePath), 'utf-8');
    } catch {
        return undefined;
    }
}

export function readUserFromFile(filePath: string): string | undefined {
    try {
        const fs = require('fs');
        return fs.readFileSync(expandHome(filePath), 'utf-8').toString().toLocaleLowerCase();
    } catch {
        return undefined;
    }
}


export function getUsername(): string {
    const cfg = vscode.workspace.getConfiguration("bilbo-devices");
    const username = readUserFromFile(cfg.get<string>("netbox.userPath", ""));
    return username?.toLocaleLowerCase() ?? "-";
}

export function isDeviceAssignedToCurrentUser(name: string, currentUserName?: string): boolean {
    const current = currentUserName ?? getUsername()
    return name.includes(current.toLocaleLowerCase())
}

export function isAssignedToCurrentUser(assignments: { contact: { display: string } }[]): boolean {
    const currentUserName = getUsername();
    return assignments.map(a => a.contact.display.toLocaleLowerCase()).filter(name => isDeviceAssignedToCurrentUser(name, currentUserName)).length > 0;
}