'use strict';

const api = acquireVsCodeApi();
const tree = document.getElementById('chats');
const actionTip = document.getElementById('action-tip');
let tipTimer;
function hideActionTip() {
  clearTimeout(tipTimer);
  actionTip.hidden = true;
}
function tipAnchor(target) {
  return target?.closest?.('[data-tooltip], [aria-description], [data-action]');
}
function showActionTip(event) {
  const anchor = tipAnchor(event.target);
  if (!anchor || anchor === tipAnchor(event.relatedTarget)) return;
  hideActionTip();
  tipTimer = setTimeout(() => {
    if (!anchor.isConnected || !anchor.matches(':hover,:focus-visible') || anchor.closest('#more-tools[open]')) return;
    const parent = anchor.closest('dialog[open]') || document.body;
    if (parent !== actionTip.parentElement) parent.append(actionTip);
    const rect = anchor.getBoundingClientRect();
    actionTip.textContent = anchor.dataset.tooltip || anchor.getAttribute('aria-description') || anchor.getAttribute('aria-label');
    const template = anchor.querySelector(':scope > template');
    actionTip.classList.toggle('chat-usage', !!template);
    if (template) actionTip.replaceChildren(template.content.cloneNode(true));
    actionTip.hidden = false;
    actionTip.style.left = Math.max(3, Math.min(rect.left, innerWidth - actionTip.offsetWidth - 3)) + 'px';
    const below = rect.bottom + 5;
    actionTip.style.top = (below + actionTip.offsetHeight <= innerHeight ? below : Math.max(0, rect.top - actionTip.offsetHeight - 5)) + 'px';
  }, 350);
}
document.addEventListener('pointerover', showActionTip);
document.addEventListener('focusin', showActionTip);
for (const type of ['pointerout', 'focusout']) document.addEventListener(type, (event) => {
  if (tipAnchor(event.target) !== tipAnchor(event.relatedTarget)) hideActionTip();
});
document.addEventListener('scroll', hideActionTip, true);
document.addEventListener('pointerdown', hideActionTip);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hideActionTip(); });
document.addEventListener('close', hideActionTip, true);
window.addEventListener('blur', hideActionTip);
const usage = document.getElementById('usage');
const preview = document.getElementById('drag-preview');
const saved = api.getState() || {};
document.getElementById('usage-report').addEventListener('change', event => {
  if (event.target.id === 'usage-period') api.postMessage({ type: 'usagePeriod', period: event.target.value });
});
const query = document.getElementById('query');
const filterPanel = document.getElementById('filter-panel');
const filterButton = document.getElementById('filters-button');
const moreTools = document.getElementById('more-tools');
moreTools.addEventListener('toggle', hideActionTip);
const setup = document.getElementById('first-use');
const setupEmoji = document.getElementById('setup-emoji');
const setupSections = document.getElementById('setup-sections');
const setupClaudeGroups = document.getElementById('setup-claude-groups');
const setupCodex = document.getElementById('setup-codex');
const setupClaude = document.getElementById('setup-claude');
const setupOrchestrator = document.getElementById('setup-orchestrator');
let lastSetup;
const help = document.getElementById('provider-help');
let availability;
function updateProviders() {
  if (!availability) return;
  const noProvider = !availability.codex && !availability.claude;
  const missingCodex = setup.hidden ? availability.missingCodex : setupCodex.checked && !availability.codexInstalled;
  const missingClaude = setup.hidden ? availability.missingClaude : setupClaude.checked && !availability.claudeInstalled;
  setupSections.closest('label').hidden = !setupCodex.checked;
  setupClaudeGroups.closest('label').hidden = !setupClaude.checked;
  setup.querySelector('button').disabled = !setupCodex.checked && !setupClaude.checked;
  help.hidden = !(missingCodex || missingClaude || (setup.hidden && noProvider));
  document.getElementById('provider-hint').textContent = missingCodex || missingClaude
    ? 'Install or enable the selected extension to use its chats.' : 'Enable a chat provider in Settings.';
  help.querySelector('[data-provider=codex]').hidden = !missingCodex;
  help.querySelector('[data-provider=claude]').hidden = !missingClaude;
}
help.onclick = event => {
  const provider = event.target.dataset.provider;
  if (provider) api.postMessage(provider === 'settings' ? { type: 'toolbar', command: 'settings' } : { type: 'findProvider', provider });
};
setup.onchange = updateProviders;
setup.onsubmit = event => {
  event.preventDefault();
  api.postMessage({ type: 'saveFirstUse', codex: setupCodex.checked, claude: setupClaude.checked, emoji: setupEmoji.checked, sections: setupSections.checked, claudeGroups: setupClaudeGroups.checked,
    orchestrator: setupOrchestrator.disabled ? undefined : setupOrchestrator.checked });
};
const sectionDialog = document.getElementById('section-dialog');
const sectionName = document.getElementById('section-workspace');
const sectionEnabled = document.getElementById('section-enabled');
const sectionPreview = document.getElementById('section-preview');
sectionName.oninput = () => {
  sectionPreview.textContent = ['Chats', sectionName.value.trim() || sectionName.placeholder, sectionPreview.dataset.group].join(' | ');
};
document.getElementById('cancel-section').onclick = () => sectionDialog.close();
document.getElementById('section-form').onsubmit = event => {
  event.preventDefault();
  api.postMessage({ type: 'saveSections', name: sectionName.value.trim(), enabled: sectionEnabled.checked });
  sectionDialog.close();
};
const archiveToggle = moreTools.querySelector('[data-command=showArchive]');
let revealArchive = false;
const sortLabel = moreTools.querySelector('[data-command=sort] span');
document.querySelector('.browse-tools').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-command]');
  if (!button) return;
  if (button === archiveToggle) revealArchive = button.getAttribute('aria-checked') !== 'true';
  if (moreTools.contains(button)) moreTools.querySelector('summary').focus();
  moreTools.open = false;
  if (button.dataset.command === 'newGroup') { event.stopPropagation(); return createGroup(); }
  api.postMessage({ type: 'toolbar', command: button.dataset.command });
});
for (const type of ['focusin', 'pointerdown']) document.addEventListener(type, (event) => {
  if (!moreTools.contains(event.target)) moreTools.open = false;
});
const resetFilters = document.getElementById('reset-filters');
const checks = [...filterPanel.querySelectorAll('input')];
const empty = document.getElementById('no-matches');
const historyState = document.getElementById('history-state');
const historyRetry = document.getElementById('history-retry');
historyRetry.onclick = () => api.postMessage({ type: 'retryStartup' });
let listHtml = '';
let editingTitle;
let pendingChats;
query.value = saved.query || '';
for (const box of checks) box.checked = (saved.filters || []).includes(box.value);
let autoArchiveSeen = false;
const collapsed = new Set(saved.groups || []);
const selected = new Set(saved.selected || []);
let focusId = saved.focusId;
let lastEditorChat;
let revealEditorChat;
let anchor;
let gesture;
let suppressClick = false;
usage.open = saved.usageOpen !== false;

