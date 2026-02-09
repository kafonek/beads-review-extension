# Beads Review VS Code Extension

## Build & Deploy

After every build (`npm run build`), copy both `package.json` and `dist/extension.js` to the installed extension directory. VS Code/Cursor reads menu declarations and other contributes from `package.json` at the install location, not from the bundled JS.

```sh
npm run build
cp package.json dist/extension.js ~/.cursor/extensions/undefined_publisher.beads-review-0.1.0/
cp dist/extension.js ~/.cursor/extensions/undefined_publisher.beads-review-0.1.0/dist/
```

Then reload the window in Cursor (`Developer: Reload Window`).

## Lint / Type-check

```sh
npm run lint
```

## Project Structure

- `src/extension.ts` — Extension entry point, command registration
- `src/beadsProvider.ts` — Tree data provider, issue/file tree items, diff/webview rendering
- `src/beadsUtils.ts` — Beads CLI wrappers (list issues, show issue, branch mapping)
- `src/gitUtils.ts` — Git CLI wrappers (worktrees, changed files, file content)
- `package.json` — Extension manifest (commands, menus, views, configuration)
