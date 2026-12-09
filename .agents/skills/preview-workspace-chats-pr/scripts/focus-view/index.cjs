const vscode = require('vscode');
const path = require('node:path');
exports.activate = async function () {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!folder || path.relative(process.env.WORKSPACE_CHATS_REVIEW_PROJECT || '', folder)) return;
  await vscode.commands.executeCommand('workspaceChats.sessions.focus');
};