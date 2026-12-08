'use strict';

const vscode = require('vscode');
exports.activate = () => {
  if (process.env.WORKSPACE_CHATS_MIGRATION) {
    require('../migration-host.cjs').run().catch(console.error).finally(() =>
      vscode.commands.executeCommand('workbench.action.closeWindow'));
  }
};
