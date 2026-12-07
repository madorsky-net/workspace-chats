# Codex Chats

Browse and organize workspace chats in a VS Code sidebar, then open them in the official Codex editor. The screenshots below use a disposable demo workspace.

![Codex Chats sidebar with one toolbar for new chat, create group, more actions, filter and search](docs/screenshots/v0.12.3/chat-list.png)

Open **Codex Chats** (the two overlapping speech bubbles in the Activity Bar). The collapsible **Usage** section shows a thin bar, percentage used and reset countdown for each limit Codex reports. The account line shows your signed-in email when available. The sidebar highlights the saved Codex chat in the active editor when VS Code restores the window or you switch tabs. It expands the matching group without moving keyboard focus. The list checks for chats every seven seconds while visible. Usage polls about every 90 seconds and also accepts Codex limit updates. Choose **More actions → Refresh chats and usage** for an immediate check, including after signing in again.

![Restored active chat highlighted in its group](docs/screenshots/v0.12.3/active-chat.png)

Choose **View details** for the percentage used in each allowance window, local reset times, pacing guidance and reported account-wide token activity. **Open usage online** opens the signed-in Codex usage dashboard. If Codex identifies an available banked reset, **Use one reset…** asks for confirmation before spending that credit. In Settings, **Codex Chats › Usage Position** moves the section to the top or bottom (default). Five-hour and weekly limits appear together when the account reports both.

Click **+** to open a new editor tab that stays open. Select a chat to open it in the official OpenAI Codex editor. Selecting it again focuses its existing tab. Opening a chat or switching to its tab marks its visible result as read. Background tabs keep their unread indicators. If you explicitly mark the current chat unread, it stays marked until you revisit it. Keep the official OpenAI extension enabled for its editor and runtime. You can use Codex Chats as your only visible chat sidebar.

Choose **… → Model configuration**. Choose a default model and reasoning effort at the top. Under **Models shown in chat**, check the models you want in the native Codex editor picker. At least one model must be checked. The default selector lists the checked models.

Click **Save**, then run **Developer: Reload Window** for the official editor to load the updated list. The settings apply to local Codex clients sharing the same configuration. Other profiles or managed settings can take precedence.

The checklist saves a snapshot of the official runtime's catalog with the selected visibility. To return to the standard, updating catalog, check every model, save, and reload. An existing custom catalog or custom provider controls its own model list.

![Default model and effort above a checklist with two models selected](docs/screenshots/v0.13.0/model-configuration.png)

The list includes every page of local Codex history for the signed-in account whose recorded starting folder matches an open VS Code workspace root. Multi-root workspaces include each open root. A neighboring project, a nested project opened separately, and a separate Git worktree have their own histories. An empty window, remote window, WSL Codex installation or untrusted workspace cannot display the local list. A blank draft appears in the history after Codex saves a thread with a starting folder.

Click **Create Group** (the folder with a plus beside **New Chat**) and enter a name. Open **…** to see the current order in parentheses beside **Sort chats**. Choose it to change the order. Check **Show archived chats** to include the archive in this workspace, or clear it to hide the archive. Drag one or more chats onto a group or Ungrouped. The floating label shows the chat title and destination, and a dashed outline marks the receiving group. Release to move, or press Escape to cancel. Right-click a chat to rename it in Codex, mark it read or unread, copy its ID, move it, pin it, or archive it. If an editor shows “Codex could not start”, right-click the chat and choose **Reopen Chat Editor** to recreate that tab. Expand **Archived** and use **Restore Chat** to bring it back. Archive and restore update Codex’s own archive. Removing a group leaves its chats in the workspace. Group names, membership, pins, sort order and the archive toggle are saved in VS Code’s local workspace state.

![More actions showing Sort chats (Last updated) and Show archived chats checked](docs/screenshots/v0.13.2/menu-state.png)

![Dragging a demo chat onto a group with a dashed drop target and destination label](docs/screenshots/v0.4.3/drag-feedback.png)

