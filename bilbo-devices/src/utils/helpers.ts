import * as vscode from 'vscode';

export function isWebUrl(url: string): boolean {
    try {
        const {protocol} = new URL(url);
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