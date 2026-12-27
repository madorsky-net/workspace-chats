'use strict';

const { createHash } = require('node:crypto');
const { version } = require('../../package.json');

// A provider update can remove the binary and icon paths from a running service.
function fingerprint({ editor, editorArgs, appRoot, user, codex, claude }) {
  return createHash('sha256').update(JSON.stringify([version, editor, editorArgs, appRoot, user, codex, claude])).digest('hex');
}

module.exports = { fingerprint };
