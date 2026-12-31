# Workspace Chats changelog

Marketplace releases are listed newest first. Dates use Sydney time. The development history below records the local versions and pull requests that went into the first preview.

## Unreleased

- Orchestrator groups projectless chats under **No folder**, recognises Claude scratchpads and previews path patterns for hiding temporary workspaces. Local build 0.26.0, issues #202 and #203, PR #214.

- Dismiss the Codex reset countdown across local VS Code windows with **×**. A dismissed warning returns once below one hour. Local build 0.26.0, issue #206, PR #207.

- Right-click one local file in Explorer and choose **Codex: Add to Chat** to attach it by path. Workspace Chats returns if Codex opens its sidebar over it. Local build 0.25.0, issue #196, PRs #197 and #201.
- First-time setup can save choices when VS Code has not registered Claude group sync and you leave it off. Issue #200, PR #201.
- The README explains when Codex uses a saved reset and how to turn automatic resets off. PRs #199 and #201.
- Hosted Mac tests run separately so a successful retry can leave the release green. Issue #194, PRs #195 and #201.

## 0.24.278 — Stable — 2026-12-31

- Codex and Claude icons now line up at the far right of each chat. The optional Workspace Chat Orchestrator lets you find waiting requests across local workspaces. It is off by default. This release includes previews 0.24.267 and 0.24.274.

## 0.24.274 — Preview — 2026-12-29

- Retry unavailable hosted Macs three times. PRs and previews can proceed with a warning after four missed allocations. Stable releases still require a Mac pass. Issue #192, PR #193.

- With both providers enabled, Codex and Claude icons line up at the right edge after the age. In narrow sidebars each icon is centered between the two lines. Local build 0.24.0, issue #190, PR #191.

## 0.24.267 — Preview — 2026-12-28

- Open Workspace Chat Orchestrator from **… → Open Orchestrator** on Windows, macOS and Linux. Enable it in first-time setup or turn on **Enable Local Bridge** in User settings. It starts off and requires no separate Python or Node.js installation. Local build 0.24.0, issue #184, PR #157.
- See Codex and Claude chats, usage and waiting requests across workspaces. Group chats by status, workspace or group, hide workspaces and use **Next waiting** to cycle through requests. The VS Code status bar shows the waiting count. Issue #156, PR #157.
- Select a chat to open its original workspace, reveal Workspace Chats in its current sidebar or panel and confirm the selected editor. The bridge connects only to trusted local windows. Issue #156, PR #157.

## 0.23.261 — Stable — 2026-12-28

- Includes the changes in previews 0.22.232, 0.23.255 and 0.23.260. Finished Codex chats now clear **Needs input**. Claude group sync defaults to off unless you saved a preference.

## 0.23.260 — Preview — 2026-12-28

- Stable releases test the latest supported VS Code on macOS and every supported version on Windows and Linux. This limits delays from scarce hosted macOS runners. Issue #187, PR #188.

## 0.23.255 — Preview — 2026-12-28

- Show **Needs input** for live Codex requests only. Finished replies follow the usual unread and read rules even if they contain a question. Local build 0.23.0, issue #185, PR #186.

- Move Codex chats immediately on archive or restore and show a warning if the move fails. Right-click a pinned Codex or Claude chat in **Archived** to unpin it there. Local build 0.23.0, issue #170, PR #172.

- With **Claude: Sync Groups** on, archiving a Claude chat moves it to a Claude Code group named **Archived (Claude)**, and restoring it moves it back. Archive that group in Claude Code to finish. For Claude chats archived earlier, run **… → Sync Claude groups now** once. Local build 0.23.0, issue #138, PR #161.
- Claude group sync now defaults to off like Codex section sync. Saved settings still apply. If you used the previous default, enable **Claude: Sync Groups** to continue syncing automatically or choose **… → Sync Claude groups now** for a one-time update. Local build 0.23.0, issue #180, PR #181.
- Show the Claude weekly reset countdown again when the reset falls in the next calendar year. Claude Code then adds the year to the date. Local build 0.22.13, issue #178, PR #179.
- New builds support a rolling two months of stable VS Code releases. Check Windows, macOS and Linux before publishing, and skip draft PR builds. Issue #176, PR #177.
- PRs and previews test the latest VS Code release on macOS and Linux. Windows coverage stays the same. Stable releases still test every supported version on all three platforms. Issue #182, PR #183.

