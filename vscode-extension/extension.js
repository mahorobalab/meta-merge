const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Resolves the built MetaMerge frontend `dist/` directory.
 */
function resolveDistDir(extensionPath) {
  const localDist = path.join(extensionPath, 'dist');
  if (fs.existsSync(path.join(localDist, 'index.html'))) {
    return localDist;
  }
  const parentDist = path.resolve(extensionPath, '..', 'dist');
  if (fs.existsSync(path.join(parentDist, 'index.html'))) {
    return parentDist;
  }
  return null;
}

/**
 * Rewrites built Vite HTML so all static assets load safely inside a VS Code Webview.
 */
function buildWebviewHtml(webview, distDir) {
  const indexPath = path.join(distDir, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  const distUri = webview.asWebviewUri(vscode.Uri.file(distDir)).toString().replace(/\/$/, '');

  html = html
    .replace(/(src|href)="\.?\/(?!\/)/g, `$1="${distUri}/`)
    .replace(
      '<head>',
      `<head>\n    <base href="${distUri}/" />\n    <script>window.__METAMERGE_VSCODE__ = true;</script>`
    );

  return html;
}

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  let currentPanel = undefined;

  const openCommand = vscode.commands.registerCommand('metamerge.open', () => {
    if (currentPanel) {
      currentPanel.reveal(vscode.ViewColumn.One);
      return;
    }

    const distDir = resolveDistDir(context.extensionPath);
    if (!distDir) {
      vscode.window.showErrorMessage(
        'MetaMerge frontend build (dist/index.html) was not found. Please run "npm run build" first.'
      );
      return;
    }

    currentPanel = vscode.window.createWebviewPanel(
      'metamergePanel',
      'MetaMerge',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.file(distDir)],
      }
    );

    currentPanel.webview.html = buildWebviewHtml(currentPanel.webview, distDir);

    currentPanel.onDidDispose(
      () => {
        currentPanel = undefined;
      },
      null,
      context.subscriptions
    );
  });

  context.subscriptions.push(openCommand);
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
};
