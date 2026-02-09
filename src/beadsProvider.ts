import * as vscode from 'vscode';
import { listIssues, buildBranchMap, getParentBranch, showIssue, getWorkflowLabel, BeadsIssue, BeadsIssueDetail, WorkflowLabel } from './beadsUtils';
import { getBranches, getChangedFiles, getFileContent, findClosestParent, ChangedFile } from './gitUtils';

type TreeElement = IssueNode | DirectoryNode | FileNode;

interface IssueNode {
  type: 'issue';
  issue: BeadsIssue;
  branch: string;
  parentBranch: string;
}

interface DirectoryNode {
  type: 'directory';
  name: string;
  fullPath: string;
  children: TreeElement[];
  branch: string;
  parentBranch: string;
}

interface FileNode {
  type: 'file';
  file: ChangedFile;
  branch: string;
  parentBranch: string;
}

interface StatusDisplay {
  icon: string;
  text: string;
  color?: string;
}

const WORKFLOW_DISPLAY: Record<WorkflowLabel, StatusDisplay> = {
  'needs-work':          { icon: 'pencil',        text: 'Needs Work',         color: 'charts.orange' },
  'in-review':           { icon: 'eye',           text: 'In Review',          color: 'charts.blue' },
  'needs-human-review':  { icon: 'person',        text: 'Needs Human Review', color: 'charts.purple' },
  'changes-requested':   { icon: 'comment',       text: 'Changes Requested',  color: 'charts.red' },
  'stacked':             { icon: 'layers',        text: 'Stacked',            color: 'charts.green' },
};

const STATUS_DISPLAY: Record<string, StatusDisplay> = {
  'open':        { icon: 'circle-outline', text: 'Open' },
  'in_progress': { icon: 'sync',          text: 'In Progress',  color: 'charts.orange' },
  'blocked':     { icon: 'error',         text: 'Blocked',      color: 'charts.red' },
  'deferred':    { icon: 'clock',         text: 'Deferred' },
  'closed':      { icon: 'check',         text: 'Closed',       color: 'charts.green' },
};

const FILE_STATUS_LABELS: Record<string, string> = {
  A: 'Added',
  M: 'Modified',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
};

export class BeadsReviewProvider implements vscode.TreeDataProvider<TreeElement> {
  private _onDidChangeTreeData = new vscode.EventEmitter<TreeElement | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private _onDidLoadIssues = new vscode.EventEmitter<void>();
  readonly onDidLoadIssues = this._onDidLoadIssues.event;

  private branchMap: Map<string, string> = new Map();
  private issueNodes: Map<string, IssueNode> = new Map();

  constructor(
    private context: vscode.ExtensionContext,
    private log: vscode.OutputChannel
  ) {}

  refresh(): void {
    this.branchMap.clear();
    this.issueNodes.clear();
    this._onDidChangeTreeData.fire();
  }

  /** Find an issue node by issue ID (for treeView.reveal) */
  findByIssueId(issueId: string): IssueNode | undefined {
    return this.issueNodes.get(issueId);
  }

  /**
   * Wait for issue nodes to be available, returning the matching node.
   * If already loaded, returns immediately. Otherwise waits for the next load.
   */
  waitForIssue(issueId: string, timeoutMs: number = 10000): Promise<IssueNode | undefined> {
    const existing = this.issueNodes.get(issueId);
    if (existing) { return Promise.resolve(existing); }

    return new Promise(resolve => {
      const timer = setTimeout(() => {
        disposable.dispose();
        resolve(undefined);
      }, timeoutMs);

      const disposable = this.onDidLoadIssues(() => {
        const node = this.issueNodes.get(issueId);
        if (node) {
          clearTimeout(timer);
          disposable.dispose();
          resolve(node);
        }
      });
    });
  }

  private getRepoPath(): string | undefined {
    const config = vscode.workspace.getConfiguration('beadsReview');
    const repoPath = config.get<string>('repoPath');
    return repoPath || undefined;
  }

  getTreeItem(element: TreeElement): vscode.TreeItem {
    if (element.type === 'issue') {
      return this.getIssueTreeItem(element);
    } else if (element.type === 'directory') {
      return this.getDirectoryTreeItem(element);
    } else {
      return this.getFileTreeItem(element);
    }
  }