## 0.22.232 — Preview — 2026-12-28

- Give native Codex tabs priority on Windows startup. Remove automatic reopening of restored tabs so background timeouts no longer scramble their titles or order. Use **Reopen Chat Editor** for individual tabs. Local build 0.22.12, issues #171 and #175, PR #174.
- Find settings by provider. Settings now has **General**, **Codex** and **Claude** sections, and provider settings start with that name, such as `workspaceChats.codex.enabled`. Your choices move to the new names on upgrade. **Auto Use Codex Reset** is now **Codex: Auto Use Reset**. Local build 0.22.11, issue #164, PR #173.
- Choose whether groups sync with Claude Code. Turn off **Claude: Sync Groups** in Settings or during setup to move Claude chats at once, without opening each one. Run **… → Sync Claude groups now** when you want Claude Code to match. On by default, as before. Local build 0.22.8, issue #163, PR #165.
- Hide Model configuration and Codex sections in the … menu when Codex is off. Local build 0.22.8, issue #163, PR #165.
- Keep newly created empty Codex sections when a window repeats the one-time upgrade check. Local build 0.22.7, issue #160, PR #162.
- Show Claude five-hour and weekly limits again when Claude Code adds a multiplier such as **2x** to their headings. Local build 0.22.6, issue #158, PR #159.
- Show **(auto)** beside the Codex reset countdown when automatic use is enabled. Local build 0.22.3, issue #154, PR #155.
- Opt into **Auto Use Codex Reset** in User settings to use one banked reset in its last 10 minutes. Windows in the same profile coordinate a single attempt and skip overlapping expiries. Off by default. Local build 0.22.2, issue #154, PR #155.
- See a countdown beside Codex usage in the last 24 hours before a banked reset expires. Select it to see the highlighted local deadline. Local build 0.22.1, issue #154, PR #155.
- Let Codex and Claude Code name chats. Single-folder Codex chats use the native new-chat editor. Optional topic emojis stay in the sidebar. Added an opt-in local test with signed-in providers. Local build 0.22.0, issues #151 and #153, PR #152.

## 0.21.184 — Stable — 2026-12-26

- Create Codex sections on the first chat and remove empty linked sections after the last chat moves out or a group is removed. On upgrade, check once for empty sections left by older versions across workspaces. Local build 0.21.6, issue #148, PR #149.
- Find the bundled Codex executable on Apple silicon and other ARM64 hosts so existing chats can load. Local build 0.21.5, issue #146, PR #150.

## 0.21.177 — Stable — 2026-12-18

- Show chats under Ungrouped before the first custom group is created. Find Codex chats saved under the resolved path of a mapped drive or folder alias, including extended Windows network paths. Local build 0.21.2, issue #144, PR #145.

## 0.21.173 — Stable — 2026-12-18

- Retry Claude archive reads and honor manual refresh during discovery. Run Workspace Chats: Check Claude Archive to compare profile and workspace counts. Local build 0.20.28, issue #132, PR #135.
- Rename or restore archived chats with their row buttons or the right-click menu. An archived Codex chat returns to the archive after its rename. Local build 0.20.29, issue #136, PR #135.
- Renaming a Claude chat now renames it in Claude Code too, including closed and archived chats. Later renames in Claude Code show here. Local build 0.20.30, issue #137, PR #139.
- Archived Codex chats now appear when Archived is shown automatically for Claude chats. Local build 0.20.31, issue #140, PR #141.
- Put Claude first with the First Provider setting. It changes the order of usage and the new chat buttons. Local build 0.21.0, issue #142, PR #143.

## 0.20.167 - Stable - 2026-12-17

- Added space between the new chat and group buttons to reduce accidental clicks. Local build 0.20.27, issue #133, PR #134.

## 0.20.164 - Stable - 2026-12-17

- Drag group headings to reorder them in a workspace. Right-click a group to archive its chats after confirmation. Local build 0.20.25, issues #127 and #128, PR #129.
- Recognize native Claude archives, forked conversations, workspace folder aliases and open tabs with a unique saved session binding. Issue #132, PR #129.

## 0.20.160 — Stable — 2026-12-17

