'use strict';

const api = acquireVsCodeApi();
const tree = document.getElementById('chats');
const usage = document.getElementById('usage');
const preview = document.getElementById('drag-preview');
const saved = api.getState() || {};
const collapsed = new Set(saved.groups || []);
const selected = new Set(saved.selected || []);
let focusId = saved.focusId;
let anchor;
let gesture;
let suppressClick = false;
usage.open = saved.usageOpen !== false;

function save() {
  api.setState({ groups: [...collapsed], selected: [...selected], focusId, usageOpen: usage.open, scroll: tree.scrollTop });
}
usage.addEventListener('toggle', save);
const rows = () => [...tree.querySelectorAll('[role=treeitem]')];
function visibleRows() { return rows().filter((row) => !row.closest('[hidden]')); }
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
  else if (row.dataset.movable) api.postMessage({ type: 'open', id: row.dataset.id });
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
  if (suppressClick) { suppressClick = false; return; }
  const row = event.target.closest('[role=treeitem]');
  if (!row) return;
  select(row, event);
  if (!event.ctrlKey && !event.metaKey && !event.shiftKey) activate(row);
});
tree.addEventListener('contextmenu', (event) => {
  const row = event.target.closest('[role=treeitem]');
  if (row) focus(row);
});
tree.addEventListener('keydown', (event) => {
  const list = visibleRows();
  const row = event.target.closest('[role=treeitem]') || list[0];
  if (!row) return;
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
  const row = event.target.closest('[data-movable]');
  if (!row || event.button !== 0 || event.pointerType === 'touch') return;
  gesture = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, id: row.dataset.id };
});
function destination(event) {
  const element = document.elementFromPoint(event.clientX, event.clientY);
  if (!element || !tree.contains(element)) return;
  const row = element.closest('[role=treeitem]');
  const section = row?.closest('.chat-group') || (!row && tree.querySelector('[data-id=":ungrouped"]')?.closest('.chat-group'));
  const header = section?.firstElementChild;
  if (!header || header.dataset.id === ':archived' || gesture.origins?.every((group) => group === header.dataset.id)) return;
  return { section, group: header.dataset.id, label: header.querySelector('.label').textContent };
}
function showDestination(point) {
  const target = destination(point);
  const last = tree.querySelector('.drop');
  if (last !== target?.section) {
    last?.classList.remove('drop');
    target?.section.classList.add('drop');
  }
  preview.lastElementChild.textContent = target ? 'Move to ' + target.label : '';
  const x = Math.max(4, Math.min(point.clientX + 12, innerWidth - preview.offsetWidth - 4));
  const y = point.clientY + preview.offsetHeight + 12 <= innerHeight ? point.clientY + 12 : Math.max(4, point.clientY - preview.offsetHeight - 8);
  preview.style.transform = 'translate(' + x + 'px,' + y + 'px)';
}
window.addEventListener('pointermove', (event) => {
  if (!gesture || gesture.pointer !== event.pointerId) return;
  if (!gesture.ids) {
    if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < 5) return;
    const moving = rows().filter((r) => r.dataset.movable && (selected.has(gesture.id) ? selected.has(r.dataset.id) : r.dataset.id === gesture.id));
    const source = moving.find((r) => r.dataset.id === gesture.id);
    if (!source) { gesture = undefined; return; }
    gesture.ids = moving.map((r) => r.dataset.id);
    gesture.origins = moving.map((r) => r.dataset.group || ':ungrouped');
    moving.forEach((r) => r.classList.add('moving'));
    preview.firstElementChild.textContent = source.querySelector('.label').textContent + (moving.length > 1 ? ' (+' + (moving.length - 1) + ')' : '');
    preview.hidden = false;
    tree.classList.add('dragging');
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
  const ids = gesture.ids;
  const target = ids && event.type === 'pointerup' ? destination(event) : undefined;
  gesture = undefined;
  preview.hidden = true;
  tree.classList.remove('dragging');
  tree.querySelectorAll('.moving').forEach((row) => row.classList.remove('moving'));
  tree.querySelector('.drop')?.classList.remove('drop');
  if (!ids) return;
  suppressClick = true;
  if (tree.hasPointerCapture(event.pointerId)) tree.releasePointerCapture(event.pointerId);
  if (target) api.postMessage({ type: 'move', ids, group: target.group });
}
function cancelMove() { if (gesture) endMove({ pointerId: gesture.pointer, type: 'cancel' }); }
window.addEventListener('blur', cancelMove);
window.addEventListener('keydown', (event) => { if (event.key === 'Escape' && gesture) cancelMove(); });
window.addEventListener('pointerup', endMove);
window.addEventListener('pointercancel', endMove);
tree.addEventListener('lostpointercapture', endMove);
const dialog = document.getElementById('usage-dialog');
document.getElementById('close-usage').onclick = () => dialog.close();
document.getElementById('refresh-usage').onclick = () => api.postMessage({ type: 'refreshDetails' });
dialog.addEventListener('close', () => api.postMessage({ type: 'closeDetails' }));
dialog.addEventListener('click', (event) => {
  if (event.target.id === 'redeem-reset') api.postMessage({ type: 'redeemReset' });
});
window.addEventListener('message', ({ data }) => {
  if (data.type === 'details') {
    if (!data.open) { if (dialog.open) dialog.close(); return; }
    document.getElementById('usage-report').innerHTML = data.html;
    document.getElementById('refresh-usage').disabled = data.busy;
    if (!dialog.open) dialog.showModal();
    return;
  }
  if (data.type === 'chats') {
    const heldFocus = tree.contains(document.activeElement);
    const scroll = tree.childElementCount ? tree.scrollTop : saved.scroll || 0;
    tree.innerHTML = data.html;
    tree.setAttribute('aria-label', data.title);
    paint();
    if (heldFocus) tree.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
    tree.scrollTop = scroll;
    if (gesture?.point) {
      rows().filter((row) => gesture.ids.includes(row.dataset.id)).forEach((row) => row.classList.add('moving'));
      showDestination(gesture.point);
    }
  } else if (data.type === 'usage') {
    const meters = document.getElementById('meters');
    const heldLink = meters.contains(document.activeElement);
    meters.innerHTML = data.html;
    if (heldLink) meters.querySelector('a')?.focus({ preventScroll: true });
    document.body.classList.toggle('top', data.top);
  }
});
api.postMessage({ type: 'ready' });
