---
name: test-workspace-chats-migration
description: Verify the Workspace Chats publisher migration in disposable Windows VS Code and Codex profiles against a candidate VSIX.
---

From the extension checkout, run the packaged migration scenario with Windows desktop VS Code, its official Codex extension, Python 3 and Node with SQLite support.

    ./tests/run-workspace.ps1 -MigrationOnly -PackagePath <candidate.vsix>

Omit the package path to build from this checkout. Supply -Node and -Python if the executables are outside PATH. The runner creates a temporary workspace, extensions directory and Codex home. It seeds the legacy publisher’s workspace state and a native section, closes VS Code, previews and applies the migration twice, and starts the candidate under the new publisher. Use the generated fixture exclusively for this test.

Check both migration receipts in the printed disposable workspace. Report the tested package, whether the group still contains its original chat, and whether renaming it updates the original native section ID. A migration script exit code alone does not establish these outcomes.
