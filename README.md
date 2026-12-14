# Workspace Chats for Codex and Claude

Find the conversation you started in this project and pick up where you left off. Workspace Chats brings Codex and Claude Code into one VS Code sidebar. Select a chat to open it in its original editor.

![Sidebar with pinned, active and archived chats grouped by project](docs/screenshots/v0.20.14/top-usage.png)

**Figure: The sidebar keeps pinned chats at the top of each group and archived chats together at the bottom.**

## Get started

1. Install and sign in to [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt), [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), or both. Workspace Chats installs neither automatically.
2. Install [Workspace Chats](https://marketplace.visualstudio.com/items?itemName=madorsky-net.workspace-chats) and open a trusted local folder in desktop VS Code 1.140.0 or later.
3. Open **Workspace Chats** in the Activity Bar, select your providers and choose **Save choices**. Click **+** to start a chat. With both providers enabled, use the badge on each plus button to choose one.

![Codex and Claude usage meters, new chat buttons and provider icons beside each conversation](docs/screenshots/v0.20.19/provider-toolbar.png)

**Figure: The white Codex and orange Claude icons identify each chat. The meters show how much of each allowance you’ve used.**

## Find and organize chats

- **Find a conversation.** Search across both providers or use the filter to narrow the list. Hover over a status marker for details. Open **… → Chat status key** for the full legend.
- **Group related work.** Create a group with the folder button. Drag a chat into it, or use the group’s **+** to start one there. For Claude, confirm the destination in Claude Code’s group picker.
- **Keep important chats handy.** Right-click a chat to pin, rename or mark it unread. Pins stay with their group in this workspace.
- **Bring a chat back.** Choose **… → Show archived chats**, right-click the conversation and select **Restore Chat**. Codex uses its own archive. Claude archives and renamed titles apply to this workspace’s sidebar.

**Missing a chat?** Open the folder where you started it and clear the search and filters. A separate Git worktree has its own history. If a Codex tab fails to load, copy any draft and save attachments before choosing **Reopen Chat Editor**.

## Check usage

Hover over a countdown for the local reset time. Choose **View details** to see the numbers behind a meter.

- **Codex** reports daily tokens for the last 7 or 30 days. **Pending** means the account report hasn’t arrived yet. Refresh checks again.
- **Claude** reports plan limits and spending through the Claude Code `/usage` command. Available meters vary by account. Workspace token counts are separate from plan limits.

## Customize your workspace

Open **… → Settings**. Choose **User** for all projects or **Workspace** for just this one. You can switch providers, add topic emojis, move usage below the list or adjust when chat rows wrap.

For a shorter Codex model list, open **… → Model configuration**, choose your models and save. **Refresh available models** finds additions without changing your selections. Reload VS Code to update the picker.

**Experimental direct Claude group moves** writes to Claude Code’s saved profile. Leave it off to use the native picker. If you enable it, restart VS Code before editing groups in Claude Code to avoid overwriting a move.

![All 11 Workspace Chats settings in VS Code, including providers, titles, groups and usage position](docs/screenshots/v0.20.19/all-settings.png)

**Figure: All 11 settings appear together when you search for `@ext:madorsky-net.workspace-chats`.**

## Privacy and compatibility

Workspace Chats reads local history and activity for enabled providers and stores organization preferences in VS Code. It uses your existing sign-ins to check account usage. It sends no chat prompts and collects no telemetry. Screenshots use sample data.

Tested on Windows x64. macOS and Linux are unverified. Remote, WSL and untrusted workspaces are unsupported.

[Release notes](CHANGELOG.md) · [Report a problem](https://github.com/madorsky-net/workspace-chats/issues) · [Development and migration](https://github.com/madorsky-net/workspace-chats/blob/main/CONTRIBUTING.md) · [MIT license](LICENSE.txt)