function save() {
  api.setState({ groups: [...collapsed], selected: [...selected], focusId, usageOpen: usage.open, scroll: tree.scrollTop,
    query: query.value, filters: checks.filter((box) => box.checked).map((box) => box.value) });
}
usage.addEventListener('toggle', save);
const rows = () => [...tree.querySelectorAll('[role=treeitem]')];
function visibleRows() { return rows().filter((row) => !row.closest('[hidden]')); }

function highlight(label, pattern) {
  const title = label.textContent;
  let start = 0;
  const parts = [];
  for (const hit of title.matchAll(pattern)) {
    const mark = document.createElement('mark');
    mark.textContent = hit[0];
    parts.push(title.slice(start, hit.index), mark);
    start = hit.index + hit[0].length;
  }
  if (parts.length) label.replaceChildren(...parts, title.slice(start));
}

function renderList() {
  hideActionTip();
  tree.innerHTML = listHtml;
  const text = query.value.trim();
  const folded = text.toLowerCase();
  const pattern = text && new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const flags = new Set(checks.filter((box) => box.checked).map((box) => box.value));
  const counts = new Map(checks.map((box) => [box.value, 0]));
  const statuses = ['working', 'waiting', 'completed'].filter((key) => flags.has(key));
  const tabs = ['open', 'closed'].filter((key) => flags.has(key));
  const results = [];
  for (const row of tree.querySelectorAll('[data-kind=chat]')) {
    const { status, tab } = row.dataset;
    const label = row.querySelector('.label');
    const searchable = [label.textContent, status === 'waiting' ? 'Needs input' : status, tab + ' in this window', row.hasAttribute('data-unread') ? 'Unread' : '',
      row.querySelector('.chat-pin') ? 'Pinned' : '', row.querySelector('.meta').textContent].join(' ').toLowerCase();
    if (!searchable.includes(folded)) { row.remove(); continue; }
    // Archive visibility has its own switch. Status and tab filters describe the current chat list.
    if (row.dataset.group === ':archived') {
      results.push(row);
      if (pattern) highlight(label, pattern);
      continue;
    }
    const active = status === 'working' || status === 'waiting';
    const activeOK = !flags.has('active') || active;
    const statusOK = !statuses.length || statuses.includes(status);
    const tabOK = !tabs.length || tabs.includes(tab);
    if (active && statusOK && tabOK) counts.set('active', counts.get('active') + 1);
    if (status && activeOK && tabOK) counts.set(status, counts.get(status) + 1);
    if (activeOK && statusOK) counts.set(tab, counts.get(tab) + 1);
    if ((!activeOK || !statusOK || !tabOK) && row.dataset.id !== revealEditorChat) { row.remove(); continue; }
    results.push(row);
    if (pattern) highlight(label, pattern);
  }
  if (text && results.length) {
    results.sort((a, b) => Number(a.dataset.rank) - Number(b.dataset.rank));
    for (const row of results) row.setAttribute('aria-level', '1');
    tree.replaceChildren(...results);
  } else if (text || flags.size) {
    for (const section of tree.querySelectorAll('.chat-group')) {
      const count = section.querySelectorAll('[data-kind=chat]').length;
      if (count) section.querySelector('.meta').textContent = String(count);
      else if (text || section.firstElementChild.dataset.id !== ':archived') section.remove();
    }
  }
  for (const box of checks) box.closest('label').querySelector('small').textContent = counts.get(box.value);
  empty.hidden = !(text || flags.size) || results.length !== 0 || !historyState.hidden;
  filterButton.classList.toggle('applied', flags.size > 0);
  resetFilters.disabled = !flags.size;
  placeTitleRefresh();
  paint();
}