- Show loading while enabled providers discover chats, distinguish read errors from empty history and keep available conversations visible. Local build 0.20.23, issue #130, PR #131.

## 0.20.156 — Stable — 2026-12-17

- Show the account and check time together for both providers. Issue #126, PR #123.
- Create groups inline at the top of the chat list. Visible windows check Claude limits about every 90 seconds and share fresh reports across the same profile. Issues #121, #124 and #125, PR #123.

- Browse home-directory and projectless chats in trusted local windows without an open folder. Show Ungrouped before the first custom group and reuse a successful Claude usage folder. Keep usage reset times on one line for Codex and Claude. Issues #121 and #122, PR #123.

- Remove empty linked groups from Workspace Chats and move populated groups' Claude chats to Ungrouped before removal. Claude Code keeps the empty group. Issue #119.

- Hover over a chat to compare model, effort and advisor usage. Models with multiple efforts show a subtotal. Choose one of eight currencies for compact chat costs and daily price and exchange-rate updates. Rubles and yen round to whole units. Open and Closed show tab status without attributing unread marks to a user. Local build 0.20.20, issue #110, PR #111.

- Settings carried over from 0.20.86 and earlier (`codexChats.*`) are copied to the new `workspaceChats.*` names once per scope, and the old entries stay in place. A synced machine or a rollback to an older version still finds your values, and resetting a new setting doesn't bring the old value back. Local builds now refuse a `--version` at or below the Marketplace version. Local build 0.20.129, issue #113, PR #118.

- Reloading or restarting VS Code reopens the Claude chat you viewed last, instead of falling back to the last Codex chat. Local build 0.20.115, issue #114, PR #117.

- Claude chats get their topic emoji in Claude Code too, so the tab header and Claude’s sessions list match the sidebar. When you open a chat from the sidebar, Workspace Chats renames it once through Claude’s own rename box. Chats still named after their first prompt, chats renamed in Workspace Chats and archived chats are left alone. Local build 0.20.116, issue #115, PR #116.

- Claude group moves appear in Claude Code immediately. Workspace Chats makes each move in Claude’s own group picker and shows **Moving to …** in the row and a progress notification until Claude confirms. Replaces the experimental direct setting, which needed a VS Code restart. Local build 0.20.113, issue #100, PR #112.

- Drag a Claude chat onto **Ungrouped** to take it out of its group. Claude Code has no ungroup command for other extensions, so the chat moves into a Claude group named **Ungrouped (Claude)**, which Workspace Chats lists under Ungrouped. The README now lists this under Known limitations. Local build 0.20.117, PR #112.

- Deleting a group that also exists in Claude Code explains how to delete it there instead of letting the next refresh restore it. Local build 0.20.114, issue #100, PR #112.

- Rename and Archive clear when the pointer leaves a chat after pinning or unpinning it. Issue #108, PR #109.

- Refresh Model configuration to discover models in the installed Codex catalog and its local cache while keeping your shortlist and default. Development build 0.20.18, issue #92, PR #94.

- Local VSIX builds link to versioned screenshots so the VS Code Details view can load them. Local build 0.20.112, issue #103, PR #99.

- Keep README screenshots available without exceeding the Marketplace upload limit. Issue #104, PR #105.

- VS Code settings now use Workspace Chats labels. Existing preferences migrate to the new keys at the same scope. Local build 0.20.111, issue #102, PR #99.

- Experiment with direct Claude group moves without focusing a tab. Off by default. Restart VS Code before editing groups in Claude Code to avoid losing changes. Local build 0.20.110, issue #100, PR #99.

- Match shortened Claude tabs by saved session ID and ask before opening or switching to another editor for a group move. Local build 0.20.109, issue #100, PR #99.

- Moving a Claude chat opens the native group picker directly. The sidebar waits for saved membership, so cancelling keeps the previous group. Local build 0.20.108, issue #100, PR #99.

- Import Claude Code groups, offer the native group picker after sidebar moves and show the working marker even while a Claude tab title changes. Local build 0.20.107, issue #100, PR #99.

- Workspace Chats for Codex and Claude supports either provider independently. Choose providers at setup or in settings. Install the official extensions you use separately. Local build 0.20.106, issue #101, PR #99.

