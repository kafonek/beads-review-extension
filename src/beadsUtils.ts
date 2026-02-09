import * as cp from 'child_process';

export interface BeadsDependency {
  issue_id: string;
  depends_on_id: string;
  type: string;
  created_at: string;
  created_by: string;
}

export interface BeadsRelatedIssue {
  id: string;
  title: string;
  description?: string;
  status: string;
  priority: number;
  issue_type: string;
  owner?: string;
  dependency_type: string;
}

export interface BeadsIssue {
  id: string;
  title: string;
  description?: string;
  status: string;
  priority: number;
  issue_type: string;
  owner?: string;
  created_at?: string;
  created_by?: string;
  updated_at?: string;
  labels?: string[];
  dependencies?: BeadsDependency[];
  dependents?: BeadsRelatedIssue[];
  dependency_count: number;
  dependent_count: number;
}

export interface BeadsComment {
  id: number;
  issue_id: string;
  author: string;
  text: string;
  created_at: string;
}

export interface BeadsIssueDetail {
  id: string;
  title: string;
  description?: string;
  status: string;
  priority: number;
  issue_type: string;
  owner?: string;
  created_at?: string;
  created_by?: string;
  updated_at?: string;
  labels?: string[];
  dependencies?: BeadsRelatedIssue[];
  dependents?: BeadsRelatedIssue[];
  comments?: BeadsComment[];
}

/** Workflow labels used to track review pipeline progress */
export const WORKFLOW_LABELS = [
  'needs-work',
  'in-review',
  'needs-human-review',
  'changes-requested',
  'stacked',
] as const;

export type WorkflowLabel = typeof WORKFLOW_LABELS[number];

/** Extract the workflow label from an issue's labels array, if any */
export function getWorkflowLabel(issue: { labels?: string[] }): WorkflowLabel | undefined {
  if (!issue.labels) { return undefined; }
  for (const label of issue.labels) {
    if ((WORKFLOW_LABELS as readonly string[]).includes(label)) {
      return label as WorkflowLabel;
    }
  }
  return undefined;
}

function exec(command: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    cp.exec(command, { cwd, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${command} failed: ${stderr || err.message}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

export async function listIssues(repoPath: string): Promise<BeadsIssue[]> {
  const output = await exec('bd list --all --json --limit 0', repoPath);
  return JSON.parse(output);
}

export async function showIssue(repoPath: string, id: string): Promise<BeadsIssueDetail> {
  const output = await exec(`bd show --json ${id}`, repoPath);
  const arr = JSON.parse(output);
  return arr[0];
}

/**
 * Build a map from issue ID to branch name using active worktrees.
 *
 * Worktree dirs follow the pattern: `.worktrees/<short-id>-<description>`
 * Branches follow: `<prefix>/<short-id>-<description>`
 *
 * For each issue ID, strip the beads project prefix (e.g. `ctr-`) to get
 * the short ID, then find a worktree whose directory name starts with
 * that short ID followed by `-` (or equals it exactly).
 */
export function buildBranchMap(worktrees: { path: string; branch?: string }[], issueIds: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const id of issueIds) {
    // Strip project prefix: "ctr-tdm" -> "tdm", "ctr-nuk.1" -> "nuk.1"
    const dashIdx = id.indexOf('-');
    const shortId = dashIdx !== -1 ? id.substring(dashIdx + 1) : id;

    for (const wt of worktrees) {
      if (!wt.branch) { continue; }
      // Get worktree dir name: "/path/to/.worktrees/tdm-resource-store" -> "tdm-resource-store"
      const dirName = wt.path.split('/').pop() || '';
      if (dirName === shortId || dirName.startsWith(shortId + '-')) {
        map.set(id, wt.branch);
        break;
      }
    }
  }
  return map;
}