function updateCriteria() {
  revealEditorChat = undefined;
  if (editingTitle && !editingTitle.saving) finishRename(false);
  cancelMove();
  tree.scrollTop = 0;
  renderList();
  save();
}
function showFilters(open) {
  if (open) moreTools.open = false;
  filterPanel.hidden = !open;
  filterButton.setAttribute('aria-expanded', String(open));
  if (open) checks[0].focus();
}
function focusSearch() {
  showFilters(false);
  query.focus();
}
function clearSearch() {
  query.value = '';
  query.focus();
  updateCriteria();
}
document.getElementById('clear-search').onclick = clearSearch;
filterButton.onclick = () => showFilters(filterPanel.hidden);
filterPanel.onchange = updateCriteria;
resetFilters.onclick = () => { for (const box of checks) box.checked = false; updateCriteria(); checks[0].focus(); };
query.oninput = updateCriteria;
query.onkeydown = (event) => {
  if (event.isComposing) return;
  if (event.key === 'Escape') clearSearch();
  else if (event.key === 'ArrowDown' || event.key === 'Enter') {
    const first = visibleRows().find((row) => row.dataset.kind === 'chat');
    if (first) { focus(first); if (event.key === 'Enter') activate(first); }
  } else return;
  event.preventDefault();
};
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && moreTools.open) { moreTools.open = false; moreTools.querySelector('summary').focus(); }
  if (event.key === 'Escape' && !filterPanel.hidden) { showFilters(false); filterButton.focus(); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('dialog[open]')) { event.preventDefault(); focusSearch(); }
});
document.addEventListener('pointerdown', (event) => {
  if (!filterPanel.contains(event.target) && !filterButton.contains(event.target)) showFilters(false);
});
document.addEventListener('focusin', (event) => {
  if (!filterPanel.contains(event.target) && event.target !== filterButton) showFilters(false);
});
function paint() {
  for (const row of rows()) {
    row.setAttribute('aria-selected', String(selected.has(row.dataset.id)));
    if (row.dataset.kind === 'group') {
      row.nextElementSibling.hidden = collapsed.has(row.dataset.id);
      row.setAttribute('aria-expanded', String(!collapsed.has(row.dataset.id)));
    }
  }
  const visible = visibleRows();
  const current = visible.find((r) => r.dataset.id === focusId) || visible[0];
  tree.tabIndex = current ? -1 : 0;
  for (const row of visible) row.tabIndex = row === current ? 0 : -1;
}
function focus(row) {
  if (!row) return;
  focusId = row.dataset.id;
  paint();
  row.focus();
  save();
}
function toggle(row) {
  const id = row.dataset.id;
  if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
  paint();
  save();
}
function activate(row) {
  if (row.dataset.kind === 'group') toggle(row);
  else if (row.dataset.claude) api.postMessage({ type: 'openClaude', id: row.dataset.id });
  else if (row.dataset.movable) api.postMessage({ type: 'open', id: row.dataset.id });
}
function finishRename(restoreFocus) {
  const { row, editor, label } = editingTitle;
  editingTitle = undefined;
  editor.remove();
  label.hidden = false;
  row.classList.remove('renaming');
  if (row.dataset.id === ':create') {
    row.remove();
    if (restoreFocus) document.querySelector('[data-command=newGroup]')?.focus();
  } else if (restoreFocus) focus(row);
  if (pendingChats) {
    const data = pendingChats;
    pendingChats = undefined;
    updateChats(data);
  }
}

function createGroup() {
  if (editingTitle?.saving) return;
  if (editingTitle) finishRename(false);
  const row = document.createElement('div');
  row.setAttribute('role', 'treeitem');
  row.dataset.kind = 'group';
  row.dataset.id = ':create';
  row.innerHTML = '<svg class="group-icon" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="M1 3h5l2 2h7v8H1z"/></svg><span class="label"></span>';
  tree.prepend(row);
  tree.scrollTop = 0;
  beginRename(row);
}