- Claude chats share group moves, pins, title emoji, read markers, filters and the archive with Codex chats. Drag a chat onto the toolbar to open it. Local build 0.20.105, issue #100, PR #99.

- Selecting a saved Claude conversation opens a native Claude Code tab in the active editor group. The plus button still starts a new chat. Local build 0.20.104, issue #98, PR #99.

## 0.20.102 — Preview — 2026-12-13

- Aligned the credit amount with the percentages above it in the sidebar and Claude usage details. Local build 0.20.101, PR #96, issue #97.

- Reduced the Claude and Codex icons beside chat usage by 15% and centered them with the text. Local build 0.20.100, PR #96, issue #95.

- Aligned Codex, Claude and credit meter tracks across the sidebar, including when a reset time is missing. Local build 0.20.99, PR #96, issue #97.

- Claude and Codex show usage in the same direction. Spending meters show the amount used against the limit. Only the meter fill changes color near a limit. Restored the original chat icons and slightly enlarged the badges on the plus buttons. Local build 0.20.98, PR #96, issues #95 and #97.
- Hover over a reset countdown to see the local day, date and time. Local build 0.20.97, PR #96, issues #95 and #97.
- See Claude plan limits and reported credit allowances in the sidebar. Workspace tokens moved to View details. Local build 0.20.96, PR #96, issue #97.
- Enable Claude in VS Code Settings to open a native Claude editor from the Workspace Chats toolbar alongside Codex. The workspace opt-in adds local Claude history, token totals and square create buttons with a small provider icon above each plus. Issue #95, PR #96.

## 0.20.89 — Preview — 2026-12-12

- Windows writer identification allows extra time for cold helper startup. Release checks report missed owner lookups and retry Codex installation failures. Issue #91, PR #93.

## 0.20.86 — Stable — 2026-12-12

- New sidebar chats use keywords from the opening request to keep the subject visible in short titles. Development build 0.20.17, issue #88, PR #89.

## 0.20.81 — Stable — 2026-12-10

- New local PR previews open Workspace Chats in the right-hand Secondary Side Bar, with Explorer on the left. Issue #85, PR #86.

- Token counts use compact notation in chat tooltips, usage chart tooltips, and Daily totals. Chart tooltips and dropdowns share rounded corners. The 7-day and 30-day lists both run from the oldest date through today. Development build 0.20.16, issues #82 and #84, PR #83.

- Contributors can preview a pull request on Windows with its packaged extension and disposable sample chats using the repository skill. PR #81.

## 0.20.75 — Stable — 2026-12-09

- Choose when chat rows wrap in **Chat Row Wrap Width**. The default is 350 CSS pixels. Set it to 0 to keep token usage and age inline. Development build 0.20.15, PR #79.

## 0.20.67 — Stable — 2026-12-09

- Choose **Last 30 days** in Usage details to compare daily token counts across allowance resets. The chart highlights peak days and shows labeled gridlines. Expand **Daily totals** to scroll through exact counts, starting with today. PR #78.

- Chat token usage and age stay beside the title until the sidebar is 360 pixels wide. The Marketplace overview shows the more compact sidebar layout. Development build 0.20.14, PR #78.

## 0.20.59 — Stable — 2026-12-09

- Install Workspace Chats for Codex on desktop VS Code 1.140.0 and later. Windows x64 release checks cover the minimum and all stable patches in editor release lines updated in the last two calendar months. Development build 0.20.13, PR #76.

## 0.20.54 — Stable — 2026-12-09

- Install Workspace Chats for Codex on desktop VS Code 1.143.1 and later. Release checks now exercise the packaged extension and organizer migration on four Windows x64 editor versions. Development build 0.20.12, PR #74.

## 0.20.48 — Stable — 2026-12-09

