# Workspace Chats for Codex and Claude

Workspace Chats started as a way to make Codex easier to use in VS Code while preserving the **official Codex agent harness and native editor**.

Back then, finding a chat for the open workspace meant sifting through conversations from every other project. It was hard to group related chats or keep several sessions open at once. You couldn’t tell at a glance which sessions were still running, which needed a reply or how close you were to your usage limits.

Claude Code support came later and follows the same approach. Select a chat and it opens in the official Codex or Claude Code extension, where you send prompts, review changes and approve actions as usual.

Today, one sidebar shows just the chats for your open workspace, with usage meters for both providers. You can group chats by task, keep several open in separate tabs and see which ones need your attention.

![Codex and Claude usage above grouped conversations with topic emojis, a pinned chat and an expanded archive](docs/screenshots/v0.24.0/overview.png)

**Figure: With both providers enabled, the white Codex and orange Claude icons line up at the right edge after each chat’s age. The pin keeps Prepare the next release at the top of its group.**

## Get started

1. Install and sign in to [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt), [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), or both. Workspace Chats installs neither automatically.
2. Install [Workspace Chats](https://marketplace.visualstudio.com/items?itemName=madorsky-net.workspace-chats) and use a trusted local window in desktop VS Code. Each build supports stable VS Code releases from the preceding two calendar months. Update VS Code if the newest extension requires a newer editor.
3. Open **Workspace Chats** in the Activity Bar, select your providers and optionally check **Enable Workspace Chat Orchestrator**. Choose **Save choices**. Click **+** to start a chat. With both providers enabled, use the badge on each plus button to choose one.

![First-time setup with both providers selected and the optional Orchestrator unchecked](docs/screenshots/v0.23.0/setup.png)

**Figure: Group sync and Workspace Chat Orchestrator start unchecked. Saving your choices leaves the browser closed.**

![Codex and Claude new chat buttons beside Create Group](docs/screenshots/v0.20.27/create-actions.png)

**Figure: Start a Codex chat with the white badge or a Claude chat with the orange badge. Use the folder with a plus to create a group.**

## Add a file to Codex from Explorer

With Codex enabled, right-click a single local file in Explorer and choose **Codex: Add to Chat**. The command passes the selected path to the official Codex extension, so you can choose the right file even when several have the same name. It leaves sending the message to you.

Codex briefly opens its sidebar to attach the file. If Workspace Chats was visible, it returns automatically.

![Explorer file menu showing Codex: Add to Chat directly below Claude Code: Add to Chat](docs/screenshots/v0.24.0/explorer.png)

**Figure: Right-clicking index.html in the dist folder targets that file without opening it.**

## Find and organize chats

Chats start in **Ungrouped**. You can open them there without creating a group. If you use a mapped drive, Workspace Chats also looks for Codex chats saved under the folder’s network path when Windows can resolve it.

![Ungrouped with one Claude chat and two Codex chats in a folder without custom groups](docs/screenshots/v0.21.1/ungrouped.png)

**Figure: Ungrouped shows chats from both providers before you create your first group.**

Search both providers by title, or use the filter to see which chats need a reply. Open **…** for workspace actions. Right-click a conversation to rename, pin, move or archive just that chat.

Codex and Claude Code name their own chats. The sidebar shows a short preview until a title arrives. **Auto Title Emoji** uses local rules to match the title and, for Codex, the opening message. Icons stay in the sidebar. Use **Rename** to change a saved title.

In a single folder, Codex creates the chat on your first message. If several new chats appear together, check the group and drag the chat into place if needed. Empty windows and multi-root workspaces use a draft to keep the selected folder. Codex may leave those drafts showing a preview.

| Workspace menu | Chat menu |
| --- | --- |
| ![More menu open below the three dots next to the search field](docs/screenshots/v0.20.19/toolbar.png) | ![Context menu open beside Add keyboard shortcuts in the Release group](docs/screenshots/v0.20.19/actions.png) |
| **Figure: Use the toolbar to change sorting or show archived chats.** | **Figure: Right-click a chat to pin it within its group or reopen its editor.** |

Drag a group heading above or below another group to change the order in this workspace. **Ungrouped** and **Archived** stay at the bottom.

With **Sync workspace groups** enabled, a group gets a Codex section when you add its first Codex chat. Move the last chat out and the empty section disappears. The group stays available in VS Code. Removing the group keeps its chats. Sync also checks previously linked empty sections and leaves sections with archived chats or chats from other workspaces alone.

**Upgrading from an older version?** The first enabled sync checks all workspace names once for empty sections left behind by deleted groups. It also removes unlinked, uncustomized sections named exactly `Chats | Workspace | Group` when their names are unambiguous. If you created an empty section by hand with that exact naming pattern, rename it before upgrading to keep it. Later syncs only clean up linked sections.

![Moving Planning before Support](docs/screenshots/v0.20.22/drag.png)

**Figure: The line above Support shows where Planning and its chat will move.**

Right-click a group and choose **Archive All Chats** to archive its conversations and keep the group. The confirmation includes chats hidden by filters. Open, busy and locked chats are skipped. Claude archives work [a little differently](#known-limitations).

![Group menu with Archive All Chats selected](docs/screenshots/v0.20.22/archive-menu.png)

**Figure: Archive All Chats keeps the group available for new conversations.**

Click the folder button and type the group name at the top of the list. Press Enter to save or Escape to cancel. Click **+** on the group to start a conversation there, or drag an existing chat onto it. Drag a Claude chat onto **Ungrouped** to take it out of its group.

With [Claude: Sync Groups](#sync-groups-with-claude-code) enabled, Workspace Chats briefly focuses the chat and makes the move in Claude Code’s group picker. Keep the window focused while the row shows **Moving to …**.

![New group name field above the chat list](docs/screenshots/v0.20.21/create-group.png)

**Figure: Type a group name directly above your chats and press Enter to save.**

![Workspace Chats sidebar with a Claude chat showing a spinner and Moving to Charts while Claude Code applies the move](docs/screenshots/v0.20.19/claude-moving.png)

**Figure: Plan the sample report shows Moving to Charts until Claude Code confirms the new group.**

![Compare build times dragged from Ungrouped over Infrastructure](docs/screenshots/v0.20.19/move.png)

**Figure: The dashed outline shows where the chat will land when you release it.**

To bring a chat back, choose **… → Show archived chats**, point to the conversation and select the restore button, or right-click it. The pencil renames a chat and leaves it archived. Codex uses its own archive. Claude chats archived here are hidden in this workspace’s sidebar, and Claude Code [needs one more step](#known-limitations). Renaming a Claude chat also renames it in Claude Code. An open chat uses Claude Code’s rename box, and a closed chat gets a title record in its saved history. Workspace Chats also reads Claude Code’s own archive. When it finds archived sessions in this workspace, **Archived** appears automatically unless you have chosen to hide it. Restoring one of those chats here does not change its archive in Claude Code.

When you archive or restore a Codex chat, it moves immediately. A spinner shows where it’s going while Codex responds. If the move fails, the chat returns to its previous group and VS Code shows a warning.

![A Codex chat in Archived with a spinner and Moving to Archived](docs/screenshots/v0.22.10/archive-progress.png)

**Figure: The chat moves into Archived while Codex completes the request.**

![Archived group with rename and restore buttons on a sample chat](docs/screenshots/v0.20.29/archived-buttons.png)

**Figure: Archived chats have a pencil and a restore button.**

Pins belong to Workspace Chats. Right-click a pinned Codex or Claude chat in **Archived** and choose **Unpin Chat** to remove its pin without restoring it.

![Archived chat menu with Unpin Chat between Rename Chat and Unarchive chat](docs/screenshots/v0.22.10/archive-unpin.png)

**Figure: Unpin Chat leaves the conversation in Archived.**

If chats are missing, run **Workspace Chats: Check Claude Archive** from the Command Palette. It refreshes Claude and compares the number of local archived sessions in this VS Code profile with the number matched in the open workspace. Expand the notification for details.

![Claude archive check with eight matched sessions](docs/screenshots/v0.20.28/diagnostic.png)

**Figure: The check reports counts without showing chat names or paths.**

![Open Claude tab highlighted in Planning with the archive collapsed](docs/screenshots/v0.20.25/native-archive.png)

**Figure: The active conversation is selected in Planning. Archived shows one conversation.**

When a saved Claude tab has a unique session binding, Workspace Chats can highlight it even before its transcript becomes available. Chat actions and token totals become available once the transcript loads.

Chats appear as each provider finishes loading. A message above the list names the provider still loading. If a scan fails, select **Retry**.

![Codex chat visible while Claude loads](docs/screenshots/v0.20.23/history-codex.png)

**Figure: You can open the Codex chat while Claude history loads.**

**No folder open?** Workspace Chats shows conversations started in your home directory and chats Codex marks as projectless. Unassigned chats appear under **Ungrouped**. Opening a folder switches the list back to that project.

While the sidebar is visible, Codex and Claude check account limits about every 90 seconds. Both footers show the account when available and the time of the last successful report. Claude Code supplies its email through `auth status --json`. Windows signed into the same Claude account and organization in the same profile share a fresh Claude report until the next reset or for up to 90 seconds. The local report contains the check time and usage figures only. Workspace Chats also remembers the last folder where the usage check succeeded. If limits are unavailable in an empty window, select **Claude usage ? View details ? Refresh** and choose a folder Claude Code already trusts. This keeps your chat list unchanged.

**Missing a chat?** Open the folder where you started it and clear the search and filters. A separate Git worktree has its own history. If a Codex tab fails to load, copy any draft and save attachments before choosing **Reopen Chat Editor**.

On Windows, when restoring Codex chats, Workspace Chats checks the current window’s local Codex log for an initialization reply before starting its own history and usage process. Activation and the log check share a five-second limit. Slow startup alone still allows restoration. If activation fails or Codex logs a fatal error without a new initialization, Workspace Chats skips opening the last saved Codex chat. Restored tabs stay in place even if a background panel times out. Workspace Chats cannot restart a failed native server.

### What do the dots mean?

An orange animation means work is in progress. A blue ring means the chat needs your input. A solid orange dot marks an unread result. Hover over a chat for details or open **… → Chat status key**.

![Chat Status Key listing open, closed, working, needs input, unread and activity outside a listed tab](docs/screenshots/v0.20.19/key.png)

**Figure: A gray dot marks an open, idle chat. An empty space means the chat is closed in this window.**

## Check usage

Hover over a chat to see input and output by model and reasoning effort. Each bar shows a share of the whole chat. A model gets a subtotal only when it ran at more than one effort level. Advisor calls appear separately when Claude records their usage. **Open** means the chat has a tab in this window.

In Settings, set **Workspace Chats → API Cost Currency** to USD, AUD, CAD, EUR, GBP, JPY, RUB or CNY to see an estimated token cost beside each chat. Rubles and yen round to whole units. Positive amounts below one unit appear as <₽1 or <¥1. Large amounts use compact notation such as ₽1.2K. The hover identifies the currency and shows the exchange rate date.

While pricing is enabled, Workspace Chats checks [Models.dev](https://models.dev/) for standard token prices and [Frankfurter](https://frankfurter.dev/) for exchange rates every 24 hours. Both requests use fixed URLs and send no chat content, model selections or account details. Each successful update is cached locally. Offline, the extension uses the last saved rates or bundled defaults. The default **None** hides prices and stops both requests. Actual charges depend on your plan, service tier and tools. Older chats may only have a token total.

![Chat hover showing input, output, token shares and cost by effort and advisor](docs/screenshots/v0.20.20/chat-usage-410.png)

**Figure: The main model used 96% of the tokens. Three advisor calls used the remaining 4%.**

![Two efforts on Fable and a single effort on Sonnet](docs/screenshots/v0.20.20/chat-usage-mixed.png)

**Figure: Fable’s two efforts add up to 85%. Sonnet’s single effort shows its share and cost once.**

![Compact chat hover with one model and one effort](docs/screenshots/v0.20.20/chat-usage-single.png)

**Figure: A single effort fits beside the model name, with input and output counts on the right.**

### Account limits

![Usage above two ungrouped chats in an empty VS Code window](docs/screenshots/v0.20.21/no-folder.png)

**Figure: Usage countdowns stay on one line above the Ungrouped chats.**

Hover over a countdown for the local reset time. Choose **View details** to see the numbers behind a meter.

- **Codex** reports daily tokens for the last 7 or 30 days. **Pending** means the account report hasn’t arrived yet. Refresh checks again.
- **Claude** reports plan limits and spending through the Claude Code `/usage` command. Available meters vary by account. Workspace token counts are separate from plan limits.

| Last 7 days | Last 30 days |
| --- | --- |
| ![Codex daily tokens with the date range menu open](docs/screenshots/v0.20.19/recent.png) | ![Codex monthly chart with a highlighted peak and expanded daily totals](docs/screenshots/v0.20.19/month.png) |
| **Figure: Choose a date range or the current allowance cycle.** | **Figure: The orange line marks the peak. Expand Daily totals to read individual days.** |

### Banked Codex resets

When a banked reset has 24 hours or less left, **Codex usage** shows a countdown even when collapsed. The countdown tracks the first available reset to expire. The timers beside the 5-hour and weekly limits still show when those limits refresh automatically.

![Codex usage with a compact reset expiry countdown beside the heading](docs/screenshots/v0.22.1/reset-countdown.png)

**Figure: The banked reset expires in 3 hours and 16 minutes.**

Select the countdown or **View details** to see the deadline in local time. To use the reset, select **Use one reset…** and confirm.

![Highlighted reset with the local deadline and Use one reset button](docs/screenshots/v0.22.1/reset-details.png)

**Figure: Usage details shows the expiry time and available reset count at the top.**

#### Automatically use an expiring reset

During setup, select **Enable Workspace Chat Orchestrator** and choose **Save choices**. To enable it later, open VS Code **User** settings, search for `workspaceChats.codex.autoUseReset`. This setting is off by default. Turning it on allows Workspace Chats to use a banked reset **without asking for confirmation**. It applies across projects in this local profile. A workspace cannot turn it on.

![Codex: Auto Use Reset checked in VS Code User settings](docs/screenshots/v0.22.11/auto-reset-setting.png)

**Figure: Turn on Codex: Auto Use Reset to use one expiring credit automatically.**

When automatic use is on, the countdown ends with **(auto)**. Hover over it or focus it with the keyboard to see the local deadline and the ten-minute rule.

![Collapsed Codex usage heading showing Reset expires in 47m (auto)](docs/screenshots/v0.22.3/auto-countdown.png)

**Figure: The countdown shows that automatic use is on even when the usage meters are collapsed.**

Keep at least one trusted local VS Code window open with Codex enabled. The sidebar can be hidden. Workspace Chats schedules the earliest available credit for 10 minutes before its deadline. If the computer wakes or VS Code starts inside that window, the next successful check can still use the credit before it expires. Using a reset restores eligible allowances and restarts their refresh schedules.

![The usage report identifies a banked credit and shows that automatic use is on](docs/screenshots/v0.22.2/auto-reset-details.png)

**Figure: The highlighted deadline includes the automatic use status.**

Windows in the same profile share one attempt per account for overlapping ten-minute windows. For example, after an attempt for a credit expiring at 3:30 pm, a credit expiring at 3:35 pm is skipped. A separate credit expiring at 4 pm is eligible at 3:50 pm. Automatic use stays on until you turn it off.

![Automatic Codex reset success notification](docs/screenshots/v0.22.2/auto-reset-applied.png)

**Figure: The window that used the reset reports the result.**

Workspace Chats checks the account, credit ID and deadline again before submitting. It stores hashes of the account and credit IDs with the expiry in local extension storage. If that record cannot be saved, it sends no request. If a request has an uncertain result, check usage online. The extension will not retry it or automatically use an overlapping credit. Separate profiles and devices do not share this record.

## Choose Codex models

With both providers enabled, open **… → Model configuration (Codex)**. With Codex alone, choose **… → Model configuration**. Select your default model and reasoning effort, check the models you want in the picker, then save and reload VS Code.

![Codex model dialog showing a new available model above two selected models](docs/screenshots/v0.20.18/model-configuration.png)

**Figure: Refresh available models puts new choices at the top and keeps your existing selections.**

## Open Workspace Chat Orchestrator on Windows, macOS and Linux

The dashboard ships inside Workspace Chats. Desktop VS Code provides its runtime. No separate companion, Python or system Node.js installation is required. Install and sign in to the official Codex or Claude Code extension for each provider you use.

In VS Code **User** settings, search for `workspaceChats.enableLocalBridge` and select **Enable Local Bridge**. It is off by default. Only trusted local folders and saved local workspaces participate. Turn it off to disconnect without reloading VS Code.

![Enable Local Bridge unchecked in VS Code User settings](docs/screenshots/v0.23.0/bridge-setting.png)

**Figure: Enable Local Bridge is off until you opt in on this machine.**

Choose **… → Open Orchestrator** in Workspace Chats. The first menu item opens the dashboard in your default browser. Workspace Chats starts the local service if needed. Enabling the setting alone leaves it stopped.

![Open Orchestrator at the top of the compact three-dot menu](docs/screenshots/v0.22.5/orchestrator-compact.png)

**Figure: In a narrow sidebar, Open Orchestrator comes before Create group.**

![Open Orchestrator above Sort chats in the wide sidebar](docs/screenshots/v0.22.5/orchestrator-wide.png)

**Figure: In a wide sidebar, Create group stays on the toolbar and Open Orchestrator is still first.**

When the Orchestrator reports pending approvals, questions or failures, click the waiting count in the VS Code status bar to open the next chat in its original workspace. Questions and approvals come first. Resolve requests in the native editor. Hidden workspaces are excluded. The indicator disappears when the queue is empty or the service stops.

Opening a chat through the bridge also reveals Workspace Chats in its current location, whether you docked it in the primary sidebar, secondary sidebar or panel. The selected chat keeps keyboard focus.

![Two chats waiting in the status bar](docs/screenshots/v0.22.7/next-waiting.png)

**Figure: The status bar opens the next waiting chat.**

Once started, the dashboard can list local chats after VS Code exits. Selecting a chat starts the same VS Code installation if necessary and waits for the bridge in the target workspace. Keep the bridge enabled there. Desktop focus and maximization depend on your window manager.

The service listens on `127.0.0.1:47631` only. Use **Open Orchestrator** to connect a browser tab. The extension passes a temporary access key to the tab. Reopen from the menu after restarting the service. Opening it from an updated extension or a different profile restarts the service to pick up the new installation. If you previously used the separate Windows preview, stop it first to free this port.

The dashboard reads both providers’ local history, message excerpts, project paths, groups and cached pricing. It uses installed provider extensions to check usage with your existing sign-ins. Bridge files in `~/.session-deck` contain the access key, workspace paths, open chat IDs and activity. Other programs running as your user can read these files and request a chat. Only enable this on a trusted machine. Opening a chat never approves a request or sends a prompt.

Turning off **Enable Local Bridge** disconnects the window. Closing a browser tab leaves the service running. Run **Workspace Chats: Stop Orchestrator** from the Command Palette to stop it and invalidate its key.

### Workspace Chat Orchestrator preview

The browser dashboard runs on your computer. These screenshots use sample workspaces, messages and usage figures.

![Dark dashboard showing Codex and Claude subscriptions, chat previews and three requests needing attention](docs/screenshots/v0.22.13/orchestrator.png)

**Figure: Select a chat to open it in its workspace. Next waiting cycles through matching requests, even when the previous one is unresolved.**

![Light dashboard with workspace groups and older chats collapsed inside the Atlas group](docs/screenshots/v0.22.13/orchestrator-workspaces.png)

**Figure: On a portrait screen the filters move to the top. Each workspace has its own section for chats older than seven days.**

![Manage workspaces with custom order selected and the maximize option checked](docs/screenshots/v0.22.13/orchestrator-manage.png)

**Figure: Hide workspaces, drag them into a custom order or choose whether to maximize new VS Code windows.**

![Codex chat usage showing token share and estimated cost for two models](docs/screenshots/v0.22.13/orchestrator-usage.png)

**Figure: Select a chat’s usage to see token counts and estimated API costs by model. Subscription charges are separate.**

## Customize your workspace

Open **… → Settings**. Choose **User** for all projects or **Workspace** for just this one. You can switch providers, choose whether Codex or Claude comes first, add topic emojis, move usage below the list or adjust when chat rows wrap.

![Two-line chat rows with provider icons on the right](docs/screenshots/v0.24.0/narrow.png)

**Figure: In a narrow sidebar, usage and age move below the title. Each provider icon sits halfway between the two lines on the right.**

Settings for one provider sit under **Codex** or **Claude**, and their names start with it. **General** holds the rest.

![Codex selected in the list of General, Codex and Claude settings, with five Codex settings beside it](docs/screenshots/v0.22.11/settings-by-provider.png)

**Figure: Pick Codex or Claude to see only the settings for that provider.**

**Upgrading from an older version?** Your choices are copied to the new names when you next open VS Code, and a workspace’s own choices when you open that workspace. The earlier names stay in `settings.json` for older versions, and you can delete them once every computer is up to date. Only `autoUseCodexReset` is removed. If you list a setting by name elsewhere, such as in `settingsSync.ignoredSettings`, add its new name there.

| Earlier name | New name |
| --- | --- |
| `workspaceChats.enableCodex` | `workspaceChats.codex.enabled` |
| `workspaceChats.syncWorkspaceGroups` | `workspaceChats.codex.syncGroups` |
| `workspaceChats.autoUseCodexReset` | `workspaceChats.codex.autoUseReset` |
| `workspaceChats.autoRefreshTabTitle` | `workspaceChats.codex.autoRefreshTabTitle` |
| `workspaceChats.enableClaude` | `workspaceChats.claude.enabled` |

![Auto Title Emoji and the editable Title Emoji Rules in VS Code settings](docs/screenshots/v0.22.0/settings.png)

**Figure: Search for `@ext:madorsky-net.workspace-chats emoji` to change the sidebar icons and matching rules.**

If you mostly use Claude, set **Workspace Chats → First Provider** to **Claude**. Its usage moves above Codex usage, and its **+** button moves to the left in the toolbar and on groups.

![Claude usage above Codex usage, with the Claude plus button on the left in the toolbar and on the Planning group](docs/screenshots/v0.21.0/claude-first.png)

**Figure: With First Provider set to Claude, its usage and plus buttons come first.**


## Sync groups with Claude Code

**Claude: Sync Groups** is off by default, just like Codex section sync. Claude chats move immediately within Workspace Chats. Group changes in either app stay in that app.

For two-way sync, select **Sync groups with Claude Code** during setup or enable **Claude: Sync Groups** in Settings. Moving, archiving or restoring a synced chat opens it briefly and requires the window to stay focused.

**Upgrading?** Saved user and workspace settings still apply. If you relied on the previous default, turn sync on in Settings to keep syncing automatically. Leaving the box checked during earlier setup may have left the setting unset.

To update Claude Code once, choose **… → Sync Claude groups now**. It applies pending group changes, including archives and restores. You can cancel it and continue later.

![More menu open with Sync Claude groups now highlighted](docs/screenshots/v0.22.8/sync-menu.png)

**Figure: Sync Claude groups now appears while group sync with Claude Code is off, or when archived chats have not moved yet.**

If you turn sync back on after moving chats, Workspace Chats asks whether to update Claude Code or use Claude Code’s groups. Your groups stay as they are until you choose.

## Known limitations

Claude Code lets other extensions move a chat only into a group. These Claude actions therefore work differently:

- With sync on, **ungrouping a Claude chat** moves it into a Claude Code group named **Ungrouped (Claude)**, which Workspace Chats creates the first time. Workspace Chats lists those chats under **Ungrouped**. Claude Code’s own sessions list shows **Ungrouped (Claude)** as an ordinary group.
- **Archiving a Claude chat** hides it here and, with **Claude: Sync Groups** on, moves it to a Claude Code group named **Archived (Claude)**. Workspace Chats doesn’t show that group. Claude Code still lists the chats until you archive them there. In its sessions list, right-click **Archived (Claude)** and choose **Archive sessions**. In Claude Code’s classic look, select the chats in that group with Ctrl+click or Shift+click, then right-click and choose **Archive**.
- **Restoring a Claude chat** here moves it back to its group on the next sync. Once Claude Code has archived a chat, unarchive it in Claude Code. If it remains in **Archived (Claude)**, choose **… → Sync Claude groups now** before archiving that group again.
- **Claude chats archived earlier**, while sync was off or while Claude was running, stay where they are in Claude Code. Choose **… → Sync Claude groups now** to move them all. The action disappears when nothing is left and sync is on.
- With sync on, **Remove Group** removes a linked group from Workspace Chats. Claude chats move to **Ungrouped (Claude)** first. The empty group remains in Claude Code and reappears here if you add chats to it there.
- **Synced Claude moves need the window focused.** Each move briefly opens the chat and uses Claude Code’s group picker, so switching windows during a move cancels it.

## Privacy and compatibility

In a window without folders, Workspace Chats reads the projectless thread IDs in local Codex state and filters current-account history against those IDs and your home directory. It checks only the home project in Claude Code.

Workspace Chats reads local history and activity for enabled providers and stores organization preferences in VS Code. For Windows network folders, it checks the local Codex index for matching chat IDs that the folder query missed. Codex must confirm those chats belong to the current account, and Workspace Chats checks the folder again. It uses your existing sign-ins to check account usage. It sends no chat prompts and collects no telemetry. Screenshots use sample data.

Compatibility checks cover Windows x64, macOS on Apple silicon and Linux x64. Remote, WSL and untrusted workspaces are unsupported.

## Contributing

[Report a problem](https://github.com/madorsky-net/workspace-chats/issues) with your VS Code version, provider and steps to reproduce it. Use sample data in screenshots. See the [contributor guide](https://github.com/madorsky-net/workspace-chats/blob/main/CONTRIBUTING.md) for local builds, migration and pull requests.

## Running the tests

Building the VSIX requires Node.js and Python. From the repository root on Windows, run `node --test tests/unit.cjs tests/writer.cjs` for fast checks. Run `.\tests\run-workspace.ps1` in PowerShell to test the packaged extension in a disposable VS Code profile. The packaged test starts the local service, checks access controls and both providers’ sample histories, and asks the service to open a closed workspace. A separate VS Code host verifies the requested Codex tab. CI uses Chrome for the latest editor on each OS. To include the browser click locally, run `npm ci --prefix tests/browser --ignore-scripts` and set `WORKSPACE_CHATS_BROWSER_TEST=1` before running the packaged test.

## License

Workspace Chats is independent software under the [MIT License](LICENSE.txt). The provider extensions have their own terms.

[Release notes](CHANGELOG.md) · [Source code](https://github.com/madorsky-net/workspace-chats)