Hover over a chat to reveal the pencil (**Rename session**) and archive box (**Archive session**) at the right edge. These actions also work in search results. With the row focused, press **Tab** to reach the buttons and **Enter** to activate one. To bring a chat back, use **… → Show or Hide Archived Chats**, then right-click it and choose **Restore Chat**.

![A demo chat with its pencil and archive buttons and the Archive session tooltip](docs/screenshots/v0.10.0/hover-actions.png)

## Search and filter chats

Select the **magnifying glass** in the sidebar, or run **Codex Chats: Find Chat in This Workspace**. The field opens on the toolbar immediately to the left of Filter. In a narrow sidebar, the **…** menu also holds Create Group while you search. Type part of a title to see matching chats across groups, including collapsed groups. Matches in titles are highlighted. Click a result or press **Enter** to open the first result in its Codex editor. **Escape** clears the search and restores the group layout.

![Search field on the toolbar to the left of Filter, with two highlighted matches below](docs/screenshots/v0.12.3/sidebar-search.png)

Select the **funnel** to filter by status or by open and closed tabs in this window. **Active** includes chats that are working or need input. Checking two statuses includes either. Adding a tab filter narrows those results. The counts update as you search or change filters. **Clear filters** keeps your search text.

![Sidebar filter menu showing Active, status and tab options alongside their counts](docs/screenshots/v0.12.3/sidebar-filters.png)

## Status and usage

In **View details**, daily token rows run from the current weekly allowance start through today, up to seven calendar dates. Labels include the weekday and abbreviated month. A dash means Codex has yet to report a count for that date. A reported zero displays as 0. With only a five-hour limit the chart shows the calendar dates touched so far by that window. If the reset schedule is unavailable, the chart shows the last seven dates. Codex supplies whole-day account totals, so a date containing a mid-day reset can include usage from both sides of the reset.