  private getIssueTreeItem(node: IssueNode): vscode.TreeItem {
    const label = `${node.issue.id} — ${node.issue.title}`;
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Collapsed);

    const wfLabel = getWorkflowLabel(node.issue);
    const displayStatus = wfLabel
      ? WORKFLOW_DISPLAY[wfLabel]
      : STATUS_DISPLAY[node.issue.status] || { icon: 'circle-outline', text: node.issue.status };

    item.description = displayStatus.text;
    item.iconPath = displayStatus.color
      ? new vscode.ThemeIcon(displayStatus.icon, new vscode.ThemeColor(displayStatus.color))
      : new vscode.ThemeIcon(displayStatus.icon);

    const otherLabels = (node.issue.labels || []).filter(l => l !== wfLabel);
    const labelsLine = otherLabels.length > 0
      ? `\n\nLabels: ${otherLabels.map(l => `\`${l}\``).join(', ')}`
      : '';

    item.tooltip = new vscode.MarkdownString(
      `**${node.issue.id}** — ${node.issue.title}\n\n` +
      `Status: ${node.issue.status}` +
      (wfLabel ? ` · ${displayStatus.text}` : '') +
      `\n\nBranch: \`${node.branch}\`\n\n` +
      `Diff against: \`${node.parentBranch}\`` +
      labelsLine +
      `\n\n*Click to view ticket details*`
    );

    item.command = {
      command: 'beadsReview.showIssue',
      title: 'Show Issue Details',
      arguments: [node],
    };
    return item;
  }

  private getDirectoryTreeItem(node: DirectoryNode): vscode.TreeItem {
    const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
    item.iconPath = vscode.ThemeIcon.Folder;
    item.tooltip = node.fullPath;
    return item;
  }

  private getFileTreeItem(node: FileNode): vscode.TreeItem {
    const statusLabel = FILE_STATUS_LABELS[node.file.status] || node.file.status;
    const fileName = node.file.path.split('/').pop() || node.file.path;
    const item = new vscode.TreeItem(fileName, vscode.TreeItemCollapsibleState.None);
    item.description = statusLabel;
    item.tooltip = `${statusLabel}: ${node.file.path}`;

    switch (node.file.status) {
      case 'A':
        item.iconPath = new vscode.ThemeIcon('diff-added', new vscode.ThemeColor('gitDecoration.addedResourceForeground'));
        break;
      case 'M':
        item.iconPath = new vscode.ThemeIcon('diff-modified', new vscode.ThemeColor('gitDecoration.modifiedResourceForeground'));
        break;
      case 'D':
        item.iconPath = new vscode.ThemeIcon('diff-removed', new vscode.ThemeColor('gitDecoration.deletedResourceForeground'));
        break;
      case 'R':
        item.iconPath = new vscode.ThemeIcon('diff-renamed', new vscode.ThemeColor('gitDecoration.renamedResourceForeground'));
        break;
      default:
        item.iconPath = new vscode.ThemeIcon('file');
    }

    item.command = {
      command: 'beadsReview.openDiff',
      title: 'Open Diff',
      arguments: [node],
    };

    return item;
  }

  getParent(element: TreeElement): TreeElement | undefined {
    // Issue nodes are top-level
    if (element.type === 'issue') { return undefined; }
    // File and directory nodes don't need parent resolution for reveal
    // since we only reveal issue nodes
    return undefined;
  }

  async getChildren(element?: TreeElement): Promise<TreeElement[]> {
    const repoPath = this.getRepoPath();
    if (!repoPath) {
      this.log.appendLine('[getChildren] No repoPath configured');
      return [];
    }

    if (!element) {
      return this.getIssueNodes(repoPath);
    }

    if (element.type === 'issue') {
      return this.getFileNodes(repoPath, element);
    }

    if (element.type === 'directory') {
      return element.children;
    }

    return [];
  }

  private async getIssueNodes(repoPath: string): Promise<IssueNode[]> {
    try {
      this.log.appendLine(`[getIssueNodes] Fetching issues from ${repoPath}`);
      const [issues, branches] = await Promise.all([
        listIssues(repoPath),
        getBranches(repoPath),
      ]);

      this.log.appendLine(`[getIssueNodes] Got ${issues.length} issues, ${branches.length} branches`);
      this.branchMap = buildBranchMap(branches);
      this.log.appendLine(`[getIssueNodes] Branch map has ${this.branchMap.size} beads branches`);
      for (const [id, branch] of this.branchMap) {
        this.log.appendLine(`  ${id} -> ${branch}`);
      }

      // Collect all beads branches (excluding the target) for merge-base comparison
      const allBeadsBranches = [...this.branchMap.values()];

      const nodes: IssueNode[] = [];
      for (const issue of issues) {
        const branch = this.branchMap.get(issue.id);
        if (!branch) {
          this.log.appendLine(`[getIssueNodes] Skipping ${issue.id} (no matching branch)`);
          continue;
        }

        // First try beads dependency info
        let parentBranch = getParentBranch(issue, this.branchMap);

        // If beads didn't resolve a parent (fell back to main), use git merge-base
        // to find the closest beads branch this was forked from
        if (parentBranch === 'main') {
          const otherBranches = allBeadsBranches.filter(b => b !== branch);
          parentBranch = await findClosestParent(repoPath, branch, otherBranches);
          this.log.appendLine(`[getIssueNodes] ${issue.id} -> git merge-base resolved parent=${parentBranch}`);
        } else {
          this.log.appendLine(`[getIssueNodes] ${issue.id} -> beads dep resolved parent=${parentBranch}`);
        }

        const node: IssueNode = { type: 'issue', issue, branch, parentBranch };
        nodes.push(node);
        this.issueNodes.set(issue.id, node);
      }

      this.log.appendLine(`[getIssueNodes] Returning ${nodes.length} issue nodes`);
      this._onDidLoadIssues.fire();
      return nodes;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.log.appendLine(`[getIssueNodes] ERROR: ${message}`);
      vscode.window.showErrorMessage(`Beads Review: Failed to list issues: ${message}`);
      this._onDidLoadIssues.fire();
      return [];
    }
  }

  private async getFileNodes(repoPath: string, issueNode: IssueNode): Promise<TreeElement[]> {
    try {
      this.log.appendLine(`[getFileNodes] ${issueNode.issue.id}: ${issueNode.parentBranch}...${issueNode.branch}`);
      const files = await getChangedFiles(repoPath, issueNode.parentBranch, issueNode.branch);
      this.log.appendLine(`[getFileNodes] ${issueNode.issue.id}: ${files.length} changed files`);
      return buildFileTree(files, issueNode.branch, issueNode.parentBranch);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.log.appendLine(`[getFileNodes] ERROR for ${issueNode.issue.id}: ${message}`);
      vscode.window.showErrorMessage(
        `Beads Review: Failed to get changed files for ${issueNode.issue.id}: ${message}`
      );
      return [];
    }
  }
}

