import * as cp from 'child_process';

export interface Worktree {
  path: string;
  head: string;
  branch?: string;
}

export interface ChangedFile {
  status: string; // A, M, D, R, C, etc.
  path: string;
  oldPath?: string; // for renames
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

export async function getWorktrees(repoPath: string): Promise<Worktree[]> {
  const output = await exec('git worktree list --porcelain', repoPath);
  const worktrees: Worktree[] = [];
  let current: Partial<Worktree> = {};

  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current.path) {
        worktrees.push(current as Worktree);
      }
      current = { path: line.substring('worktree '.length) };
    } else if (line.startsWith('HEAD ')) {
      current.head = line.substring('HEAD '.length);
    } else if (line.startsWith('branch ')) {
      // Strip refs/heads/ prefix
      current.branch = line.substring('branch '.length).replace('refs/heads/', '');
    } else if (line === '' && current.path) {
      worktrees.push(current as Worktree);
      current = {};
    }
  }
  if (current.path) {
    worktrees.push(current as Worktree);
  }

  return worktrees;
}

export async function getBranches(repoPath: string): Promise<string[]> {
  const output = await exec('git branch --list', repoPath);
  return output
    .split('\n')
    .map(line => line.replace(/^[*+]\s+/, '').trim())
    .filter(line => line.length > 0);
}

export async function getChangedFiles(
  repoPath: string,
  baseBranch: string,
  headBranch: string
): Promise<ChangedFile[]> {
  const output = await exec(
    `git diff --name-status ${baseBranch}...${headBranch}`,
    repoPath
  );
  const files: ChangedFile[] = [];
  for (const line of output.split('\n')) {
    if (!line.trim()) { continue; }
    const parts = line.split('\t');
    if (parts.length >= 2) {
      const status = parts[0].charAt(0); // R100 -> R, etc.
      if (parts.length >= 3 && (status === 'R' || status === 'C')) {
        files.push({ status, oldPath: parts[1], path: parts[2] });
      } else {
        files.push({ status, path: parts[1] });
      }
    }
  }
  return files;
}

/**
 * Find the closest parent among candidate branches using git merge-base.
 * The closest parent is the one whose merge-base with the target branch
 * is the most recent (highest commit count from repo root).
 * Falls back to 'main' if no candidates or on error.
 */
export async function findClosestParent(
  repoPath: string,
  targetBranch: string,
  candidateBranches: string[]
): Promise<string> {
  if (candidateBranches.length === 0) {
    return 'main';
  }

  let bestBranch = 'main';
  let bestDistance = Infinity;

  // Include main as a candidate
  const allCandidates = ['main', ...candidateBranches];

  for (const candidate of allCandidates) {
    if (candidate === targetBranch) { continue; }
    try {
      // Count commits between merge-base and target — fewer = closer parent
      const mergeBase = (await exec(
        `git merge-base ${candidate} ${targetBranch}`,
        repoPath
      )).trim();
      const countOutput = (await exec(
        `git rev-list --count ${mergeBase}..${targetBranch}`,
        repoPath
      )).trim();
      const distance = parseInt(countOutput, 10);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestBranch = candidate;
      }
    } catch {
      // Skip branches that can't be compared
    }
  }

  return bestBranch;
}

export async function getGraphiteParentMap(repoPath: string): Promise<Map<string, string>> {
  const output = await exec('gt state --no-interactive', repoPath);
  const state = JSON.parse(output);
  const map = new Map<string, string>();
  for (const [branch, info] of Object.entries(state) as [string, { trunk?: boolean; parents?: { ref: string }[] }][]) {
    if (!info.trunk && info.parents && info.parents.length > 0) {
      map.set(branch, info.parents[0].ref);
    }
  }
  return map;
}

export async function getFileContent(
  repoPath: string,
  ref: string,
  filePath: string
): Promise<string> {
  try {
    return await exec(`git show ${ref}:${filePath}`, repoPath);
  } catch {
    // File doesn't exist at this ref (e.g., newly added file)
    return '';
  }
}