- First stable release of **Workspace Chats for Codex**. Group and pin native Codex conversations by project, search chat history, follow activity and usage, and reopen the original conversations in the official editor.
- Install on desktop VS Code 1.149 or later with the official Codex extension. Marketplace preview users can choose **Switch to Release Version**. Users of the former local publisher can [transfer saved groups and pins](https://github.com/madorsky-net/workspace-chats#local-builds-and-existing-installations).

## 0.20.43 — Preview — 2026-12-09

- Find **Workspace Chats for Codex** by its new Marketplace name or the `codex` tag. Existing installations receive the update under the same extension ID. Development build 0.20.11, PR #70.

## 0.20.38 — Preview — 2026-12-09

- Open the public source repository, project guide or issue tracker from the extension listing. Queued archives now use Codex’s turn history when the local index is catching up. Development build 0.20.10, PR #68.

- Added more space above and below the sidebar search field on narrow and wide layouts. Development build 0.20.9, PR #67.

- **Archive when released** remembers a requested archive for a closed chat still held by this VS Code window. Reopening the chat, new activity or **Cancel Pending Archive** cancels the request. Development build 0.20.9, PR #67.

- Codex usage appears above the chat list by default. An explicit **Bottom** setting still places it below the list. Development build 0.20.8, PR #66.

- Archive tries immediately for an already-closed chat held by this VS Code window. If the native editor still owns it, a button opens that chat so you can archive it there. The sidebar also recognizes an unfinished turn from an earlier process when you reopen its chat. Development build 0.20.8, PR #66.

## 0.20.28 — Preview — 2026-12-09

- Search stays open in the sidebar. Type to filter, then click × or press Escape to clear. Chat rows use a monochrome pin and compact counts such as `41.7M`. Hover for the exact token total and whether the tab is open. Development build 0.20.4, PR #62.
- Toolbar, chat and action tooltips have rounded corners and support keyboard focus. Development build 0.20.5, PR #63.
- Usage details shows **Lifetime tokens**, neutral action buttons and a borderless close ×. Development build 0.20.6, PR #63.
- Chat rows now show just the token count and last activity time. The leading marker identifies working, needs-input and unread chats. Hover over a row for details or use the status filters. Development build 0.20.7, PR #64.
- Sidebar tooltips have a slightly brighter outline that follows the current theme. Open **Changelog** on the extension’s VS Code details page to read the bundled release history. PR #64.

## 0.20.21 — Preview — 2026-12-09

- Fixed the screenshot and license URLs in the public Marketplace description. Added a signed-out check that compares the rendered screenshots with the original PNGs. PR #61.

## 0.20.16 — Preview — 2026-12-09

- In narrow sidebars, chat details are indented below the title. In wider sidebars, they align at the right edge. Development build 0.20.3, PR #59.
- Set the Marketplace package visibility to public so people can download the VSIX without signing in. PR #60.

## 0.20.11 — Preview — 2026-12-09

The first Marketplace upload brought the local organizer to the **madorsky-net** publisher. It opens native Codex chats, organizes them by workspace and group, and shows activity, quota and account usage. The published package requires desktop VS Code 1.149 or later and the official OpenAI Codex extension. Existing local-build users can transfer their saved organizer settings using the publisher migration described in the README.

### Development history included in the first preview

The dates below record when a build entered the main branch. PR numbers identify the changes for contributors.

#### 2026-12-09

| Local version | PR | Change |
| --- | --- | --- |
| 0.20.2 | #58 | Added startup recovery for restored Codex editors after a native panel timeout. |

#### 2026-12-08

| Local version | PR | Change |
| --- | --- | --- |
| 0.20.1 | #57 | Put **Refresh tab title** beside the chat it affects. |
| 0.20.0 | #56 | Added packaged extension and publisher-migration checks before release changes merge. |
| 0.20.0 | #52 | Prepared preview and stable publishing, the publisher migration and a first-use choice for title emojis and section sync. |
| 0.19.13 | #55 | Added the last seven days of token history and identified the expiring banked credit before redemption. |
| 0.19.12 | #54 | Improved first-message titles for chats started in the sidebar. |
| 0.19.11 | #53 | Gave the Archived section its own archive-box icon. |
| 0.19.10 | #51 | Fixed archived-chat visibility and distinguished missing daily usage reports from reported totals. |
| 0.19.9 | #50 | Named sidebar chats from the first message while their first turn was running. |
| 0.19.8 | #49 | Waited for Codex history before restoring the last viewed chat. |
| 0.19.7 | #48 | Bounded the archive wait when Codex continued to hold a closed conversation. |
| 0.19.6 | #47 | Refreshed new chat tab titles after the first completed reply. |
| 0.19.5 | #46 | Kept opening-message previews out of saved titles and linked to the extension’s VS Code settings. |
| 0.19.4 | #45 | Applied the filter menu’s checkbox style across the sidebar. |
| 0.19.3 | #44 | Showed a loading state until Codex history was ready. |
| 0.19.2 | #43 | Kept the tab-title refresh action available after switching editors. |
| 0.19.1 | #42 | Cleared the previous account address when usage became unavailable. |
| 0.19.0 | #41 | Renamed the extension to Workspace Chats and unified its chat action icons. |
| 0.18.9 | #40 | Added icons to the chat and group context menus. |
| 0.18.8 | #39 | Offered to refresh a native editor tab after its chat received a title. |
| 0.18.7 | #38 | Allowed time for a local writer to release a closed chat before archiving. |
| 0.18.6 | #37 | Kept chats started from the main toolbar associated with their original Codex editor. |
| 0.18.5 | #36 | Added an inline cancel button when renaming chats or groups. |
| 0.18.4 | #35 | Checked external locks and closed local editors before archiving. |
| 0.18.3 | #34 | Preserved native naming for chats created within a group. |
| 0.18.2 | #33 | Added space between top-positioned usage details and the toolbar. |
| 0.18.1 | #32 | Hid the archive action on chats locked by another process. |
| 0.18.0 | #31 | Added sync between workspace groups and native Codex sections, with a configurable workspace name. |
| 0.17.2 | #30 | Added a checkmark to save inline renames. |
| 0.17.1 | #29 | Adopted the cyan branching-chat icon. |
| 0.17.0 | #28 | Added group-row shortcuts to rename a group or start a chat directly in it. |
| 0.16.0 | #27 | Made chat titles editable in the sidebar and documented how to recover a failed editor. |
| 0.15.0 | #26 | Added a gray lock icon for externally held chats. |

#### 2026-12-07

| Local version | PR | Change |
| --- | --- | --- |
| 0.14.0 | #25 | Restored the last viewed workspace chat on startup. |
| 0.13.4 | #24 | Matched the archive checkbox to the filter controls. |
| 0.13.3 | #23 | Updated the illustrated README, added figure captions and included the MIT license. |
| 0.13.2 | #22 | Showed the current sort order and archive visibility in **More actions**. |
| 0.13.1 | #21 | Added icons to **More actions**. |
| 0.13.0 | #20 | Added controls for the models visible in the native Codex model picker. |
| 0.12.4 | #19 | Made the usage details bar show the share of the allowance consumed. |
| 0.12.3 | #18 | Followed the active Codex editor and moved manual refresh into **More actions**. |
| 0.12.2 | #17 | Moved default model and reasoning effort into **More actions**. |
| 0.12.1 | #16 | Removed duplicate settings and usage actions from the menu. |
| 0.12.0 | #15 | Moved chat controls, inline search and model defaults into the sidebar. |
| 0.11.0 | #14 | Added workspace-specific overrides for global title emoji rules. |
| 0.10.1 | #13 | Clarified the account-wide lifetime token total and linked to the online usage overview. |
| 0.10.0 | #12 | Added rename and archive shortcuts on chat rows. |
| 0.9.0 | #11 | Added search and status filters inside the sidebar. |
| 0.8.0 | #10 | Added tab state, per-chat token counts and an illustrated status key. |
| 0.7.1 | #9 | Abbreviated daily token counts in thousands, millions and billions. |
| 0.7.0 | #8 | Made automatic title emoji rules editable in VS Code settings. |
| 0.6.1 | #7 | Showed daily token usage across the current allowance cycle. |
| 0.6.0 | #6 | Added contextual emojis to saved Codex chat titles. |
| 0.5.0 | #5 | Added usage details, allowance pacing and confirmation before using a banked reset. |
| 0.4.3 | #4 | Previewed chat moves while dragging between groups. |
| 0.4.2 | #3 | Added **Create group** to the toolbar. |
| 0.4.1 | #2 | Sized the usage view to its contents. |
| 0.4.0 | #1 | Made the sidebar usage bars configurable. |
| 0.3.0 | — | Added the visual status key and distinguished open, working, needs-input and unread chats. |
| 0.2.0 | — | Added drag-and-drop grouping, native chat renaming, read controls, editor recovery and a collapsible usage footer. |
| 0.1.0 | — | Opened local Codex threads in native editors and added workspace history, groups, pins, sorting, archive and restore. |
