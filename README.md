# Workspace Chats for Codex

Open **Workspace Chats** (the two overlapping speech bubbles in the Activity Bar). **Usage** folds at the bottom. Each limit has one meter, its percentage used and the time until reset. Hover over the countdown for the local reset date and time. The **+** on the chat list opens a new editor tab that stays open. Select a chat to open it in the official OpenAI Codex editor. Selecting it again focuses its existing tab. Search and refresh are beside **+**.

The list includes every page of local Codex history for the signed-in account whose recorded starting folder matches an open VS Code workspace root. Multi-root workspaces include each open root. A neighboring project, a nested project opened separately, and a separate Git worktree have their own histories. An empty window, remote window, WSL Codex installation or untrusted workspace cannot display the local list. A blank draft appears in the history after Codex saves a thread with a starting folder.

Use the **…** menu on the chat list to create a group, change the sort order, or show archived chats. Drag one or more chats onto a group or Ungrouped. Right-click a chat to rename it in Codex, mark it read or unread, copy its ID, move it, pin it, or archive it. If an editor shows “Codex could not start”, right-click the chat and choose **Reopen Chat Editor** to recreate that tab. Expand **Archived** and use **Restore Chat** to bring it back. Archive and restore update Codex’s own archive. Removing a group leaves its chats in the workspace. Group names, membership, pins, sort order and the archive toggle are saved in VS Code’s local workspace state.

## Status and usage

| Label | What the sidebar observed |
| --- | --- |
| Running | Codex reports an active turn, or a current saved turn has an active Windows writer. |
| Waiting for you / Waiting for approval | The connected Codex server reported the corresponding active flag. |
| Question for you | The latest turn contains a structured Codex question with no later user reply recorded in that turn. |
| New reply | Codex’s read receipt identifies a completed turn to read. When receipts are unavailable, a newer completion is compared with the last turn seen here. |
| Unread | The chat was explicitly marked unread. |
| Finished / Interrupted / Failed | The latest turn’s recorded outcome. |
| Last seen running / Status unavailable | A live owner could not be confirmed or no turn status was available. |

Each VS Code window runs its own Codex backend. A transient permission prompt in another backend can appear as **Running** until the user opens that tab. The Codex editor handles all approval decisions and read receipts. The sidebar refreshes about every seven seconds while visible. Usage refreshes about every 90 seconds and shows the windows and reset times that OpenAI returns for the account. Times are local.

## What runs

This private, locally built extension uses Microsoft’s built-in tree view and editor APIs, Node built-ins, and the Codex executable bundled with the installed `openai.chatgpt` extension. It has no npm packages, install scripts, hosted assets, telemetry, or separate network client. The usage footer renders local HTML with scripts and resource access disabled. The bundled Codex process uses the existing local sign-in and can contact OpenAI for account usage. The sidebar sends no prompts and never runs workspace scripts.

The app-server operations are limited to initialization, folder-scoped thread listing, latest-turn metadata, quota, chat rename, explicit read/unread marks, archive and restore. The optional read-only SQLite query asks Codex’s local history index for turn status and the order of structured questions and replies for matched IDs. Chat titles are shown in the list. Group storage retains IDs, local group names and display preferences. No transcript is copied into workspace storage. The history index and editor routes are version-specific and may need updating when OpenAI changes them. The local VSIX is privately built and unsigned.

Based on the official [Microsoft Tree View API](https://code.visualstudio.com/api/extension-guides/tree-view) and [OpenAI Codex app-server protocol](https://developers.openai.com/codex/app-server/).

## Build and validation

Run `python tools/package.py <output.vsix>` from this directory. The deterministic packager includes an explicit list of runtime files, checks the bytes in the finished archive and prints its SHA-256. Run `node --test tests/unit.cjs tests/writer.cjs` for the offline checks. The extension-host tests exercise the installed VSIX in an isolated VS Code profile with the official OpenAI editor and disposable chat history. No production chat is used in the archive and restore tests.
