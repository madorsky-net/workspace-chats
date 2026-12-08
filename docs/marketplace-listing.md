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

## Publisher preparation

- **Publisher** — Madorsky.net, intended Marketplace handle `madorsky-net`. The current VSIX identity is `local-workspace-tools.workspace-chats`. A package under `madorsky-net.workspace-chats` has a different extension ID. Decide how existing installations and workspace preferences will migrate before publishing under the new handle.
- **Artwork** — Use the circuit M for the Madorsky.net publisher profile and the cyan chat-hub icon for the extension listing.
- **Listing images** — Lead with the packaged sidebar showing active and archived synthetic chats. Follow with the same synthetic thread open in the native Codex editor. Use only disposable profiles, conversations and account examples.
- **Public resources** — The source repository is private. Verify listing images and support links while signed out before release. Use public image URLs for listing assets and select a support destination accessible to Marketplace users.
- **Search terms** — Codex, native chats, chat organizer, workspace, conversation history.