/**
 * Build a file-system-like tree from a flat list of changed files.
 */
function buildFileTree(files: ChangedFile[], branch: string, parentBranch: string): TreeElement[] {
  // Group files by their directory segments
  interface DirEntry {
    dirs: Map<string, DirEntry>;
    files: FileNode[];
  }

  const root: DirEntry = { dirs: new Map(), files: [] };

  for (const file of files) {
    const parts = file.path.split('/');
    let current = root;

    // Navigate to the correct directory
    for (let i = 0; i < parts.length - 1; i++) {
      const dirName = parts[i];
      if (!current.dirs.has(dirName)) {
        current.dirs.set(dirName, { dirs: new Map(), files: [] });
      }
      current = current.dirs.get(dirName)!;
    }

    current.files.push({ type: 'file', file, branch, parentBranch });
  }

  // Convert DirEntry tree to TreeElement array, collapsing single-child directories
  function toTreeElements(entry: DirEntry, pathPrefix: string): TreeElement[] {
    const result: TreeElement[] = [];

    for (const [name, dirEntry] of entry.dirs) {
      const fullPath = pathPrefix ? `${pathPrefix}/${name}` : name;

      // Collapse directories that have only one child directory and no files
      let collapsedName = name;
      let collapsedPath = fullPath;
      let current = dirEntry;
      while (current.dirs.size === 1 && current.files.length === 0) {
        const [childName, childEntry] = [...current.dirs.entries()][0];
        collapsedName = `${collapsedName}/${childName}`;
        collapsedPath = `${collapsedPath}/${childName}`;
        current = childEntry;
      }

      const children = toTreeElements(current, collapsedPath);
      result.push({
        type: 'directory',
        name: collapsedName,
        fullPath: collapsedPath,
        children,
        branch,
        parentBranch,
      });
    }

    result.push(...entry.files);
    return result;
  }

  return toTreeElements(root, '');
}

