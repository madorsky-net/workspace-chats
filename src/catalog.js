'use strict';

const path = require('node:path');
const { openingTitle } = require('./titleEmoji');
const { topicTitle } = require('./topicTitle');
const compactTokens = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

const validId = (id) => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

function pathKey(value, platform = process.platform) {
  if (!value || typeof value !== 'string') return '';
  if (platform === 'win32') {
    const local = value.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
    if (!path.win32.isAbsolute(local)) return '';
    return path.win32.normalize(local).replace(/\\+$/, '').toLowerCase();
  }
  if (!path.posix.isAbsolute(value)) return '';
  return path.posix.normalize(value).replace(/(.)\/+$/, '$1');
}

function plain(value, limit = 180) {
  return typeof value === 'string'
    ? Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
      .replace(/\s+/g, ' ').trim()).slice(0, limit).join('')
    : '';
}

function workspaceChat(raw, receipt, roots, archived) {
  if (!validId(raw?.id) || !roots.has(pathKey(raw.cwd))) return undefined;
  const groupedDraft = raw.originator === 'workspace_chats';
  const topic = plain(raw.preview, groupedDraft ? 2000 : 400);
  const previewTitle = groupedDraft && !raw.name ? topicTitle(topic) : openingTitle(topic, 54);
  return {
    id: raw.id, cwd: raw.cwd, archived, sectionId: raw.section?.id ?? null,
    savedName: raw.name, topic, groupedDraft, previewTitle,
    title: plain(raw.name) || previewTitle || 'Untitled chat',
    updated: raw.recencyAt ?? raw.updatedAt ?? raw.createdAt ?? 0,
    created: raw.createdAt ?? 0, status: raw.status?.type ?? 'notLoaded',
    flags: raw.status?.activeFlags ?? [], receipt,
  };
}

function displayState(chat, observation, seen) {
  const active = chat.status === 'active';
  const storedActive = observation?.status === 'inProgress' && observation.owner !== 'gone';
  if (chat.archived) return 'archived';
  if (active && chat.flags.includes('waitingOnApproval')) return 'approval';
  if (active && chat.flags.includes('waitingOnUserInput')) return 'waiting';
  if (observation?.pendingQuestion && (active || storedActive || observation.status === 'completed')) return 'question';
  if (active || storedActive && observation.owner === 'present') return 'running';
  if (storedActive) return 'recorded';
  if (chat.status === 'systemError' || observation?.status === 'failed') return 'failed';
  if (observation?.status === 'interrupted' || observation?.status === 'inProgress' && observation.owner === 'gone') return 'stopped';
  if (chat.receipt?.firstUnread?.type === 'turn') return 'unseen';
  if (chat.receipt?.firstUnread?.type === 'threadStart') return 'unread';
  if (observation?.status === 'completed') {
    if (!chat.receipt && seen && observation.turnId && seen !== observation.turnId) return 'unseen';
    return 'finished';
  }
  return chat.status === 'idle' ? 'idle' : 'unknown';
}

const states = {
  unseen: { mark: 'unread', detail: 'Codex finished a reply you haven’t read yet.' },
  unread: { mark: 'unread', detail: 'The chat was manually marked unread.' },
  running: { mark: 'working', detail: 'Codex is working on the current turn.' },
  waiting: { mark: 'waiting', detail: 'Codex is waiting for your input to continue.' },
  question: { mark: 'waiting', detail: 'Codex asked a question and has no recorded reply from you yet.' },
  approval: { mark: 'waiting', detail: 'Open the chat to review a permission request.' },
  finished: { detail: 'The latest turn finished.' },
  idle: { detail: 'Codex reports that the chat is idle.' },
  stopped: { detail: 'The last turn stopped before finishing.' },
  failed: { detail: 'Codex reported an error. Open the chat for details.' },
  recorded: { detail: 'The last saved turn was working. Its current activity is unknown.' },
  unknown: { detail: 'Codex has not supplied a turn status.' },
  archived: { detail: 'The chat is in the Codex archive.' },
};

const markerLabels = {
  open: 'Open', closed: 'Closed', working: 'Working', waiting: 'Needs input', unread: 'Unread',
  workingElsewhere: 'Working', waitingElsewhere: 'Needs input',
};

function sessionStatus(row, open) {
  const state = states[row.display] ?? states.unknown;
  let mark = state.mark;
  if (!mark && row.receipt?.firstUnread) mark = 'unread';
  if (!mark) mark = open ? 'open' : 'closed';
  // A Claude process record confirms work, but cannot identify its VS Code window.
  // A temporary or abbreviated tab title is not evidence of a different window.
  if (row.provider === 'Claude' && (mark === 'working' || mark === 'waiting')) {
    return { mark, label: markerLabels[mark], location: open ? 'Open in this window' : 'Active Claude session', detail: state.detail };
  }
  if (!open && (mark === 'waiting' || mark === 'working') && row.observation?.owner === 'present') mark += 'Elsewhere';
  return { mark, label: markerLabels[mark], location: open ? 'Open in this window' : 'Closed in this window', detail: state.detail };
}

const sortOptions = [
  { label: 'Last updated', sort: 'updated' },
  { label: 'Date created', sort: 'created' },
  { label: 'Title', sort: 'title' },
];

function sortChats(chats, preferences) {
  return chats.slice().sort((a, b) =>
    Number(preferences.pins.includes(b.id)) - Number(preferences.pins.includes(a.id)) ||
    (preferences.sort === 'title' ? a.title.localeCompare(b.title) :
      preferences.sort === 'created' ? b.created - a.created : b.updated - a.updated) ||
    a.id.localeCompare(b.id));
}

function resetCountdown(timestamp, now = Date.now()) {
  const minutes = Math.max(0, Math.ceil((timestamp - now) / 60000));
  if (!minutes) return 'Reset due';
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return 'in ' + days + 'd ' + hours % 24 + 'h';
  return 'in ' + (hours ? hours + 'h ' : '') + minutes % 60 + 'm';
}

function usageRows(response) {
  const limits = response?.rateLimitsByLimitId?.codex ?? response?.rateLimits;
  const windows = [limits?.primary, limits?.secondary].filter((w) => w && Number.isFinite(w.usedPercent));
  return windows.map((w) => {
    const minutes = w.windowDurationMins;
    const label = minutes === 10080 ? 'Weekly' : minutes === 300 ? '5-hour' :
      Number.isInteger(minutes) && minutes > 0 ? (minutes % 1440 === 0 ? (minutes / 1440) + '-day' :
        minutes % 60 === 0 ? (minutes / 60) + '-hour' : minutes + '-minute') : 'Usage window';
    const percent = Math.max(0, Math.min(100, w.usedPercent));
    const date = w.resetsAt > 0 ? new Date(w.resetsAt * 1000) : null;
    return { label: label + ' limit', resetAt: date && Number.isFinite(+date) ? +date : undefined, percent };
  });
}

module.exports = { validId, pathKey, plain, workspaceChat, displayState, sessionStatus, sortOptions, sortChats, usageRows, resetCountdown, compactTokens };