function beginRename(row) {
  const creating = row?.dataset.id === ':create';
  if ((!creating && !row?.querySelector('[data-action=rename]')) || editingTitle?.saving) return;
  if (editingTitle) {
    const id = row.dataset.id;
    finishRename(false);
    row = visibleRows().find((item) => item.dataset.id === id);
    if (!row?.querySelector('[data-action=rename]')) return;
  }
  hideActionTip();
  const label = row.querySelector('.label');
  const editor = document.createElement('span');
  editor.className = 'rename-editor';
  const input = document.createElement('input');
  input.className = 'chat-title-input';
  const group = row.dataset.kind === 'group';
  if (creating) input.placeholder = 'Group name';
  input.setAttribute('aria-label', creating ? 'New group name' : group ? 'Rename group' : 'Rename chat');
  input.setAttribute('aria-description', 'Enter to save, Escape to cancel');
  input.value = label.textContent;
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'rename-save';
  confirm.textContent = '✓';
  confirm.dataset.tooltip = group ? 'Save group name' : 'Save chat title';
  confirm.setAttribute('aria-label', confirm.dataset.tooltip);
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'rename-cancel';
  cancel.textContent = '×';
  cancel.dataset.tooltip = creating ? 'Cancel group creation' : 'Cancel rename';
  cancel.setAttribute('aria-label', cancel.dataset.tooltip);
  editor.append(input, confirm, cancel);
  const edit = { row, editor, input, confirm, cancel, label, saving: false };
  editingTitle = edit;
  row.classList.add('renaming');
  label.hidden = true;
  label.after(editor);
  input.focus();
  input.select();
  input.oninput = () => input.setCustomValidity('');
  function submit() {
    if (editingTitle !== edit || edit.saving) return;
    const name = input.value.trim();
    if (!name) {
      input.setCustomValidity(group ? 'Enter a group name.' : 'Enter a chat title.');
      input.focus();
      input.reportValidity();
      return;
    }
    if (name === label.textContent) { finishRename(true); return; }
    edit.saving = input.readOnly = true;
    confirm.setAttribute('aria-disabled', 'true');
    cancel.disabled = true;
    api.postMessage({ type: creating ? 'createGroup' : group ? 'saveGroupRename' : 'saveRename', id: row.dataset.id, name });
  }
  confirm.onclick = submit;
  cancel.onclick = () => { if (editingTitle === edit && !edit.saving) finishRename(true); };
  editor.onkeydown = (event) => {
    event.stopPropagation();
    if (event.isComposing || edit.saving) return;
    if (event.key === 'Tab') {
      setTimeout(() => { if (editingTitle === edit && !edit.saving && !editor.contains(document.activeElement)) finishRename(false); }, 0);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishRename(true);
    } else if (event.key === 'Enter' && event.target === input) {
      event.preventDefault();
      submit();
    }
  };
}
function select(row, event) {
  const id = row.dataset.id;
  if (event.shiftKey && anchor) {
    const list = visibleRows().map((r) => r.dataset.id);
    const a = list.indexOf(anchor), b = list.indexOf(id);
    selected.clear();
    for (const key of list.slice(a < 0 ? b : Math.min(a, b), Math.max(a, b) + 1)) selected.add(key);
  } else if (event.ctrlKey || event.metaKey) {
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    anchor = id;
  } else {
    selected.clear();
    selected.add(id);
    anchor = id;
  }
  focus(row);
}
tree.addEventListener('click', (event) => {
  if (event.target.closest('.rename-editor')) return;
  if (suppressClick) { suppressClick = false; return; }
  const row = event.target.closest('[role=treeitem]');
  if (!row) return;
  const action = event.target.closest('button[data-action]');
  if (action) {
    hideActionTip();
    if (event.detail < 2) {
      if (action.dataset.action === 'rename') beginRename(row);
      else if (action === refreshTitleButton) {
        if (titleTarget?.id === row.dataset.id) api.postMessage({ type: 'refreshTabTitle', ...titleTarget });
      } else api.postMessage({ type: action.dataset.action, id: row.dataset.id });
    }
    return;
  }
  select(row, event);
  if (!event.ctrlKey && !event.metaKey && !event.shiftKey) activate(row);
});
const rowMenu = document.getElementById('row-menu');
let menuTarget;
function closeRowMenu(restoreFocus = false) {
  if (rowMenu.hidden) return;
  rowMenu.hidden = true;
  if (restoreFocus) focus(visibleRows().find(row => row.dataset.id === menuTarget));
  menuTarget = undefined;
}
function showRowMenu(row, x, y) {
  const commands = row?.dataset.commands?.split(' ').filter(Boolean);
  if (!commands?.length) return false;
  hideActionTip();
  moreTools.open = false;
  focus(row);
  menuTarget = row.dataset.id;
  for (const button of rowMenu.children) button.hidden = true;
  for (const command of commands) {
    const button = rowMenu.querySelector('[data-row-command="' + command + '"]');
    if (command === 'restore') {
      button.querySelector('span').textContent = row.querySelector('[data-action=restore]').getAttribute('aria-label');
    }
    rowMenu.append(button);
    button.hidden = false;
  }
  rowMenu.hidden = false;
  rowMenu.style.left = Math.max(0, Math.min(x, innerWidth - rowMenu.offsetWidth)) + 'px';
  rowMenu.style.top = Math.max(0, Math.min(y, innerHeight - rowMenu.offsetHeight)) + 'px';
  rowMenu.querySelector('button:not([hidden])').focus();
  return true;
}
tree.addEventListener('contextmenu', event => {
  if (event.target.closest('.rename-editor')) return;
  if (showRowMenu(event.target.closest('[role=treeitem]'), event.clientX, event.clientY)) {
    event.preventDefault();
    event.stopPropagation();
  }
});
rowMenu.onclick = event => {
  const button = event.target.closest('[data-row-command]');
  if (!button || button.hidden) return;
  const id = menuTarget;
  const command = button.dataset.rowCommand;
  const pointerPin = event.detail > 0 && (command === 'pin' || command === 'unpin');
  closeRowMenu(!pointerPin);
  api.postMessage({ type: 'rowCommand', command, id });
};
rowMenu.onkeydown = event => {
  const buttons = [...rowMenu.querySelectorAll('button:not([hidden])')];
  const index = buttons.indexOf(document.activeElement);
  switch (event.key) {
    case 'Escape': closeRowMenu(true); break;
    case 'ArrowDown': buttons[(index + 1) % buttons.length].focus(); break;
    case 'ArrowUp': buttons[(index + buttons.length - 1) % buttons.length].focus(); break;
    case 'Home': buttons[0].focus(); break;
    case 'End': buttons.at(-1).focus(); break;
    case 'Tab': closeRowMenu(true); return;
    default: return;
  }
  event.preventDefault();
  event.stopPropagation();
};
for (const type of ['pointerdown', 'focusin']) document.addEventListener(type, event => {
  if (!rowMenu.contains(event.target)) closeRowMenu();
});
window.addEventListener('blur', () => closeRowMenu());
window.addEventListener('resize', () => closeRowMenu());
tree.addEventListener('scroll', () => closeRowMenu());
tree.addEventListener('keydown', (event) => {
  const list = visibleRows();
  const row = event.target.closest('[role=treeitem]') || list[0];
  if (!row) return;
  if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu') {
    if (event.target.closest('.rename-editor')) return;
    const rect = row.getBoundingClientRect();
    if (showRowMenu(row, rect.left + 12, rect.bottom)) event.preventDefault();
    return;
  }
  if (event.target.closest('button[data-action]')) {
    if (event.key === 'Escape') { hideActionTip(); focus(row); }
    return;
  }
  const index = list.indexOf(row);
  let next;
  switch (event.key) {
    case 'Enter': activate(row); break;
    case ' ': select(row, event); break;
    case 'Home': next = list[0]; break;
    case 'End': next = list.at(-1); break;
    case 'ArrowUp': next = list[Math.max(0, index - 1)]; break;
    case 'ArrowDown': next = list[Math.min(list.length - 1, index + 1)]; break;
    case 'ArrowRight':
      if (row.dataset.kind !== 'group') return;
      if (collapsed.has(row.dataset.id)) toggle(row); else next = row.nextElementSibling.firstElementChild;
      break;
    case 'ArrowLeft':
      if (row.dataset.kind === 'group' && !collapsed.has(row.dataset.id)) toggle(row);
      else next = row.closest('[role=group]')?.previousElementSibling;
      break;
    default:
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return;
      next = [...list.slice(index + 1), ...list.slice(0, index + 1)].find((r) =>
        r.querySelector('.label').textContent.toLowerCase().startsWith(event.key.toLowerCase()));
  }
  event.preventDefault();
  if (next) { if (event.shiftKey) select(next, event); else focus(next); }
});
// Keep moves inside the sidebar. Electron can take ownership of native HTML drags.
tree.addEventListener('pointerdown', (event) => {
  suppressClick = false;
  if (event.target.closest('[data-action], .rename-editor')) return;
  const row = event.target.closest('[data-movable], [data-reorder]');
  if (!row || query.value.trim() || event.button !== 0 || event.pointerType === 'touch') return;
  gesture = { group: row.hasAttribute('data-reorder'), pointer: event.pointerId, startX: event.clientX, startY: event.clientY, id: row.dataset.id };
});
// Provide a visible editor target inside the webview, where VS Code delivers pointerup.
function editorDrop(point) {
  const target = document.getElementById('browse').getBoundingClientRect();
  return !gesture?.group && gesture?.ids?.length === 1 && point.clientX >= 0 && point.clientX < innerWidth &&
    point.clientY >= target.top && point.clientY < target.bottom;
}
function destination(event) {
  const element = document.elementFromPoint(event.clientX, event.clientY);
  if (!element || !tree.contains(element)) return;
  const row = element.closest('[role=treeitem]');
  const section = row?.closest('.chat-group') || (!row && tree.querySelector('[data-id=":ungrouped"]')?.closest('.chat-group'));
  const header = section?.firstElementChild;
  if (gesture.group) {
    if (!row || !header?.hasAttribute('data-reorder') || header.dataset.id === gesture.id) return;
    const rect = header.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    return { section, group: header.dataset.id, after, label: header.querySelector('.label').textContent };
  }
  if (!header || header.dataset.id === ':archived' || gesture.origins?.every((group) => group === header.dataset.id)) return;
  return { section, group: header.dataset.id, label: header.querySelector('.label').textContent };
}
function showDestination(point) {
  const target = destination(point);
  document.body.classList.toggle('drop-editor', !!editorDrop(point));
  tree.querySelector('[data-insert]')?.removeAttribute('data-insert');
  if (gesture.group && target) target.section.dataset.insert = target.after ? 'after' : 'before';
  const last = tree.querySelector('.drop');
  if (last !== target?.section) {
    last?.classList.remove('drop');
    target?.section.classList.add('drop');
  }
  preview.lastElementChild.textContent = target ? (gesture.group ? (target.after ? 'After ' : 'Before ') : 'Move to ') + target.label : editorDrop(point) ? 'Open in active editor group' : '';
  const x = Math.max(4, Math.min(point.clientX + 12, innerWidth - preview.offsetWidth - 4));
  const y = point.clientY + preview.offsetHeight + 12 <= innerHeight ? point.clientY + 12 : Math.max(4, point.clientY - preview.offsetHeight - 8);
  preview.style.transform = 'translate(' + x + 'px,' + y + 'px)';
}
window.addEventListener('pointermove', (event) => {
  if (!gesture || gesture.pointer !== event.pointerId) return;
  if (!(event.buttons & 1)) { cancelMove(); return; }
  if (!gesture.ids) {
    if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 5) return;
    const moving = gesture.group ? rows().filter(r => r.hasAttribute('data-reorder') && r.dataset.id === gesture.id) :
      rows().filter((r) => r.dataset.movable && (selected.has(gesture.id) ? selected.has(r.dataset.id) : r.dataset.id === gesture.id));
    const source = moving.find((r) => r.dataset.id === gesture.id);
    if (!source) { gesture = undefined; return; }
    gesture.ids = moving.map((r) => r.dataset.id);
    gesture.origins = moving.map((r) => r.dataset.group || ':ungrouped');
    moving.forEach((r) => r.classList.add('moving'));
    preview.firstElementChild.textContent = source.querySelector('.label').textContent + (moving.length > 1 ? ' (+' + (moving.length - 1) + ')' : '');
    preview.hidden = false;
    tree.classList.add('dragging');
    if (!gesture.group && moving.length === 1) document.body.classList.add('editor-target');
    tree.setPointerCapture(event.pointerId);
  }
  event.preventDefault();
  const box = tree.getBoundingClientRect();
  if (event.clientY < box.top + 16) tree.scrollTop -= 14;
  if (event.clientY > box.bottom - 16) tree.scrollTop += 14;
  gesture.point = { clientX: event.clientX, clientY: event.clientY };
  showDestination(gesture.point);
});
function endMove(event) {
  if (!gesture || gesture.pointer !== event.pointerId) return;
  const { ids, group } = gesture;
  const open = event.type === 'pointerup' && editorDrop(event);
  const target = ids && event.type === 'pointerup' ? destination(event) : undefined;
  gesture = undefined;
  preview.hidden = true;
  document.body.classList.remove('drop-editor', 'editor-target');
  tree.classList.remove('dragging');
  tree.querySelectorAll('.moving').forEach((row) => row.classList.remove('moving'));
  tree.querySelector('[data-insert]')?.removeAttribute('data-insert');
  tree.querySelector('.drop')?.classList.remove('drop');
  if (!ids) return;
  suppressClick = true;
  if (tree.hasPointerCapture(event.pointerId)) tree.releasePointerCapture(event.pointerId);
  if (group) {
    if (target) api.postMessage({ type: 'reorderGroup', id: ids[0], target: target.group, after: target.after });
    return;
  }
  if (open) {
    const source = rows().find(row => row.dataset.movable && row.dataset.id === ids[0]);
    if (source) activate(source);
  } else if (target) api.postMessage({ type: 'move', ids, group: target.group });
}
function cancelMove() { if (gesture) endMove({ pointerId: gesture.pointer, type: 'cancel' }); }
window.addEventListener('blur', cancelMove);
window.addEventListener('keydown', (event) => { if (event.key === 'Escape' && gesture) cancelMove(); });
window.addEventListener('pointerup', endMove);
window.addEventListener('pointercancel', endMove);
tree.addEventListener('lostpointercapture', endMove);
const claudeDialog = document.getElementById('claude-dialog');
document.getElementById('claude-details').onclick = () => claudeDialog.showModal();
document.getElementById('close-claude').onclick = () => claudeDialog.close();
document.getElementById('refresh-claude').onclick = () => api.postMessage({ type: 'refreshClaudeUsage' });
const dialog = document.getElementById('usage-dialog');
const modelDialog = document.getElementById('model-dialog');
const modelChoice = document.getElementById('model-choice');
const effortChoice = document.getElementById('effort-choice');
const saveModel = document.getElementById('save-model');
const modelList = document.getElementById('model-list');
const modelChecks = document.getElementById('model-checks');
const modelMessage = document.getElementById('model-message');
let modelRequest = 0, modelOptions, modelDraft;
const refreshModels = document.getElementById('refresh-models');
refreshModels.onclick = () => {
  modelDraft ??= { current: modelChoice.value, effort: effortChoice.value,
    enabled: Array.from(modelChecks.querySelectorAll('input:checked'), box => box.value),
    known: new Set(modelOptions.models.map(m => m.id)) };
  refreshModels.disabled = saveModel.disabled = modelChoice.disabled = effortChoice.disabled = modelList.disabled = true;
  modelMessage.textContent = 'Checking available Codex models…';
  api.postMessage({ type: 'loadModels', refresh: true, request: ++modelRequest });
};
function updateEfforts() {
  const model = modelOptions.models.find((m) => m.id === modelChoice.value);
  effortChoice.replaceChildren(...model.efforts.map((value) => new Option(value, value)));
  const preferred = model.id === modelOptions.current && model.efforts.includes(modelOptions.effort) ? modelOptions.effort : model.defaultEffort;
  if (model.efforts.includes(preferred)) effortChoice.value = preferred;
  saveModel.disabled = !effortChoice.value;
}
modelChoice.onchange = updateEfforts;
function updateModelChoices(preferred) {
  const enabled = new Set(Array.from(modelChecks.querySelectorAll('input:checked'), (box) => box.value));
  const options = modelOptions.models.filter((m) => enabled.has(m.id));
  modelChoice.replaceChildren(...options.map((m) => new Option(m.label, m.id)));
  if (enabled.has(preferred)) modelChoice.value = preferred;
  for (const box of modelChecks.querySelectorAll('input')) box.disabled = box.checked && enabled.size === 1;
  updateEfforts();
}
modelChecks.onchange = () => {
  const effort = effortChoice.value, model = modelChoice.value;
  updateModelChoices(model);
  if (modelChoice.value === model) effortChoice.value = effort;
};
document.getElementById('cancel-model').onclick = () => modelDialog.close();
document.getElementById('model-form').onsubmit = (event) => {
  event.preventDefault();
  if (saveModel.disabled) return;
  refreshModels.disabled = saveModel.disabled = modelChoice.disabled = effortChoice.disabled = modelList.disabled = true;
  modelMessage.textContent = 'Saving…';
  api.postMessage({ type: 'saveModel', request: modelRequest, model: modelChoice.value, effort: effortChoice.value,
    enabled: Array.from(modelChecks.querySelectorAll('input:checked'), (box) => box.value) });
};
document.getElementById('close-usage').onclick = () => dialog.close();
document.getElementById('refresh-usage').onclick = () => api.postMessage({ type: 'refreshDetails' });
dialog.addEventListener('close', () => api.postMessage({ type: 'closeDetails' }));
dialog.addEventListener('click', (event) => {
  if (event.target.id === 'redeem-reset') api.postMessage({ type: 'redeemReset' });
});
document.addEventListener('click', (event) => {
  if (event.target.matches('.dismiss-reset')) {
    event.preventDefault();
    api.postMessage({ type: 'dismissReset', key: event.target.dataset.key });
    return;
  }
  if (editingTitle && !editingTitle.saving && !event.target.closest('.rename-editor, [data-action=rename]')) finishRename(false);
});

