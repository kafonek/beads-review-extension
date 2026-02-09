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
 * Given an issue, find the parent branch to diff against.
 * Looks for `depends_on_id` entries with type "blocks" in the issue's dependencies,
 * then maps the parent issue ID to its branch name.
 * Falls back to "main" if no parent dependency is found.
 */
export function getParentBranch(
  issue: BeadsIssue,
  branchMap: Map<string, string>
): string {
  if (issue.dependencies && issue.dependencies.length > 0) {
    for (const dep of issue.dependencies) {
      if (dep.type === 'blocks') {
        const parentBranch = branchMap.get(dep.depends_on_id);
        if (parentBranch) {
          return parentBranch;
        }
      }
    }
  }
  return 'main';
}

/**
 * Build a map from issue ID to branch name by looking at all branches
 * that match the beads naming pattern: <project>-<id>/<desc>
 */
export function buildBranchMap(branches: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const branch of branches) {
    // Branches look like: cratetrain-rs-71g/scoped-resource
    // The issue ID is the part before the first slash
    const slashIdx = branch.indexOf('/');
    if (slashIdx !== -1) {
      const issueId = branch.substring(0, slashIdx);
      map.set(issueId, branch);
    }
  }
  return map;
}
