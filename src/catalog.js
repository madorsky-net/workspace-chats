'use strict';

const path = require('node:path');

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
  return {
    id: raw.id, cwd: raw.cwd, archived,
    title: plain(raw.name) || plain(raw.preview) || 'Untitled chat',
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
  approval: ['Waiting for approval', 'shield', 'list.warningForeground'],
  waiting: ['Waiting for you', 'question', 'list.warningForeground'],
  question: ['Question for you', 'question', 'list.warningForeground'],
  running: ['Running', 'sync~spin', 'progressBar.background'],
  recorded: ['Last seen running', 'history', 'descriptionForeground'],
  unseen: ['New reply', 'circle-filled', 'list.highlightForeground'],
  unread: ['Unread', 'circle-filled', 'list.highlightForeground'],
  finished: ['Finished', 'circle-small', 'descriptionForeground'],
  idle: ['Ready', 'circle-outline', 'descriptionForeground'],
  stopped: ['Interrupted', 'debug-stop', 'descriptionForeground'],
  failed: ['Failed', 'error', 'list.errorForeground'],
  unknown: ['Status unavailable', 'circle-dashed', 'descriptionForeground'],
  archived: ['Archived', 'archive', 'descriptionForeground'],
};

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

module.exports = { validId, pathKey, plain, workspaceChat, displayState, states, sortChats, usageRows, resetCountdown };
