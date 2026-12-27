---
name: update-workspace-chats-compatibility
description: Check or advance Workspace Chats’ rolling VS Code minimum and verify the Windows, macOS and Linux test matrices for PRs, previews and stable releases. Use when refreshing editor support or reviewing compatibility coverage.
---

# Update Workspace Chats compatibility

Work from the extension repository root with Node 24. Follow [the release guide](../../../docs/releases.md#rolling-vs-code-compatibility) and the repository's PR instructions. Inspect the current branch and any package.json changes first.

1. Run `node tools/editor-versions.cjs` for a read-only report. Compare `sourceMinimum` with `minimum` and report the inclusive UTC dates. If the lookup fails, investigate the index or Windows archive headers before proposing a change.
2. When asked to refresh the minimum, run `node tools/editor-versions.cjs --write-minimum` on the change branch. Inspect `git diff -- package.json` for just the intended engine change. A matching value needs no edit. CI recalculates the packaged minimum on each build even between source updates.
3. Run `node --test tests/editor-versions.cjs`. Inspect `node tools/editor-versions.cjs --preview` and `node tools/editor-versions.cjs --stable` for the expanded jobs. For previews verify the newest patch per minor on Windows and only the latest eligible release on macOS and Linux. For stable verify every eligible release on Windows and Linux and only the latest on macOS. A minimum below the first preview patch belongs in the stable tests. Draft PRs run no jobs.
4. Change the selector, its date fixtures and the release guide together if asked to change the policy. The workflow consumes the generated jobs directly. Keep dates, counts and individual releases out of runner configuration.
5. For a change, build the VSIX with `python tools/package.py` and an output path outside the checkout. Check `extension/package.json` and `extension.vsixmanifest` agree on the engine. Record the old and new minimum, both job counts, and the actual checks run. Follow the repository review process. Refreshing compatibility does not publish a release.
