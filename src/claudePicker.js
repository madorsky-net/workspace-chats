'use strict';

// Claude Code moves an existing session only through its own picker for the
// active session tab. Its saved list is read-only to us: an external write is
// invisible until every VS Code window closes, and Claude can overwrite it.

const PICKER = 'claude-vscode.addSessionTabToGroup';

// The picker lists Claude's groups in saved order, then "New group…".
function pickerPlan(native, target) {
  const groups = native ?? [];
  let position = target.nativeClaudeId ? groups.findIndex(g => g.id === target.nativeClaudeId) : -1;
  if (position < 0) {
    const same = groups.map((g, i) => [g, i]).filter(([g]) => g.name.toLowerCase() === target.label.toLowerCase());
    if (same.length > 1) return; // Ambiguous: let the user choose.
    position = same[0]?.[1] ?? -1;
  }
  if (position >= 0) return { position, id: groups[position].id, name: groups[position].name };
  return { position: groups.length, create: target.label, name: target.label };
}

function landedGroup(native, sessionId) {
  return native?.find(g => g.sessionIds.includes(sessionId));
}

function landedOnTarget(group, plan) {
  return !!group && (plan.id ? group.id === plan.id : group.name.toLowerCase() === plan.name.toLowerCase());
}

// Drives the picker by keyboard commands. Returns whether the picker opened,
// and a promise that settles when Claude's command finishes.
async function driveGroupPicker({ execute, clipboard, wait, plan, openDelay = 650, now = Date.now }) {
  // Accepting must never reach an unrelated quick input, such as the Command Palette.
  await execute('workbench.action.closeQuickOpen');
  let settled = false, elapsed;
  const start = now();
  const done = () => { settled = true; elapsed = now() - start; };
  const command = Promise.resolve(execute(PICKER)).then(done, done);
  await wait(openDelay);
  // Claude reports an unready tab at once, without a picker. A picker closed
  // later was dismissed by the user, so it must not be reopened.
  if (settled) return { opened: false, retry: elapsed < 150, command };
  for (let i = 0; i < plan.position; i++) await execute('workbench.action.quickOpenSelectNext');
  await wait(120);
  await execute('workbench.action.acceptSelectedQuickOpenItem');
  if (plan.create !== undefined) {
    // Claude then asks for a name with its default preselected. Paste replaces
    // it without Select All, so a late box can never clear another field.
    await wait(450);
    if (!settled) await pasteAndAccept({ execute, clipboard, wait, text: plan.create });
  }
  await Promise.race([command, wait(1500)]);
  return { opened: true, settled, command };
}

// Claude's input boxes open with their current value selected. Paste replaces
// it without Select All, so a late box can never clear another field.
async function pasteAndAccept({ execute, clipboard, wait, text }) {
  const saved = await clipboard.readText();
  try {
    await clipboard.writeText(text);
    await execute('editor.action.clipboardPasteAction');
    await wait(120);
  } finally {
    await clipboard.writeText(saved);
  }
  await execute('workbench.action.acceptSelectedQuickOpenItem');
}

const RENAME = 'claude-vscode.renameSessionTab';

// Renames the active Claude tab through Claude's own box, which also tells the
// running Claude process. Same contract as driveGroupPicker.
async function driveRenameBox({ execute, clipboard, wait, title, openDelay = 650, now = Date.now }) {
  await execute('workbench.action.closeQuickOpen');
  let settled = false, elapsed;
  const start = now();
  const done = () => { settled = true; elapsed = now() - start; };
  const command = Promise.resolve(execute(RENAME)).then(done, done);
  await wait(openDelay);
  if (settled) return { opened: false, retry: elapsed < 150, command };
  await pasteAndAccept({ execute, clipboard, wait, text: title });
  await Promise.race([command, wait(1500)]);
  return { opened: true, settled, command };
}

module.exports = { PICKER, RENAME, pickerPlan, landedGroup, landedOnTarget, driveGroupPicker, driveRenameBox };
