# Beads Review

A VS Code / Cursor extension for reviewing diffs between [Beads](https://beads.dev) issue branches and their parent branches.

## Features

- Tree view of Beads issues with status icons and workflow labels
- Inline file diffs between each issue branch and its parent
- Issue detail webview with description, labels, dependencies, and comments
- Right-click "Open in Integrated Terminal" on any issue to open a terminal at its worktree
- Right-click "Show Issue" on worktree folders in the file explorer to jump to that issue in the tree

## Installation

### From source

```sh
git clone https://github.com/kafonek/beads-review-extension.git
cd beads-review-extension
npm install
npm run build
```

Then copy the built extension into your editor's extensions directory:

**Cursor:**

```sh
mkdir -p ~/.cursor/extensions/undefined_publisher.beads-review-0.1.0/dist
cp package.json dist/extension.js ~/.cursor/extensions/undefined_publisher.beads-review-0.1.0/
cp dist/extension.js ~/.cursor/extensions/undefined_publisher.beads-review-0.1.0/dist/
```

**VS Code:**

```sh
mkdir -p ~/.vscode/extensions/undefined_publisher.beads-review-0.1.0/dist
cp package.json dist/extension.js ~/.vscode/extensions/undefined_publisher.beads-review-0.1.0/
cp dist/extension.js ~/.vscode/extensions/undefined_publisher.beads-review-0.1.0/dist/
```

After copying, reload the window (`Developer: Reload Window` from the command palette).

### From VSIX

If a `.vsix` file is available, you can install it directly:

```sh
# Cursor
cursor --install-extension beads-review-0.1.0.vsix

# VS Code
code --install-extension beads-review-0.1.0.vsix
```

## Setup

1. Open the command palette and run **Beads Review: Set Repository Path**, or set `beadsReview.repoPath` in your settings to the path of a git repository with a `.beads/` directory.
2. The Beads Review panel appears in the activity bar. Click it to load your issues.

## Development

```sh
npm run build    # bundle with esbuild
npm run watch    # rebuild on file changes
npm run lint     # type-check with tsc
```
