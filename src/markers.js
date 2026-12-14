'use strict';

const vscode = require('vscode');

// The chat list and the key share these original 16 px images. Empty images
// reserve the same icon column for closed sessions without painting a marker.
function markerImages(modern, light, highContrast) {
  const unread = modern && light ? '#c6613f' : '#d97757';
  const working = modern ? unread : '#89d185';
  const waiting = modern ? (light ? '#246bdd' : '#609dff') : '#3b82f6';
  const idle = !modern || highContrast ? (light ? '#717171' : '#8c8c8c') : (light ? '#606060' : '#9a9a9b');
  const circle = (x, y, radius, color, opacity = 1) =>
    `<circle cx="${x}" cy="${y}" r="${radius}" fill="${color}" opacity="${opacity}"/>`;
  const dot = (radius, color, opacity) => circle(8, 8, radius, color, opacity);
  const ring = (radius, width, color) =>
    `<circle cx="8" cy="8" r="${radius}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  const outsideWork = Array.from({ length: 6 }, (_, i) => {
    const angle = (i + 0.5) * Math.PI / 3;
    return circle((8 + 4 * Math.cos(angle)).toFixed(2), (8 + 4 * Math.sin(angle)).toFixed(2), 1.2, working);
  }).join('');
  const halo = highContrast ? ring(6, 1, waiting) : dot(6.5, waiting, 0.35);
  return {
    open: dot(modern ? 3 : 4, idle, modern ? 0.9 : 0.4), closed: '', unread: dot(4, unread),
    working: modern ? circle(3.3, 8, 1.2, working) + dot(2.5, working) + circle(12.7, 8, 1.2, working) : dot(4, working),
    waiting: (modern ? halo : '') + dot(4, waiting),
    workingElsewhere: modern ? outsideWork : ring(3, 2, working), waitingElsewhere: ring(3, 2, waiting),
  };
}

function loadMarkers() {
  // Anthropic's newLook option is user-scoped. Claude is optional.
  const option = vscode.workspace.getConfiguration('claudeCode').inspect('newLook');
  const modern = option?.globalValue ?? option?.defaultValue ?? true;
  const kind = vscode.window.activeColorTheme.kind;
  const light = kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
  const highContrast = kind === vscode.ColorThemeKind.HighContrast || kind === vscode.ColorThemeKind.HighContrastLight;
  const images = markerImages(modern, light, highContrast);
  const icons = {};
  for (const [name, drawing] of Object.entries(images)) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">' + drawing + '</svg>';
    icons[name] = vscode.Uri.parse('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
  }
  return icons;
}

const key = [
  ['open', 'Open', 'An open, idle chat in this VS Code window.'],
  ['closed', 'Closed', 'A read chat with no open session tab here. Its marker space is empty.'],
  ['working', 'Working', 'The provider is working on the current turn.'],
  ['waiting', 'Needs input', 'Open the chat to answer a question or review a permission request.'],
  ['unread', 'Unread', 'A finished result needs reading, or the chat was manually marked unread.'],
  ['workingElsewhere', 'Working outside a listed tab', 'The provider reports activity without an identified session tab here.'],
  ['waitingElsewhere', 'Needs input outside a listed tab', 'The live chat is waiting for input outside an identified session tab here.'],
];

function showStatusKey(icons) {
  return vscode.window.showQuickPick(key.map(([mark, label, detail]) => ({ label, detail, iconPath: icons[mark] })),
    { title: 'Chat Status Key', placeHolder: 'Find a chat status', matchOnDetail: true });
}

module.exports = { loadMarkers, markerImages, showStatusKey };
