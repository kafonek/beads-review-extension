import * as vscode from 'vscode';
import { BeadsReviewProvider, BeadsContentProvider, openDiff, showIssueWebview } from './beadsProvider';

let outputChannel: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext) {
  outputChannel = vscode.window.createOutputChannel('Beads Review');
  context.subscriptions.push(outputChannel);

  const contentProvider = new BeadsContentProvider();
  const treeProvider = new BeadsReviewProvider(context, outputChannel);

  // Update content provider's repo path and context key
  function updateRepoPath() {
    const config = vscode.workspace.getConfiguration('beadsReview');
    const repoPath = config.get<string>('repoPath') || '';
    contentProvider.setRepoPath(repoPath || undefined);
    vscode.commands.executeCommand('setContext', 'beadsReview.hasRepoPath', !!repoPath);
    outputChannel.appendLine(`[config] repoPath = "${repoPath}"`);
  }
  updateRepoPath();

  // Register the content provider for the beads-review scheme
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider('beads-review', contentProvider)
  );

  // Register the tree view
  const treeView = vscode.window.createTreeView('beadsReview', {
    treeDataProvider: treeProvider,
    showCollapseAll: true,
  });
  context.subscriptions.push(treeView);

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand('beadsReview.refresh', () => {
      outputChannel.appendLine('[cmd] refresh');
      updateRepoPath();
      treeProvider.refresh();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('beadsReview.showIssue', (node) => {
      const config = vscode.workspace.getConfiguration('beadsReview');
      const repoPath = config.get<string>('repoPath');
      if (!repoPath) {
        vscode.window.showErrorMessage('Beads Review: Set beadsReview.repoPath in settings first.');
        return;
      }
      showIssueWebview(node, repoPath, context);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('beadsReview.openDiff', (node) => {
      const config = vscode.workspace.getConfiguration('beadsReview');
      const repoPath = config.get<string>('repoPath');
      if (!repoPath) {
        vscode.window.showErrorMessage('Beads Review: Set beadsReview.repoPath in settings first.');
        return;
      }
      openDiff(node, repoPath);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('beadsReview.setRepoPath', async () => {
      const uris = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: 'Select Repository',
      });
      if (uris && uris.length > 0) {
        const config = vscode.workspace.getConfiguration('beadsReview');
        await config.update('repoPath', uris[0].fsPath, vscode.ConfigurationTarget.Global);
        updateRepoPath();
        treeProvider.refresh();
      }
    })
  );

  // Open integrated terminal at issue worktree path
  context.subscriptions.push(
    vscode.commands.registerCommand('beadsReview.openInTerminal', (node) => {
      if (!node || !node.worktreePath) {
        vscode.window.showErrorMessage('Beads Review: No worktree path available for this issue.');
        return;
      }
      const terminal = vscode.window.createTerminal({
        name: node.issue.id,
        cwd: node.worktreePath,
      });
      terminal.show();
    })
  );

  // Reveal issue from explorer context menu (right-click on worktree folder)
  context.subscriptions.push(
    vscode.commands.registerCommand('beadsReview.revealFromFolder', async (uri: vscode.Uri) => {
      if (!uri) { return; }
      const folderPath = uri.fsPath;
      outputChannel.appendLine(`[cmd] revealFromFolder: ${folderPath}`);

      // Extract issue ID from the path.
      // Worktree dirs: .worktrees/<issue-id> (may be deeper inside a subfolder)
      const segments = folderPath.split('/');
      let issueId: string | undefined;
      const wtIdx = segments.indexOf('.worktrees');
      if (wtIdx !== -1 && wtIdx + 1 < segments.length) {
        issueId = segments[wtIdx + 1];
      }

      if (!issueId) {
        vscode.window.showInformationMessage('Could not determine beads issue ID from this folder.');
        return;
      }

      outputChannel.appendLine(`[cmd] revealFromFolder: resolved issueId=${issueId}`);

      // Focus the Beads Review view (this triggers getChildren if not loaded)
      await vscode.commands.executeCommand('beadsReview.focus');

      // Wait for issue nodes to load, then reveal
      const node = await treeProvider.waitForIssue(issueId);
      if (node) {
        await treeView.reveal(node, { select: true, focus: true, expand: true });
      } else {
        vscode.window.showInformationMessage(`No beads issue found for "${issueId}". It may not have a matching branch.`);
      }
    })
  );

  // Refresh when config changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('beadsReview.repoPath')) {
        updateRepoPath();
        treeProvider.refresh();
      }
    })
  );

  outputChannel.appendLine('[activate] Beads Review extension activated');
}

export function deactivate() {}
