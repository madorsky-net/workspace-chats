---
name: preview-workspace-chats-pr
description: Set up or reopen a local pre-merge test of an open madorsky-net/workspace-chats PR on Windows, using its exact packaged VSIX, disposable VS Code and Codex profiles, and realistic sample chats. Use when a contributor asks to try a PR locally, configure it with test data, or review sidebar changes before merging.
---

# Preview a Workspace Chats PR

Accept a PR number or URL. If omitted, use the PR identified in the conversation. Read the applicable AGENTS.md. Resolve REPO from a trusted Workspace Chats checkout with `git rev-parse --show-toplevel`. SKILL is the directory containing this file. Prepare and open the preview for the user. A preview request authorizes local testing only. Leave merge and publication to a separate request.

## Select the build

1. Run `gh pr view N -R madorsky-net/workspace-chats --json state,headRefOid,url`. Require an open PR. Match a successful build of the PR head in the Marketplace workflow using `gh run list` and `gh run view`. Check both the PR number and commit SHA. The workflow file is `marketplace.yml` and its VSIX artifact is normally `marketplace-vsix`. On repositories using a synthetic merge SHA, verify the pull request head recorded in the run.
2. Create PREVIEW_ROOT outside the repository, under the workspace deployment directory if configured, otherwise under the system temporary directory. Include the PR number and short head SHA in its name. Download with `gh run download RUN_ID -R madorsky-net/workspace-chats -n marketplace-vsix -D DIRECTORY`. Read `extension/package.json` from the VSIX zip. Check publisher, package name, version, dependencies and VS Code engine. Review the PR diff and dependencies before running the package. Record PR number, full SHA, run URL, version, VSIX SHA-256 and fixture path locally. Reuse a verified fixture for the same revision. Give a newer head a separate directory. If CI has no successful matching artifact, report that, or build and test the exact head following the release guide and label it locally built. Never substitute a Marketplace build.

## Create the review workspace

Use a Node runtime with built-in SQLite and a compatible official VS Code for Windows. Resolve Node from PATH or the installed Codex primary runtime. Locate the installed official OpenAI extension by its ID `openai.chatgpt`. Use trusted fixture code from the trusted main checkout at REPO. Keep test data, extensions and profile files inside the selected preview directory.

1. For a new preview run `node REPO/tests/fixture.cjs PREVIEW_ROOT OFFICIAL_EXTENSION_DIR`. It prints a generated host directory containing `fixture.json`. Use the stored fixture path when reopening an existing preview.
2. Install the packaged candidate into that fixture using the official VS Code CLI with **both** `--user-data-dir HOST/vscode` and `--extensions-dir HOST/extensions`. Supply these paths also when installing the official Codex dependency and checking `--list-extensions --show-versions`. Verify the exact PR package version and the OpenAI dependency. Do not copy any personal profile or Codex credentials.
3. Run `node SKILL/scripts/seed.cjs REPO PREVIEW_ROOT HOST/fixture.json` once when creating the fixture. It seeds short and long synthetic histories and uses the official local app server to verify project scoping. A repeat call checks the same IDs without duplicating chats. On an ordinary reopen, skip reseeding to preserve intentional archive/delete tests. Extend the fixture for the actual feature under review if these rows do not exercise it. The synthetic histories test sidebar behavior locally. A signed-out preview cannot verify live account quotas or a new model turn.
4. Run `node SKILL/scripts/open.cjs HOST/fixture.json PATH/TO/Code.exe`. Use the installed editor or a compatible official portable copy if an update has blocked startup. This opens the generated **project folder**, a dedicated review profile and the real packaged extension. The bundled focus helper only opens the sidebar using its public view command. The preview stays open for manual testing.
5. Save a clickable Windows launcher alongside the VSIX with `node SKILL/scripts/launcher.cjs HOST/fixture.json PATH/TO/Code.exe PR_NUMBER`. The launcher references the skill scripts by absolute path. Keep the checkout available for as long as the preview is in use. On subsequent calls open the saved launcher after verifying the PR head.

## Confirm and hand off

Verify the isolated editor shows the generated project folder, the reviewed VSIX activates, and at least one short and one long fixture title are visible in the **rendered sidebar**. An extension activation log or a successful process launch alone does not verify the UI. When practical, exercise the changed behavior at its boundary and undo any test-only setting change. If testing a first-use experience, start with a fresh fixture. Provide the local launcher link, PR link, tested version or short SHA and one specific thing to try. State exactly which checks passed and any features still needing a signed-in account.