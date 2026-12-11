'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const digest = (body) => createHash('sha256').update(body).digest('hex');

function catalogDir() {
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'codex-chats-catalogs');
}

async function managedCatalog(file) {
  if (typeof file !== 'string' || path.relative(catalogDir(), file) !== path.basename(file) ||
      !/^[a-f0-9]{64}\.json$/.test(path.basename(file))) return;
  const body = await fs.readFile(file, 'utf8');
  if (path.basename(file) !== digest(body) + '.json') throw new Error('The saved model catalog has changed on disk.');
  const catalog = JSON.parse(body);
  if (!Array.isArray(catalog.models) || !Array.isArray(catalog.codexChatsAvailable)) throw new Error('Invalid Workspace Chats model catalog.');
  return catalog;
}

async function discoverModels(executable, env, previous) {
  const { stdout } = await exec(executable, ['debug', 'models', '--bundled'], {
    cwd: path.dirname(executable), env, windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024,
  });
  const bundled = JSON.parse(stdout).models;
  let cached = [];
  try {
    cached = JSON.parse(await fs.readFile(path.join(path.dirname(catalogDir()), 'models_cache.json'), 'utf8')).models;
  } catch (error) { if (error.code !== 'ENOENT') throw new Error('Could not read the Codex model cache. Try refreshing again.'); }
  if (!Array.isArray(bundled) || !Array.isArray(cached)) throw new Error('Codex returned an invalid model catalog. Try refreshing again.');
  const known = new Set(previous.codexChatsAvailable);
  const candidates = new Map([...bundled, ...cached].map(m => [m.slug, m]));
  const added = [...candidates.values()].filter(m => !known.has(m.slug) && m.visibility === 'list');
  const models = new Map(previous.models.map(m => [m.slug, m]));
  for (const model of added) models.set(model.slug, model);
  return { added, catalog: { ...previous, models: [...models.values()], codexChatsAvailable: [...known, ...added.map(m => m.slug)] } };
}

async function writeSelection(executable, env, previous, available, selected) {
  if (selected.length === available.length) return null;
  let catalog = previous;
  if (!catalog) {
    let stdout;
    try {
      ({ stdout } = await exec(executable, ['debug', 'models'], { cwd: path.dirname(executable), env,
        windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024 }));
    } catch { throw new Error('Codex could not export the current model catalog.'); }
    catalog = JSON.parse(stdout);
  }
  const listed = new Set(catalog.models.filter((m) => m.visibility === 'list' || previous?.codexChatsAvailable.includes(m.slug)).map((m) => m.slug));
  if (available.some((id) => !listed.has(id))) throw new Error('The catalog changed. Reopen Model configuration and try again.');
  const enabled = new Set(selected);
  const models = catalog.models.map((m) => listed.has(m.slug) ? { ...m, visibility: enabled.has(m.slug) ? 'list' : 'hide' } : m);
  const body = JSON.stringify({ ...catalog, models, codexChatsAvailable: available });
  const dir = catalogDir(), file = path.join(dir, digest(body) + '.json');
  // An atomic config write can only point at a complete catalog. Concurrent edits use distinct content-addressed paths.
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, randomUUID() + '.tmp');
  try {
    await fs.writeFile(temp, body, { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
  return file;
}

module.exports = { managedCatalog, writeSelection, discoverModels };