Daily totals, the daily peak, and **Lifetime tokens (all workspaces)** use compact labels such as **10.5K**, **2.4M**, and **1.2B**. Hover over a number for the exact count. Lifetime tokens come directly from the signed-in Codex account’s all-time activity summary. The weekly allowance bar shows the percentage Codex reports for the current window. **Open usage online** opens the [usage overview](https://chatgpt.com/settings/usage?tab=overview).

![Usage details with a compact all-workspace lifetime total, daily token counts and a demo banked reset](docs/screenshots/v0.12.4/account-lifetime.png)

**Auto Title Emoji** is on by default. Visiting a saved chat in its Codex editor or opening it from this list adds one leading topic emoji to the saved Codex thread name. While visible, the sidebar also watches for newly created chats and new turns in the workspace. Existing names keep their wording, including any personal prefix. To override a choice, rename the chat with any approved emoji. Codex Chats saves the name through Codex’s `thread/name/set` operation. Another client reading the same local thread can retrieve that name. The desktop app controls the title displayed in its own search results.

Press **Ctrl+,** and search for `codexChats.titleEmojiRules`. Choose **User** to set your defaults or **Workspace** to give this project its own list. In a multi-root workspace you can also select a folder. Each override replaces the entire list for that scope. **Auto Title Emoji** supports the same scopes, so you can turn it off for one project. Enter one emoji and its topics per line.

```text
🧪 Tests, QA and coverage
📚 Documentation and guides
🛠️ Otherwise
```

The extension matches words in the title and short opening preview locally. Built-in topics also recognize common terms such as SSO for security and README for documentation. Earlier lines win ties. An optional **Otherwise** line supplies a fallback. Without one, unmatched chats keep their name. A prefix still listed in your rules is preserved. Removing a prefix makes that chat eligible for a new one the next time it is visited or has new activity. **Reset Setting** on the Workspace tab restores the inherited rules for that project.

![User and Workspace tabs with three project-specific emoji rules in Workspace Settings](docs/screenshots/v0.11.0/workspace-emoji.png)

The markers follow Anthropic’s Claude Code Sessions list, checked against version 2.1.337. With Claude’s **New Look** enabled, the list uses these markers. Hover over a chat for its turn details or open **… → Chat Status Key**.

![Chat Status Key showing the gray open dot, empty closed slot, three working dots, blue input halo, orange unread dot, dotted working ring and hollow input ring](docs/screenshots/v0.8.0/status-key.png)

| Marker | Meaning |
| --- | --- |
| Small gray dot | The chat has an open editor tab in this window and needs no attention. |
| Empty space | The chat is closed here and has no unread result or pending activity. |
| Three orange dots | **Working**. Codex is running a turn. |
| Blue dot with a halo | **Needs input**. Codex has a question or permission request for you. |
| Solid orange dot | **Unread**. A reply finished, or you explicitly marked the chat unread. |
| Dotted orange ring | Codex is working outside an identified session tab in this window. |
| Hollow blue ring | The chat needs input outside an identified session tab in this window. |

Needs input takes priority over working, then unread, then the open or closed marker. Every row says **Open** or **Closed** for its editor tab in this window. Beside it are the cumulative tokens Codex recorded for that thread and the time since its last recorded activity. Hover over the row for the exact token count. A dash means the local index has no recorded total. The time reflects chat activity, so simply viewing a tab can leave its age unchanged. All editor groups count, including background tabs. The tab indicators update on VS Code’s open and close events. A blank draft has no session ID for the sidebar to associate until Codex exposes one. The sidebar can detect a live writer outside its identified tabs. The specific other window or process is unavailable.

With Claude’s classic look, working uses a solid green dot and needs input uses a solid blue dot. The extension follows the user-level `claudeCode.newLook` setting when available. It uses the new look if Claude is absent. Claude Code is an optional visual reference. The installed OpenAI Codex extension supplies the editor and runtime.

Each VS Code window runs its own Codex backend. A transient permission prompt in another backend can appear as **Running** in the sidebar. Open the chat to see and respond to the prompt. The sidebar checks the saved read-state revision before updating it so a newer reply can stay unread. If Codex has no durable receipt, the sidebar remembers the last completed turn seen here. Chats refresh about every seven seconds while the list is visible. Usage refreshes about every 90 seconds.

## What runs

This private, locally built extension uses Microsoft’s webview and editor APIs, Node built-ins, and the Codex executable bundled with the installed `openai.chatgpt` extension. It has no npm packages, install scripts, hosted assets, telemetry, or separate network client. The chat list and Usage share one view. Usage fits its visible rows and stays pinned as chats scroll. The bundled sidebar script handles navigation, selection, grouping and collapse. Its content policy restricts scripts to the bundled entry point and its only command link opens local usage details. The status key uses a native VS Code control. The bundled Codex process uses the existing local sign-in and can contact OpenAI for account usage. The sidebar sends no prompts and never runs workspace scripts.

The app-server operations are limited to initialization, folder-scoped thread listing, latest-turn metadata, account label, quota, on-demand account token activity and confirmed reset redemption, chat rename, read/unread marks, archive and restore, model listing, configuration reads and saving the selected model settings. For a custom shortlist, the extension exports model metadata using the official bundled Codex executable and stores the generated catalog under `$CODEX_HOME/codex-chats-catalogs/`. The optional read-only SQLite query asks Codex’s local history index for turn status and the order of structured questions and replies for matched IDs. A batched read from the local state index retrieves the saved token totals for those listed threads, including displayed archives. Chat titles are shown in the list. Group storage retains IDs, local group names and display preferences. No transcript is copied into workspace storage. The history index and editor routes are version-specific and may need updating when OpenAI changes them. The local VSIX is privately built and unsigned.

Based on the official [Microsoft Tree View API](https://code.visualstudio.com/api/extension-guides/tree-view) and [OpenAI Codex app-server protocol](https://developers.openai.com/codex/app-server/).

## Build and validation

Run `python tools/package.py <output.vsix>` from this directory. The deterministic packager includes an explicit list of runtime files, checks the bytes in the finished archive and prints its SHA-256. Run `node --test tests/unit.cjs tests/writer.cjs` for the offline checks. The extension-host tests exercise the installed VSIX in an isolated VS Code profile with the official OpenAI editor and disposable chat history. No production chat is used in the archive and restore tests.
