# Workspace Chats on Visual Studio Marketplace

## Listing copy

**Display name** — Workspace Chats

**Short description** — Organize native Codex chats by project in VS Code. Group conversations, see which need a reply, and reopen the original thread in the official Codex editor.

### Your project’s chats, in one sidebar

Open a workspace and pick up the Codex conversation you were working on. Workspace Chats shows the threads that belong to your open folders. Pin an investigation, group related work, or find the conversation waiting for your approval.

**The chats are native Codex threads.** Select a sidebar entry to open the original conversation in OpenAI’s official Codex editor. If its tab is already open, the sidebar takes you back to it. Use **+** to start a native thread. Messages, replies, tool approvals, and the conversation history stay in Codex.

- **Find your place.** Search titles, see unread replies, and distinguish a working chat from one waiting for input.
- **Organize by project.** Pin, group, archive, and restore threads. In a multi-root workspace, see chats for the open project folders together.
- **See Codex usage.** Check reported limits and reset times alongside the chat list.

### Get started

Use desktop VS Code 1.149 or later with OpenAI’s official Codex extension installed, enabled, and signed in. Open a trusted local folder and select **Workspace Chats** in the Activity Bar. Select an existing thread or use **+**. This release supports local Codex workspaces. Remote and WSL workspaces are unsupported.

### Data and permissions

The organizer uses the local Codex runtime and reads thread metadata and local activity indexes. Pins and organizer preferences live in VS Code workspace storage. Actions such as renaming, archiving and marking a thread read update native Codex state. Automatic title emojis and section syncing can also update native names and sections. The sidebar sends no model prompts and has no telemetry. The Codex runtime uses your existing sign-in and can contact OpenAI for account information.

## Publishing

The publisher handle is `madorsky-net`. The extension ID is `madorsky-net.workspace-chats`. The Marketplace uses the complete README, including its screenshot gallery. The circuit M identifies the publisher, and the cyan chat-hub icon identifies the extension. The Marketplace Q & A tab accepts support questions.

See [Releasing Workspace Chats](releases.md) for preview builds, stable promotion and the release-summary skill.
