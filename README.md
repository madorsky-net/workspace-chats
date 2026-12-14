# Workspace Chats for Codex and Claude

Organize Codex and Claude Code conversations by project in one VS Code sidebar. Use Codex, Claude Code or both. Group chats, track usage, see which conversations need a reply and reopen them in their native editors. Workspace Chats is an independent extension by madorsky.net. The screenshots use invented conversations and accounts.

![Workspace Chats with usage at the top, the search field and an expanded Archived group](docs/screenshots/v0.20.14/top-usage.png)

**Figure: The sidebar shows two chats in In progress, two ungrouped chats and one archived conversation.**

## Get started

[Source code](https://github.com/madorsky-net/workspace-chats) · [Report an issue](https://github.com/madorsky-net/workspace-chats/issues)

1. Use desktop VS Code 1.140.0 or later. Install and sign in to [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt) or both. Workspace Chats installs neither provider automatically.
2. In **Extensions**, search for **Workspace Chats for Codex and Claude** and select **Install** on the listing by **madorsky.net**. You can also find it with `@id:madorsky-net.workspace-chats`. Preview users can choose **Switch to Pre-Release Version** on the same listing.
3. Open a trusted local folder and select **Workspace Chats** (the hub with three chat bubbles) in the Activity Bar. Choose your providers and select **Save choices**. Click **+** to start a new chat in its own editor tab, or select a saved chat to open it. Selecting the same chat again focuses its existing tab.

The list uses each thread’s recorded starting folder. Multi-root workspaces include each open root. A nested project opened separately, a neighboring project and a separate Git worktree each have their own history. Claude-only workspaces run independently of Codex. Release checks install the same VSIX on Windows x64 at the minimum version and on every stable patch in editor release lines updated in the past two calendar months. Each runs the packaged integration and publisher-migration tests with the official Codex extension. macOS and Linux are unverified. Remote, WSL and untrusted workspaces are unsupported.

On first use, select **Codex**, **Claude Code** or both. If only Claude Code is installed, it is preselected. Topic emojis and Codex section sync are optional. Change providers later under **… → Settings** using **Enable Codex** and **Enable Claude**. Select the **Workspace** tab to override your choices for one project. Turning a provider off hides its chats and keeps your saved groups.

![First use with Claude Code selected](docs/screenshots/v0.20.19/providers.png)

**Figure: Claude Code is suggested when it is the only installed provider.**

![Claude Code without Codex in the sidebar](docs/screenshots/v0.20.19/claude-only.png)

**Figure: Claude-only mode shows one usage section and a single new chat button.**

Jump to [organizing chats](#open-and-organize-chats), [search and filters](#search-and-filter), [status markers](#read-chat-status), [usage](#account-usage), [model settings](#configure-models), or [data access](#runtime-and-data-access).

See the [changelog](CHANGELOG.md) for version history and release notes.

## Open and organize chats

When you restart VS Code or reload the window, Workspace Chats waits for the official extension to activate and workspace history to load before opening your last viewed chat. It reuses the existing tab when available. If the active tab changes during startup, Workspace Chats leaves that selection in place. To use VS Code’s usual startup tab selection, turn off **Restore Last Chat On Startup** in Settings.

Switching editor tabs highlights the corresponding chat and expands its group. Opening a chat marks its visible result as read. Background tabs keep their unread indicators. A chat you mark unread stays marked until you revisit it.

![Review sample toolbar selected in the sidebar after restarting VS Code](docs/screenshots/v0.20.9/restored-chat.png)

**Figure: The sidebar highlights the last chat viewed in this workspace after VS Code reopens its editor.**

### Reopen a chat editor

If a tab shows **Codex could not start**, right-click that conversation in **Workspace Chats** and choose **Reopen Chat Editor**. This recreates the editor for the same saved conversation. You can keep the standalone Codex app open. If it still holds the chat lock when the editor loads, you can read the conversation in VS Code and see the **This is open in another app** banner. To continue writing in VS Code, close the chat in the other app and select **Retry**.

To recover several tabs automatically, set **Workspace Chats → Reopen Restored Chats On Startup** to `onTimeout` in VS Code Settings. For the first two minutes after the extension host starts, Workspace Chats checks this window’s local Codex log for a panel renderer timeout. One timeout triggers a single recovery pass after workspace history loads. Choose `always` to run the same pass on every startup, including when the native log is unavailable. Background chats reopen in their original editor groups. This runs once and includes healthy editors because the native timeout does not identify the failed chat. It skips new drafts, pinned editor tabs, dirty editors, and chats with a running turn or pending input. Copy unsent attachments before reloading. Leave the setting off to recover individual editors as needed.

![VS Code Settings showing startup editor recovery set to onTimeout](docs/screenshots/v0.20.9/recovery-settings.png)

**Figure: Select onTimeout to recreate restored chat editors after a startup timeout.**

VS Code can also restore Codex editors itself. If the sidebar has loaded but an editor still shows this error, open **Output → Codex** and look for `renderer_ready_timeout`. That entry means the native editor missed its startup deadline. A successful connection to the Codex server can appear in the same log.

![The Codex editor reports that it could not start its user interface](docs/screenshots/v0.16.0/codex-startup-error.png)

**Figure: Use Reopen Chat Editor when a chat tab displays this startup error.**

### Organize and rename chats

New workspaces default to **Last updated**, newest first within each group. Pinned chats come first. Open **… → Sort chats** to see or change the order for this workspace.

Check **Show archived chats** to include the **Archived** group. To return a conversation to the active list, right-click it in that group and choose **Restore Chat**. Archive and restore update Codex’s own archive. Groups, pins, sorting and archive visibility are saved per workspace.

![More actions with Last updated selected and Show archived chats checked](docs/screenshots/v0.20.9/archive-checkbox.png)

**Figure: The More actions menu shows the current sort order and whether archived chats are visible.**

Select **Create group** (the folder-plus button), enter a name, then drag one or more chats onto the group or **Ungrouped**. Release to move them or press **Escape** to cancel. Removing a group leaves its chats in the workspace.

Hover over a custom group or focus its row. Click the pencil to rename the group in place. Click **+** on the group to open a new native Codex editor assigned to that group. In a multi-root workspace, choose the folder for the chat. The group assignment is saved immediately and the row appears when Codex lists the conversation after its first message. The toolbar **+** starts an ungrouped chat.

With section sync enabled, workspace groups appear as native sections in the local Codex app. A sidebar group named **Design reviews** in the **Studio** workspace appears in Codex as **Chats | Studio | Design reviews**. Open **… → Codex sections** to change the workspace name, preview it, or pause sync. An empty name uses the folder name, or the workspace name for multi-root windows.

Each group remembers its native section ID. With sync enabled, renaming a group, saving a new workspace name, or moving a chat starts a sync immediately. A name collision adds a numbered suffix such as **(2)**. Renaming a section directly in the standalone app preserves the link and the sidebar’s existing group label. A later rename of that group or its workspace label updates the native section name again.

Moves made in the standalone app appear on the sidebar’s next refresh, about every seven seconds while it is visible. Choose **… → Refresh chats and usage** to check immediately. A chat moved into another linked section appears in that group. A chat moved to an unrelated section appears under **Ungrouped** here. During the first sync, chats already organized in the app keep their native placement.

Removing a group releases its workspace assignments and leaves the native section available for any chats added from elsewhere. A grouped **+** uses the chosen folder’s configured Codex model and reasoning effort, including inherited user defaults.

![Codex sections with the Sync workspace groups option and a section name preview](docs/screenshots/v0.20.9/section-checkbox.png)

**Figure: Sync workspace groups uses the same checkbox as the chat filters. The preview shows the linked section name.**

![A custom group row showing the plus and pencil beside its name](docs/screenshots/v0.20.9/group-actions.png)

**Figure: The plus starts a chat in In progress and the pencil edits the group name.**

Start a chat with either **+** and send its first message. The sidebar uses the opening message to give an unnamed chat a short title, even while the first reply is running. It skips web links and conversational lead-ins, looks for the requested action, and can pair it with a subject introduced earlier. If the message contains only a link, the title is **Review shared link**. Naming runs locally and uses no model allowance.

Workspace Chats saves the result as the Codex thread name. **Auto Title Emoji** adds the folder’s topic emoji. You can edit the saved name with the pencil. A native editor tab may still say **Codex** until its caption refreshes after the first turn.

![Monitor SilverLeaf sensor selected in the Device lab group](docs/screenshots/v0.20.9/chat-titles.png)

**Figure: A message beginning with a product link appears in Device lab as “Monitor SilverLeaf sensor.”**

![A synthetic networking conversation with its recovered title and topic emoji](docs/screenshots/v0.20.9/group-titles.png)

**Figure: With Auto Title Emoji enabled, the grouped chat is saved as “🌐 Trace the lab network.”**

![A chat being dragged over a group outlined with a dashed border](docs/screenshots/v0.20.9/drag-feedback.png)

**Figure: The dashed outline marks the destination group before you drop the selected chat.**

Hover over a chat to rename or archive it, including in search results. With the row focused, use **Tab** to reach the buttons and **Enter** to activate one. Right-click a row or press **Shift+F10** while it has focus for additional actions such as marking a chat unread, copying its ID, pinning it or moving it to another group.

**Pin Chat** keeps the chat above unpinned chats in its current group. Workspace Chats saves pins in this VS Code workspace. The standalone Codex app manages its own pins.

![Right-click menu showing icons for archive, rename, move, pin, read status, copy and reopen](docs/screenshots/v0.20.9/chat-actions.png)

**Figure: Chat actions use the same outline icons as the three-dot toolbar menu. Pin Chat changes to Unpin Chat after selection.**

![Pencil and archive box beside a chat title with the rounded Archive session tooltip visible](docs/screenshots/v0.20.14/hover-actions.png)

**Figure: Hovering over or focusing the archive button shows its rounded tooltip beside the chat.**

Click the pencil or right-click the row and choose **Rename Chat** to edit the title in place. Click **✓** or press **Enter** in the field to save the title to the Codex conversation. Click **×** (**Cancel rename**) or press **Escape** to discard the draft. The field keeps your draft while the list refreshes. Group names use the same controls.

![A chat title field with the Save checkmark and the Cancel rename cross](docs/screenshots/v0.20.9/inline-rename.png)

**Figure: The checkmark saves the edited title. The cross discards the draft.**

### New chats, startup and tab titles

The Codex **+** opens a native editor for a specific Codex thread. Once Codex lists the conversation, its **Ungrouped** row follows the active editor. Selecting that row focuses the same tab. A status or tab filter keeps the newly active conversation visible until you change editors or edit the filters. Text search still applies.

![The selected chat and a working chat with the open-tab filter active](docs/screenshots/v0.20.9/toolbar-chat.png)

**Figure: The sidebar keeps the active conversation selected when its open state changes.**

In Codex-only mode, **Loading Codex…** appears while the official extension activates and the local Codex service loads this workspace’s history. The toolbar appears when that succeeds, including for an empty workspace. If history fails to load, select **Retry**.

![Sidebar waiting for the local history service](docs/screenshots/v0.20.9/startup.png)

**Figure: The startup view holds the chat controls until Codex responds.**

The official Codex extension reads the tab title when it opens the editor. If the active tab still has its initial caption after the turn finishes, Workspace Chats offers **Refresh tab title**. Copy any unsent draft before selecting it. The action reopens the same conversation in its editor group. Dismiss the prompt to keep typing. You can also right-click the chat later and choose **Reopen Chat Editor**.

If you miss the notification, select that tab. **Refresh tab title** appears beside the chat name while its editor caption is stale. Hover or focus the button for the draft reminder. This works for both the toolbar **+** and the **+** beside a group.

![Refresh tab title beside the completed chat in a narrow sidebar](docs/screenshots/v0.20.9/row-refresh-title.png)

**Figure: Refresh tab title appears on the conversation whose editor tab still has its old name.**

To refresh new tabs automatically, open **… → Settings → Auto Refresh Tab Title**. Choose **Workspace** to enable it for one project. Once the chat has a saved name and Codex completes the first reply, Workspace Chats can reopen the focused chat once in the same editor group. It checks when it receives a title or completion event and during the sidebar’s seven-second refresh.

Workspace Chats cannot inspect unsent text or images in the native composer. Reopening can discard an attached image. Leave the setting off to keep control of the timing.

![Auto Refresh Tab Title enabled in VS Code Settings](docs/screenshots/v0.20.9/auto-refresh.png)

**Figure: Auto Refresh Tab Title enables a one-time reopen after the first reply and explains the risk to unsent images.**

Codex chooses the resulting caption. If its saved history still reports an earlier name, the reopened tab can show that name while the sidebar already shows the newer title and emoji.

## Search and filter

Type in **Search chats** in the sidebar toolbar to find chats across groups, including collapsed ones. To focus the field from the Command Palette, run **Workspace Chats: Find Chat in This Workspace**. Select a result or press **Enter** to open the first match. When the field contains text, click **×** or press **Escape** to clear it and return to the grouped list with your filters applied. In a narrow sidebar, **Create group** moves into **…**.

![Toolbar search for “view” showing two matching titles and a clear button](docs/screenshots/v0.20.14/sidebar-search.png)

**Figure: Typing in the toolbar narrows the list and highlights the matching text in each title.**

Select the funnel to filter by status and by open or closed tabs. **Active** includes chats that are working or need input, including chats whose tab is closed here. A completed chat can still have an open tab. Selecting multiple statuses includes any of them. A tab filter narrows that set further. Counts update with your search and filters. **Clear filters** keeps the search text.

![Filter panel with Active checked, one working chat and one chat waiting for input](docs/screenshots/v0.20.9/active-filter.png)

**Figure: Active shows two chats here. One is working and one needs input. The tab counts show one open and one closed.**

## Read chat status

On Windows, a small gray padlock after a chat’s title means another process holds its write lock. Hover over the padlock for the executable name and process ID when available. An unopened chat can appear without a padlock. Choosing **Archive** checks its lock even if you have never opened it in this window. If another process holds it, the sidebar marks the chat and explains that you can archive it in the other app or close it there and try again here.

Archiving an idle chat closes its editor tabs in this VS Code window, then moves the chat to **Archived**. Other tabs stay open. A padlock hides **Archive Chat** from the row and its right-click menu. After the other app releases the chat, refresh to make Archive available again.

If this window’s Codex process still holds a chat after its tab closes, an archive request can fail in both Workspace Chats and the standalone app. Choose **Archive when released** to retry automatically once the lock clears. The request survives a VS Code restart. The chat stays in its group until Codex accepts the archive. Reopen the chat or choose **Cancel Pending Archive** to cancel. New activity also cancels the request.

![Notification for a synthetic chat still held by the local Codex editor](docs/screenshots/v0.20.9/archive-in-editor.png)

**Figure: Archive when released queues this closed chat. Open in Codex editor returns to the conversation.**

When Workspace Chats closes the editor for you, it gives Codex up to 20 seconds to release the chat and finishes the archive as soon as it can. Choose **Cancel** or reopen the conversation to stop waiting.

![Cancellable archive wait for a disposable chat](docs/screenshots/v0.20.9/archive-progress.png)

**Figure: The notification names the chat, shows the 20-second wait limit and offers Cancel.**

After a timeout the chat remains in history. You can retry **Archive** after its writer releases it.

![The expanded Archived group with an archive box and a sample conversation](docs/screenshots/v0.20.9/archive-open.png)

**Figure: The archive box distinguishes Archived from workspace groups. Expand it to see archived chats.**

![A locked synthetic chat showing the rename action beside its padlock](docs/screenshots/v0.20.9/locked-chat.png)

**Figure: A locked chat keeps its rename pencil while another process holds the write lock.**

Hover over a chat for turn details, or choose **… → Chat status key**.

![Chat Status Key displaying each dot, ring and empty marker](docs/screenshots/v0.20.9/status-key.png)

**Figure: The status key illustrates which markers mean working, waiting for input, unread, open or closed.**

| Marker | Meaning |
| --- | --- |
| Small gray dot | An editor tab is open in this window and the chat needs no attention. |
| Empty space | The chat is closed here, with no unread result or pending activity. |
| Three orange dots | Codex is working on a turn. |
| Blue dot with a halo | Codex needs an answer or permission. |
| Solid orange dot | A reply is unread or you marked the chat unread. |
| Dotted orange ring | Codex is working outside an identified session tab in this window. |
| Hollow blue ring | The chat needs input outside an identified session tab in this window. |

The leading marker shows chat status. A request for input takes priority over work in progress, then unread results, then open or closed state. A small outline pin marks a pinned chat. The compact number is the chat’s cumulative token count, followed by the time since its last activity. A dash means the local index has no total. Hover over a row for its compact token count and tab state, including when an unread marker is showing. Viewing a tab alone can leave its age unchanged.

Settings use the `workspaceChats.*` prefix. Existing `codexChats.*` preferences migrate at startup. If both keys are configured at the same scope, the new key takes precedence.

![Workspace Chats settings with user and workspace preferences](docs/screenshots/v0.20.19/settings.png)

**Figure: Workspace Chats settings control both providers and the sidebar layout.**

Choose **… → Settings** and search for **Chat Row Wrap Width** (`workspaceChats.chatRowWrapWidth`). The default is **350 CSS pixels**. At or below that width, the token count and age move underneath the title. Lower the value to keep compact rows in a narrower sidebar, raise it to wrap earlier, or set it to **0** to keep one line at every width. Changes take effect immediately.

![Chat titles with token usage and age beneath them at the default cutoff](docs/screenshots/v0.20.15/wrap-default-350.png)

**Figure: At the default cutoff of 350 pixels, the details sit beneath each title.**

![Short and long titles in a 351-pixel sidebar with right-aligned usage and age](docs/screenshots/v0.20.15/wrap-default-351.png)

**Figure: One pixel wider, at 351 pixels, titles and details share a line.**

![Single-line chat rows at 340 pixels with the cutoff set to 300](docs/screenshots/v0.20.15/wrap-300-at-340.png)

**Figure: A 300-pixel cutoff keeps these chats on one line in a 340-pixel sidebar.**

![Two-line chat rows at the same 340-pixel width with the cutoff set to 420](docs/screenshots/v0.20.15/wrap-420-at-340.png)

**Figure: Raising the cutoff to 420 pixels wraps the same chats without resizing the sidebar.**

Each window runs its own Codex backend. A permission prompt in another backend can appear as **Running** here. Open the chat to respond. A new draft needs a session ID before its tab can be matched.

## Account usage

![Expanded usage above the toolbar with two limits and a View details link](docs/screenshots/v0.20.14/top-usage.png)

**Figure: A small gap separates View details from the toolbar when usage is at the top.**

Hover over a Claude or Codex reset countdown or focus it with the keyboard to see the local reset time, for example **Sun, 13 Dec, 7:30 PM**.

The collapsible **Codex usage** section appears above the toolbar by default. It shows the percentage used and time until reset for each limit Codex reports, including five-hour and weekly limits. Choose **Bottom** in **Workspace Chats › Usage Position** to move it below the chat list. Chats refresh about every seven seconds while the list is visible. Usage refreshes about every 90 seconds and responds to limit updates. Choose **… → Refresh chats and usage** for an immediate check.

If the usage check fails, the usage section shows **Usage unavailable** and clears the account email. Refresh after signing back in to see current account details.

![The usage section showing Usage unavailable and the generic Codex label](docs/screenshots/v0.20.9/usage-unavailable.png)

**Figure: The usage section identifies the provider while account usage is unavailable.**

**View details** checks allowance and token activity about every 90 seconds while visible. The allowance shows the percentage used in the current window. The **Today since** line measures percentage points used since the first allowance check on this device that day, or since the window restarted. The timestamp identifies when measurement began.

**Daily tokens** opens on **Last 7 days**, including today. Choose **Last 30 days** for a bar chart across allowance resets. Use the labeled horizontal lines to estimate tokens per day. Hover over a day or expand **Daily totals** to see the same compact token count, rounded to at most one decimal place. A dot marks a reported zero. A dashed mark identifies a date without a report. **Current weekly cycle** shows only dates in the current window. Accounts with only a five-hour window can select that cycle. The bars show whole calendar days, so the reset day can include activity from both windows.

The Codex app server supplies the daily totals through `account/usage/read`. **Pending** means the account report has yet to include that recent date. **No report** marks an earlier missing date. A reported zero displays as **0**. **Refresh** requests the latest report. **Lifetime tokens** and **Highest reported daily total** cover the account’s recorded Codex history across workspaces. The report supplies no subscription start date.

**Use one reset…** selects the available credit with the earliest reported expiry. The confirmation gives its name, expiry date and local time. Credits without an expiry come last. The extension checks the account and selected credit again before redeeming. A full reset restores eligible allowances to 100% and restarts their schedules. Check **Open usage online** afterward for the next refresh time. [OpenAI’s reset guide](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex) · [Account usage overview](https://chatgpt.com/settings/usage?tab=overview)

![Usage details with daily token totals, pending reports, and a borderless close button](docs/screenshots/v0.20.9/daily-usage.png)

**Figure: Last 7 days shows the latest reported token totals and identifies dates still pending.**

![Daily tokens menu with Last 7 days, Last 30 days, and Current weekly cycle](docs/screenshots/v0.20.16/usage-range-picker.png)

**Figure: Choose the reporting period in Usage details.**

![Monthly usage chart with a rounded peak tooltip and compact daily totals](docs/screenshots/v0.20.16/monthly-usage.png)

**Figure: Hover over a bar to see its date and token count. The orange bars and dashed line mark the peak, including ties. Expand Daily totals to read the counts from oldest to newest, just like the 7-day list.**

![Reset confirmation naming the selected credit and its expiry](docs/screenshots/v0.20.9/reset-expiry.png)

**Figure: The confirmation identifies the banked reset and gives its expiry before you spend it.**

## Configure models

Choose **… → Model configuration** to set the default model and reasoning effort. Under **Models shown in chat**, check the models you want in the native Codex editor picker. Keep at least one checked. The default model selector uses this same shortlist.

![Model configuration after discovering one new model while retaining two checked models](docs/screenshots/v0.20.18/model-configuration.png)

**Figure: Refresh finds one additional model and keeps the two checked models and the current default.**

Click **Refresh available models** to check the installed Codex catalog and its local model cache. A model newly discovered for a saved shortlist starts unchecked. Refresh preserves your selections and default. If a model is missing, update the official Codex extension and check again.

Click **Save**, then run **Developer: Reload Window**. The shortlist is a snapshot of the runtime catalog shared by local clients using the same Codex configuration. To restore the standard updating catalog, check every model, save and reload. Existing custom catalogs or providers control their own lists. Profiles and managed settings can take precedence.

## Open a Claude Code editor

In VS Code Settings, turn on **Enable Claude** and turn off **Enable Codex** for a Claude-only workspace. Use the **Workspace** settings tab to enable it for one workspace. In dual-provider mode, the monochrome Codex icon appears next to each Codex chat’s token count. The plus with the orange Claude icon opens a native Claude Code editor. Select a saved Claude chat to resume it in a Claude Code tab in the active editor group. Selecting the same chat again focuses its existing tab.

Drag chats into shared groups or **Ungrouped**. To open one by dragging, drop it on the **Open in active editor group** target that appears over the sidebar toolbar. The Claude plus on a group starts a new chat. When Claude saves the session and Workspace Chats can identify its tab, choose the group in the native picker.

Use the row menu to rename, pin, mark as read or unread, copy the session ID, reopen, or archive. **Show archived chats** lets you restore a chat to its group. Claude names, emoji, read markers and archiving apply to this workspace’s sidebar.

Workspace Chats reads Claude Code’s saved groups for the first workspace folder from the current VS Code profile. Native group changes appear on refresh. Drag an active Claude chat onto a group to open Claude Code’s group picker. For an inactive chat, confirm before opening or switching to its editor. Select the destination there, or choose **New group** and enter the same name if it only exists in Workspace Chats. The row moves when Claude confirms the change. Press Escape to cancel. To ungroup, rename or delete a group in both views, make the change in Claude Code first. Shared workspace groups keep their local names. If the profile format is unavailable, check membership in Claude Code. Claude Code keeps its original history and tab titles.

**Experimental direct Claude group moves** is off by default. In a trusted workspace, enable it in Settings to move chats without opening the editor or group picker. This writes group membership to Claude Code’s saved VS Code profile. Workspace Chats keeps the last group snapshot in workspace storage. Use **Undo** on the notification to reverse the last move before restarting.

**Restart VS Code before editing in Claude Code.** Its running session can still show the old groups and overwrite the move. A direct move checks for conflicting group changes before writing. Disable this setting to return to the native picker.

![Experimental Claude move notification with Undo](docs/screenshots/v0.20.19/claude-direct.png)

**Figure: Direct moves offer Undo and warn about pending changes in Claude Code.**

![Focus confirmation before moving an inactive Claude chat](docs/screenshots/v0.20.19/claude-focus.png)

**Figure: Cancel to leave the current editor and group unchanged.**

![Claude Code picker listing the current group and the destination](docs/screenshots/v0.20.19/claude-picker.png)

**Figure: Select Project to move the chat from Native planning, or press Escape to cancel.**

![Claude session working in an imported group](docs/screenshots/v0.20.19/claude-groups.png)

**Figure: The sample chat moved from Project to Native planning in Claude Code. Three dots indicate work in progress.**

Working and waiting markers use Claude Code’s local session status when available. The extension checks the process ID and workspace and reads the last saved response for completion. Workspace Chats reads Claude Code’s saved tab titles and session IDs from VS Code workspace storage to recognize shortened captions. Ambiguous titles or missing status data can leave indicators unavailable.

The sidebar reads local Claude session files for open project folders and totals recorded input, output, cache creation and cache reads. In a trusted local workspace, the sidebar checks the official Claude Code CLI’s `/usage` screen in a temporary terminal when visible, then about every 15 minutes. Codex, Claude and credit meters share the same width, with the amount spent aligned under the percentages. Both providers show the percentage used for time windows. Claude spending meters show the amount spent against the allowance. Only the bar changes color near a limit. Fable and spend limits appear only when the CLI reports recognized figures. The reader depends on the English CLI display and VS Code’s bundled terminal library. If limits are unavailable, use **View details → Open usage online**. **View details** also shows workspace tokens and a **Refresh** button. The extension keeps the reported limits in memory. If Claude Code is missing, the button opens its official extension listing.

![Saved Claude session open in a native editor beside the chat list](docs/screenshots/v0.20.19/claude-resume.png)

**Figure: A pinned Claude conversation opens alongside an existing tab in the same editor group.**

![Claude working marker and both new chat buttons in a shared group](docs/screenshots/v0.20.19/claude-working.png)

**Figure: The working marker appears on the left. Each provider has a new chat button on the group.**

![Workspace Chats toolbar with separate Codex and Claude create actions](docs/screenshots/v0.20.19/provider-toolbar.png)

**Figure: Claude usage shows percentages used and spending limits above the combined chat list. The example uses synthetic plan limits.**

![Provider icons and countdowns in a narrow sidebar](docs/screenshots/v0.20.19/provider-toolbar-narrow.png)

**Figure: At 320 pixels, smaller provider icons sit beside the token count on the second line.**

![Reset countdown with a day-first tooltip](docs/screenshots/v0.20.19/reset-tooltip.png)

**Figure: Hover over a countdown to see the local reset time in Claude or Codex.**

![Claude usage details showing usage credits and separate workspace activity](docs/screenshots/v0.20.19/claude-details.png)

**Figure: View details separates account limits from tokens recorded in this workspace.**

## Customize title emojis

Enable **Auto Title Emoji** to prefix saved Codex titles. Visiting a saved chat or opening it from the sidebar can add one topic emoji to its saved Codex name. The visible sidebar also watches for new chats and turns in the workspace. The existing title and personal prefixes are preserved. Other clients reading that local thread can retrieve the saved name. The Codex desktop app controls how its search results display titles.

Open **… → Settings** to see this extension’s VS Code settings. Turn off **Auto Title Emoji** to stop adding prefixes. Existing saved titles keep their emojis. Choose **User** for a default, **Workspace** for a project, or a folder in a multi-root workspace. **Title Emoji Rules** accepts a different list at each scope.

![Sidebar menu with the Settings shortcut](docs/screenshots/v0.20.9/extension-settings.png)

**Figure: Settings opens VS Code filtered to Workspace Chats.**

```text
🧪 Tests, QA and coverage
📚 Documentation and guides
🛠️ Otherwise
```

Rules match words in the title and short opening preview locally. Earlier lines win ties. **Otherwise** is an optional fallback. Without it, unmatched titles keep their names. Rename a chat with an approved emoji to override the automatic choice. If you remove a prefix from the rules, a subsequent visit or new activity can replace it. **Reset Setting** restores the inherited rules.

![Workspace Settings open to three custom emoji rules](docs/screenshots/v0.20.9/workspace-emoji.png)

**Figure: Workspace rules give one project its own topic emojis while other projects inherit the user defaults.**

## Runtime and data access

With Codex enabled, Workspace Chats uses the Codex executable bundled with OpenAI’s extension. To identify an external writer on Windows, a bundled PowerShell helper queries Windows Restart Manager for the open chat’s lock file and checks the holder’s process ancestry. This lookup is read-only. The sidebar keeps the resulting name and PID in memory.

With Claude enabled, Workspace Chats reads local Claude Code transcripts for workspace folders and checks local process records for live status. Claude usage checks are described under [Open a Claude Code editor](#open-a-claude-code-editor). Claude-only mode skips Codex history, startup recovery, account queries and section synchronization.

Workspace Chats uses VS Code’s webview and editor APIs and Node built-ins. It has no npm runtime dependencies, telemetry or hosted assets. The sidebar sends no prompts and runs no workspace scripts. The bundled Codex process uses your existing local sign-in and can contact OpenAI for account data.

With Codex enabled, the extension requests thread lists and turn metadata, account information, usage and model settings. It also sends requested changes such as archive, restore and confirmed reset redemption. Read state and title changes can be automatic as described above. Read-only queries against the local Codex indexes retrieve activity and token counts for listed threads. Workspace storage holds organizer preferences and IDs. A model shortlist is written under `$CODEX_HOME/codex-chats-catalogs/`. The history index and editor routes can change between runtime versions. See the [OpenAI Codex app-server protocol](https://developers.openai.com/codex/app-server/) and [VS Code webview guide](https://code.visualstudio.com/api/extension-guides/webview).

## Local builds and existing installations

To install a development build from the repository root, use Python 3 and the VS Code CLI. You can also choose **Extensions: Install from VSIX…** in the Command Palette.

```sh
python tools/package.py workspace-chats.vsix
code --install-extension workspace-chats.vsix
```

If you used `local-workspace-tools.workspace-chats`, the new publisher ID gives the organizer its own workspace storage. Native Codex conversations stay in Codex. To retain your organizer, close VS Code and run the commands below from the source checkout before opening the new build. The first command previews affected workspaces. The second copies missing organizer and last-viewed-chat entries and preserves existing destination values. For a portable or custom user-data directory, supply its own `User/workspaceStorage` path. Disable the old extension when switching so only one sidebar registers the commands.

```powershell
python tools/migrate_local_install.py "$env:APPDATA/Code/User/workspaceStorage"
python tools/migrate_local_install.py "$env:APPDATA/Code/User/workspaceStorage" --apply
```

## Contributing

Use the extension’s Marketplace **Q & A** tab for support. Report bugs with your VS Code and provider extension versions, steps to reproduce, and what you expected to see. Use invented titles, accounts and workspace names in examples and screenshots.

Branch from `main`. When fixing a bug, add a check that reproduces it through the same action a user takes. Describe the change and the checks you ran in the pull request. For a visible change, include a screenshot of the packaged extension with a disposable workspace. Give the image descriptive alt text and a bold **Figure:** caption. The repository’s AGENTS.md describes the screenshot workflow.

To try an open PR before merging, ask Codex to `Use $preview-workspace-chats-pr for PR #<number>`. The [Windows preview skill](https://github.com/madorsky-net/workspace-chats/tree/main/.agents/skills/preview-workspace-chats-pr) opens the packaged build in an isolated VS Code window with sample chats. New previews show Explorer on the left and Workspace Chats on the right, with the center editor available for chats.

![Disposable PR preview with Explorer on the left and sample chats on the right](docs/screenshots/v0.20.16/preview-layout.png)

**Figure: The preview opens Workspace Chats in the Secondary Side Bar so you can keep the project and chat list visible while testing.**

### Running the tests

**Fast checks.** From the repository root, use Node.js with `node:sqlite` support. These checks cover sidebar logic using synthetic data and a stubbed VS Code API. On Windows they also take a real file lock and verify that a second process can identify its owner.

```sh
node --test tests/unit.cjs tests/writer.cjs
```

**Packaged integration tests on Windows.** Install VS Code and the official OpenAI Codex extension (`openai.chatgpt`). Make sure PowerShell can find `code.cmd`, Node.js and Python 3. From the repository root run:

```powershell
.\tests\run-workspace.ps1
```

The runner performs the fast checks, builds the VSIX, verifies its contents and installs it in a fresh VS Code profile. It creates two project folders and a separate Codex home with invented conversations. It launches real VS Code with the packaged extension and the official Codex app server. The suite exercises editor tabs, model defaults, group assignments, archive and restore. For lock handling, a second Codex process holds a chat that has never been opened in the test window. The first-message naming test sends a synthetic prompt to a loopback model endpoint that holds the reply open. It checks the saved Codex title and the original editor before releasing the turn. Usage examples use fixture values.

**Publisher migration.** Run `./tests/run-workspace.ps1 -MigrationOnly` to exercise the old and new publisher IDs in a disposable profile. Pass `-PackagePath <candidate.vsix>` to verify a release artifact. The test reopens the migrated group and renames its original native section. Contributors can also use the `test-workspace-chats-migration` skill.

**Checking the result.** A successful run exits with code zero and prints `"passed": true`. The path printed as **Disposable workspace and test receipt** contains `host-result.json`, including the VS Code and Codex versions, completed checks and any failure. The tested VSIX is one directory above it. Runs default to the system temporary directory. Use `-OutputDirectory` to retain artifacts elsewhere or `-Node` and `-Python` to select executables.

Add logic checks to `tests/unit.cjs`, Windows lock checks to `tests/writer.cjs`, and packaged workflows to `tests/host.cjs`. The host suite drives extension commands and sidebar actions. For visual changes, also try the rendered controls in the disposable workspace and capture the result. Keep local profiles and test receipts out of the pull request.

## License

Workspace Chats is distributed under the [MIT License](LICENSE.txt). The official OpenAI Codex and Anthropic Claude Code extensions are installed separately and have their own terms.