document.getElementById('startup-retry').onclick = () => api.postMessage({ type: 'retryStartup' });
const refreshTitleButton = document.createElement('button');
refreshTitleButton.type = 'button';
refreshTitleButton.dataset.action = 'refreshTabTitle';
refreshTitleButton.textContent = 'Refresh tab title';
let titleTarget;

function placeTitleRefresh() {
  const row = titleTarget && tree.querySelector('[data-kind="chat"][data-id="' + CSS.escape(titleTarget.id) + '"]');
  if (refreshTitleButton.parentElement === row) return;
  if (refreshTitleButton === document.activeElement) refreshTitleButton.parentElement.focus();
  if (row) row.querySelector('.meta').before(refreshTitleButton);
  else refreshTitleButton.remove();
}

let rowWrapQuery;
function applyRowLayout() {
  document.body.classList.toggle('stack-chat-rows', rowWrapQuery.matches);
}

window.addEventListener('message', ({ data }) => {
  if (data.type === 'openClaudeDetails' && !claudeDialog.open) claudeDialog.showModal();
  if (data.type === 'providers') {
    availability = data;
    moreTools.querySelector('[data-command=openOrchestrator]').hidden = !data.orchestrator;
    updateProviders();
    usage.hidden = !data.codex;
    if (!data.codex) {
      modelDialog.close();
      sectionDialog.close();
      dialog.close();
    }
    moreTools.querySelector('[data-command=modelDefaults]').hidden = !data.codex;
    moreTools.querySelector('[data-command=sectionSettings]').hidden = !data.codex;
    moreTools.querySelector('[data-command=syncClaudeGroups]').hidden = !data.claudeSync;
    document.getElementById('claude-usage').hidden = !data.claude;
    if (!data.claude && claudeDialog.open) claudeDialog.close();
    document.getElementById('claude-total').textContent = data.total;
    document.getElementById('claude-meters').innerHTML = data.html;
    document.getElementById('claude-limits').innerHTML = data.html;
    const account = document.getElementById('claude-account');
    account.textContent = data.account;
    account.setAttribute('aria-description', data.account);
    document.getElementById('claude-checked').textContent = data.status;
    document.getElementById('claude-status').textContent = data.html || data.checking ? data.status :
      data.noFolder ? 'Select Refresh to choose a folder Claude Code already trusts. This checks account limits without changing your chat list.' :
      'Claude Code did not report limits. Check /usage in a trusted local workspace or open usage online.';
    document.getElementById('refresh-claude').disabled = data.checking;
    const codex = document.querySelector('[data-command=new]');
    const claude = document.querySelector('[data-command=newClaude]');
    const dual = data.codex && data.claude;
    // Move the elements themselves so keyboard order follows the visual order.
    const claudeFirst = dual && data.claudeFirst;
    const pairs = [[codex, claude], [document.getElementById('usage'), document.getElementById('claude-usage')]];
    for (const [codexPart, claudePart] of pairs) {
      const swapped = !!(codexPart.compareDocumentPosition(claudePart) & Node.DOCUMENT_POSITION_PRECEDING);
      if (swapped !== claudeFirst) codexPart[claudeFirst ? 'before' : 'after'](claudePart);
    }
    document.body.classList.toggle('claude-first', claudeFirst);
    codex.hidden = !data.codex;
    claude.hidden = !data.claude;
    document.body.classList.toggle('dual', dual);
    const plus = codex.querySelector('svg').outerHTML;
    codex.innerHTML = plus + (dual ? data.codexMark : '');
    claude.innerHTML = plus + (dual ? data.claudeMark : '');
    codex.setAttribute('aria-label', dual ? 'New Codex chat' : 'New chat');
    moreTools.querySelector('[data-command=modelDefaults] span').textContent = dual ? 'Model configuration (Codex)' : 'Model configuration';
    return;
  }
  if (data.type === 'rowLayout') {
    rowWrapQuery?.removeEventListener('change', applyRowLayout);
    rowWrapQuery = window.matchMedia(data.width === 0 ? 'not all' : `(max-width: ${data.width}px)`);
    rowWrapQuery.addEventListener('change', applyRowLayout);
    applyRowLayout();
    return;
  }
  if (data.type === 'firstUse') {
    setup.hidden = !data.show;
    // A setting can change in another window while this form has unsaved edits.
    const fields = { codex: setupCodex, claude: setupClaude, emoji: setupEmoji,
      sections: setupSections, claudeGroups: setupClaudeGroups, orchestrator: setupOrchestrator };
    for (const [key, input] of Object.entries(fields)) {
      if (!lastSetup || data[key] !== lastSetup[key]) input.checked = data[key] === true;
    }
    lastSetup = data;
    updateProviders();
    setupOrchestrator.disabled = typeof data.orchestrator !== 'boolean';
    document.getElementById('setup-orchestrator-option').hidden = setupOrchestrator.disabled;
  }
  if (data.type === 'startup') {
    document.body.dataset.startup = data.phase;
    document.getElementById('startup-message').textContent = data.message || 'Loading workspace chats…';
    document.getElementById('startup-retry').hidden = data.phase !== 'error';
    return;
  }
  if (data.type === 'titleRefresh') {
    titleTarget = data.target;
    if (titleTarget) refreshTitleButton.setAttribute('aria-label',
      'Refresh tab title for ' + titleTarget.title + '. Copy any unsent draft before reopening.');
    placeTitleRefresh();
    return;
  }
  if (data.type === 'sectionSettings') {
    sectionName.value = data.name;
    sectionName.placeholder = data.fallback;
    sectionEnabled.checked = data.enabled;
    sectionPreview.dataset.group = data.group;
    sectionName.oninput();
    if (!sectionDialog.open) sectionDialog.showModal();
    sectionName.focus();
    return;
  }
  if (data.type === 'createGroup') return createGroup();
  if (data.type === 'beginRename') {
    beginRename(visibleRows().find((row) => row.dataset.id === data.id));
    return;
  }
  if (data.type === 'renameResult') {
    if (!editingTitle?.saving || editingTitle.row.dataset.id !== data.id) return;
    const input = editingTitle.input;
    if (data.error) {
      editingTitle.saving = input.readOnly = false;
      editingTitle.confirm.removeAttribute('aria-disabled');
      editingTitle.cancel.disabled = false;
      input.setCustomValidity(data.error);
      input.focus();
      input.reportValidity();
    } else finishRename(editingTitle.editor.contains(document.activeElement));
    return;
  }
  if (data.type === 'openModelDefaults') {
    modelDraft = undefined;
    refreshModels.disabled = true;
    modelChoice.replaceChildren(); effortChoice.replaceChildren(); modelChecks.replaceChildren();
    saveModel.disabled = modelChoice.disabled = effortChoice.disabled = true;
    modelMessage.textContent = 'Loading Codex models…';
    if (!modelDialog.open) modelDialog.showModal();
    api.postMessage({ type: 'loadModels', request: ++modelRequest });
    return;
  }
  if (data.type === 'modelOptions') {
    if (data.request !== modelRequest || !modelDialog.open) return;
    if (data.error && modelDraft) refreshModels.disabled = false;
    if (data.error || data.saved) { modelMessage.textContent = data.error || data.message; return; }
    const draft = modelDraft;
    modelDraft = undefined;
    if (draft && data.editable && data.models.some(m => m.id === draft.current)) {
      Object.assign(data, { current: draft.current, effort: draft.effort, enabled: draft.enabled });
    }
    refreshModels.disabled = !data.editable;
    const added = draft ? data.models.filter(model => !draft.known.has(model.id)) : [];
    if (added.length) data.models = [...added, ...data.models.filter(model => draft.known.has(model.id))];
    modelOptions = data;
    modelList.disabled = !data.editable;
    modelChecks.replaceChildren(...data.models.map((model) => {
      const label = document.createElement('label'), box = document.createElement('input');
      box.type = 'checkbox'; box.value = model.id; box.checked = data.enabled.includes(model.id);
      box.className = 'sidebar-checkbox';
      const caption = document.createElement('span');
      caption.textContent = model.label;
      label.append(box, caption);
      return label;
    }));
    modelChoice.disabled = effortChoice.disabled = false;
    updateModelChoices(data.current);
    modelMessage.textContent = data.editable ? 'Picker changes take effect after restart in local Codex clients that share these settings. Check all models to restore the standard catalog.' :
      'Your provider or custom catalog controls the model list.';
    if (draft && data.editable) {
      modelChecks.scrollTop = 0;
      modelMessage.textContent = added.length ? 'New models at the top: ' + added.map(model => model.label).join(', ') + '. Select the ones to show, then save.' :
        'No additional models in the local Codex catalog. Check the official Codex extension for updates if you expected another model.';
    }
    modelChoice.focus();
    return;
  }
  if (data.type === 'focusSearch') { focusSearch(); query.select(); return; }
  if (data.type === 'details') {
    if (!data.open) { if (dialog.open) dialog.close(); return; }
    const periodFocused = document.activeElement?.id === 'usage-period';
    const resetFocused = document.activeElement?.id === 'redeem-reset';
    const totals = dialog.querySelector('#monthly-totals');
    const list = totals?.querySelector('.activity-days');
    const totalsOpen = totals?.open;
    const scroll = list?.scrollTop || 0;
    const focused = totals?.contains(document.activeElement) ? (list === document.activeElement ? '.activity-days' : 'summary') : null;
    document.getElementById('usage-report').innerHTML = data.html;
    const nextTotals = dialog.querySelector('#monthly-totals');
    if (nextTotals && totals) {
      nextTotals.open = totalsOpen;
      nextTotals.querySelector('.activity-days').scrollTop = scroll;
      if (focused) nextTotals.querySelector(focused).focus({ preventScroll: true });
    }
    if (periodFocused) document.getElementById('usage-period')?.focus({ preventScroll: true });
    if (resetFocused) document.getElementById('redeem-reset')?.focus({ preventScroll: true });
    document.getElementById('refresh-usage').disabled = data.busy;
    if (!dialog.open) dialog.showModal();
    return;
  }
  if (data.type === 'chats') {
    if (editingTitle) { pendingChats = data; return; }
    updateChats(data);
  } else if (data.type === 'usage') {
    const warning = document.getElementById('reset-warning');
    const close = warning.nextElementSibling;
    warning.parentElement.hidden = !data.warning;
    close.dataset.key = data.warning?.key || '';
    close.title = 'Dismiss reset reminder';
    warning.textContent = data.warning?.label || '';
    if (data.warning) warning.setAttribute('aria-description', data.warning.description);
    else warning.removeAttribute('aria-description');
    const meters = document.getElementById('meters');
    const heldLink = meters.contains(document.activeElement);
    meters.innerHTML = data.html;
    if (heldLink) meters.querySelector('a')?.focus({ preventScroll: true });
    document.body.classList.toggle('top', data.top);
  }
});
function updateChats(data) {
    const state = data.history;
    historyState.hidden = !state;
    historyState.dataset.kind = state?.kind || '';
    const message = document.getElementById('history-message');
    if (message.textContent !== (state?.text || '')) message.textContent = state?.text || '';
    document.getElementById('history-hint').hidden = state?.kind !== 'empty';
    historyRetry.hidden = state?.kind !== 'error';
    tree.setAttribute('aria-busy', String(state?.kind === 'loading'));
    sortLabel.textContent = 'Sort chats (' + data.sortLabel + ')';
    archiveToggle.setAttribute('aria-checked', String(data.showArchived));
    const heldFocus = tree.contains(document.activeElement);
    const action = document.activeElement?.dataset.action;
    if (action) focusId = document.activeElement.closest('[data-id]').dataset.id;
    const scroll = tree.childElementCount ? tree.scrollTop : saved.scroll || 0;
    listHtml = data.html;
    tree.setAttribute('aria-label', data.title);
    const followEditor = data.activeChatId !== lastEditorChat;
    if (followEditor) revealEditorChat = data.activeChatId;
    if (data.autoArchive && !saved.groups && !autoArchiveSeen) collapsed.add(':archived');
    if (data.autoArchive) autoArchiveSeen = true;
    if (revealArchive && data.showArchived) collapsed.delete(':archived');
    renderList();
    let activeRow;
    if (followEditor) {
      lastEditorChat = data.activeChatId;
      selected.clear();
      anchor = focusId = data.activeChatId;
      if (focusId) {
        selected.add(focusId);
        activeRow = rows().find((r) => r.dataset.id === focusId);
        if (activeRow) collapsed.delete(activeRow.dataset.group);
      }
      paint();
    }
    if (heldFocus) {
      const row = tree.querySelector('[tabindex="0"]');
      row?.focus({ preventScroll: true });
      if (!followEditor && action && row?.dataset.id === focusId) row.querySelector('[data-action="' + action + '"]')?.focus({ preventScroll: true });
    }
    tree.scrollTop = scroll;
    if (followEditor) { activeRow?.scrollIntoView({ block: 'nearest' }); save(); }
    if (data.desktopArrival && !followEditor && !query.value.trim() && !gesture && !revealArchive) {
      const incoming = rows().find(row => row.dataset.id === data.desktopArrival);
      if (incoming) {
        if (collapsed.delete(incoming.dataset.group)) paint();
        incoming.scrollIntoView({ block: 'nearest' });
        save();
      }
    }
    if (revealArchive && data.showArchived) {
      revealArchive = false;
      const archive = tree.querySelector('[data-id=":archived"], [data-group=":archived"]');
      archive?.scrollIntoView({ block: 'nearest' });
      save();
    }
    if (gesture?.point) {
      rows().filter((row) => gesture.ids.includes(row.dataset.id)).forEach((row) => row.classList.add('moving'));
      showDestination(gesture.point);
    }
}
api.postMessage({ type: 'ready' });