export class BeadsContentProvider implements vscode.TextDocumentContentProvider {
  private repoPath: string | undefined;

  setRepoPath(repoPath: string | undefined) {
    this.repoPath = repoPath;
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    if (!this.repoPath) {
      return '';
    }
    const params = new URLSearchParams(uri.query);
    const ref = params.get('ref') || '';
    const filePath = uri.path.startsWith('/') ? uri.path.substring(1) : uri.path;
    return getFileContent(this.repoPath, ref, filePath);
  }
}

export async function openDiff(node: FileNode, repoPath: string): Promise<void> {
  const filePath = node.file.path;
  const parentRef = node.parentBranch;
  const headRef = node.branch;

  const leftUri = vscode.Uri.from({
    scheme: 'beads-review',
    path: '/' + filePath,
    query: `ref=${encodeURIComponent(parentRef)}`,
  });
  const rightUri = vscode.Uri.from({
    scheme: 'beads-review',
    path: '/' + filePath,
    query: `ref=${encodeURIComponent(headRef)}`,
  });

  const fileName = filePath.split('/').pop() || filePath;
  const title = `${fileName} (${parentRef} ↔ ${headRef})`;

  await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title);
}

export async function showIssueWebview(
  node: IssueNode,
  repoPath: string,
  context: vscode.ExtensionContext
): Promise<void> {
  const detail = await showIssue(repoPath, node.issue.id);

  const panel = vscode.window.createWebviewPanel(
    'beadsIssueDetail',
    `${detail.id} — ${detail.title}`,
    vscode.ViewColumn.One,
    { enableScripts: false }
  );

  panel.webview.html = renderIssueHtml(detail, node.branch, node.parentBranch);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderIssueHtml(issue: BeadsIssueDetail, branch: string, parentBranch: string): string {
  const description = issue.description
    ? `<div class="description">${escapeHtml(issue.description).replace(/\n/g, '<br>')}</div>`
    : '<div class="description muted">No description</div>';

  const priorityLabel = ['', 'Critical', 'High', 'Medium', 'Low'][issue.priority] || `P${issue.priority}`;

  const KNOWN_WORKFLOW = ['needs-work', 'in-review', 'needs-human-review', 'changes-requested', 'stacked'];
  let labelsHtml = '';
  if (issue.labels && issue.labels.length > 0) {
    const labelBadges = issue.labels
      .map(l => {
        const cls = KNOWN_WORKFLOW.includes(l) ? l : 'other';
        return `<span class="label ${cls}">${escapeHtml(l)}</span>`;
      })
      .join(' ');
    labelsHtml = `<h3>Labels</h3><div>${labelBadges}</div>`;
  }

  let depsHtml = '';
  if (issue.dependencies && issue.dependencies.length > 0) {
    const items = issue.dependencies
      .map(d => `<li><span class="badge ${d.status}">${d.status}</span> <strong>${escapeHtml(d.id)}</strong> — ${escapeHtml(d.title)}</li>`)
      .join('\n');
    depsHtml = `<h3>Dependencies (blocks this)</h3><ul>${items}</ul>`;
  }

  let dependentsHtml = '';
  if (issue.dependents && issue.dependents.length > 0) {
    const items = issue.dependents
      .map(d => `<li><span class="badge ${d.status}">${d.status}</span> <strong>${escapeHtml(d.id)}</strong> — ${escapeHtml(d.title)}</li>`)
      .join('\n');
    dependentsHtml = `<h3>Dependents (blocked by this)</h3><ul>${items}</ul>`;
  }

  const createdAt = issue.created_at ? new Date(issue.created_at).toLocaleString() : 'unknown';
  const updatedAt = issue.updated_at ? new Date(issue.updated_at).toLocaleString() : 'unknown';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style>
  body {
    font-family: var(--vscode-font-family, sans-serif);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    padding: 16px 24px;
    line-height: 1.5;
  }
  h1 { font-size: 1.4em; margin-bottom: 4px; }
  h3 { margin-top: 20px; margin-bottom: 8px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 4px; }
  .subtitle { color: var(--vscode-descriptionForeground); margin-bottom: 16px; }
  .meta { display: flex; flex-wrap: wrap; gap: 16px; margin-bottom: 16px; }
  .meta-item { display: flex; flex-direction: column; }
  .meta-label { font-size: 0.8em; color: var(--vscode-descriptionForeground); text-transform: uppercase; letter-spacing: 0.05em; }
  .meta-value { font-size: 0.95em; }
  .badge {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 10px;
    font-size: 0.8em;
    font-weight: 500;
  }
  .badge.open { background: var(--vscode-charts-blue, #007acc); color: white; }
  .badge.closed, .badge.done { background: var(--vscode-charts-green, #388a34); color: white; }
  .badge.in-progress, .badge.in_progress { background: var(--vscode-charts-orange, #d18616); color: white; }
  .badge.blocked { background: var(--vscode-charts-red, #d32f2f); color: white; }
  .badge.deferred { background: #888; color: white; }
  .label {
    display: inline-block;
    padding: 1px 8px;
    border-radius: 10px;
    font-size: 0.8em;
    font-weight: 500;
    margin-right: 4px;
    margin-bottom: 4px;
  }
  .label.needs-work { background: var(--vscode-charts-orange, #d18616); color: white; }
  .label.in-review { background: var(--vscode-charts-blue, #007acc); color: white; }
  .label.needs-human-review { background: var(--vscode-charts-purple, #8a2be2); color: white; }
  .label.changes-requested { background: var(--vscode-charts-red, #d32f2f); color: white; }
  .label.stacked { background: var(--vscode-charts-green, #388a34); color: white; }
  .label.other { background: rgba(127,127,127,0.3); }
  .description {
    background: var(--vscode-textBlockQuote-background, rgba(127,127,127,0.1));
    border-left: 3px solid var(--vscode-textBlockQuote-border, #007acc);
    padding: 12px 16px;
    border-radius: 0 4px 4px 0;
    white-space: pre-wrap;
    font-size: 0.95em;
  }
  .muted { color: var(--vscode-descriptionForeground); font-style: italic; }
  code {
    background: var(--vscode-textCodeBlock-background, rgba(127,127,127,0.15));
    padding: 2px 6px;
    border-radius: 3px;
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 0.9em;
  }
  ul { padding-left: 20px; }
  li { margin-bottom: 4px; }
</style>
</head>
<body>
  <h1>${escapeHtml(issue.title)}</h1>
  <div class="subtitle">${escapeHtml(issue.id)} &middot; ${escapeHtml(issue.issue_type)}</div>

  <div class="meta">
    <div class="meta-item">
      <span class="meta-label">Status</span>
      <span class="meta-value"><span class="badge ${issue.status}">${escapeHtml(issue.status)}</span></span>
    </div>
    <div class="meta-item">
      <span class="meta-label">Priority</span>
      <span class="meta-value">${escapeHtml(priorityLabel)}</span>
    </div>
    <div class="meta-item">
      <span class="meta-label">Owner</span>
      <span class="meta-value">${issue.owner ? escapeHtml(issue.owner) : '<span class="muted">unassigned</span>'}</span>
    </div>
    <div class="meta-item">
      <span class="meta-label">Branch</span>
      <span class="meta-value"><code>${escapeHtml(branch)}</code></span>
    </div>
    <div class="meta-item">
      <span class="meta-label">Diff against</span>
      <span class="meta-value"><code>${escapeHtml(parentBranch)}</code></span>
    </div>
  </div>

  <div class="meta">
    <div class="meta-item">
      <span class="meta-label">Created</span>
      <span class="meta-value">${escapeHtml(createdAt)}${issue.created_by ? ` by ${escapeHtml(issue.created_by)}` : ''}</span>
    </div>
    <div class="meta-item">
      <span class="meta-label">Updated</span>
      <span class="meta-value">${escapeHtml(updatedAt)}</span>
    </div>
  </div>

  ${labelsHtml}

  <h3>Description</h3>
  ${description}

  ${depsHtml}
  ${dependentsHtml}
</body>
</html>`;
}
