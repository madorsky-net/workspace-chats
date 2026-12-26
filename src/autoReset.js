'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { availableReset } = require('./usageDetails');

const windowSeconds = 10 * 60;

function resetDelay(credit, now = Date.now()) {
  const left = credit?.expiresAt * 1000 - now;
  if (Number.isSafeInteger(credit?.expiresAt) && left > 0) return Math.max(0, left - windowSeconds * 1000);
}

const digest = value => createHash('sha256').update(value).digest('hex');

// The INSERT is the election across extension hosts. Commit before sending,
// even if the host crashes or Codex times out. Never unlock on an uncertain
// result. Compare deadlines, not clock buckets, so an overlap stays blocked
// after the first credit disappears from the account and after a restart.
function claimReset(dir, accountId, credit) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dir, 'reset-attempts.sqlite'), { allowExtension: false });
  try {
    db.exec(`PRAGMA busy_timeout=500;
      PRAGMA trusted_schema=OFF;
      CREATE TABLE IF NOT EXISTS attempts(
        account TEXT NOT NULL, credit TEXT NOT NULL, expiry INTEGER NOT NULL,
        PRIMARY KEY(account, credit)
      )`);
    const account = digest(accountId);
    const result = db.prepare(`INSERT INTO attempts(account, credit, expiry)
      SELECT ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM attempts WHERE account = ? AND expiry > ?
      ) ON CONFLICT(account, credit) DO NOTHING`)
      .run(account, digest(credit.id), credit.expiresAt, account, credit.expiresAt - windowSeconds);
    return result.changes === 1;
  } finally { db.close(); }
}

const outcomes = {
  reset: 'Reset applied.', nothingToReset: 'There are no eligible limits to reset.',
  noCredit: 'No reset credit is available.', alreadyRedeemed: 'This reset credit was already used.',
};

// Manual confirmation and automatic timers both refer to an exact credit.
// A later report must never silently substitute another one.
async function useReset({ client, accountId, credit, dir, automatic, enabled, current }) {
  const changed = 'Available resets changed. Review the updated balance.';
  let fresh;
  try { fresh = await client.usage(); }
  catch { return { unverified: true, notice: 'Could not verify this reset. Check usage online.' }; }
  if (!current() || automatic && !enabled()) return;
  const selected = availableReset(fresh);
  if (!credit?.id || fresh?.accountId !== accountId || selected?.id !== credit.id ||
      selected.expiresAt !== credit.expiresAt || selected.title !== credit.title) return { skipped: true, notice: changed };
  const due = resetDelay(selected) === 0;
  if (automatic && !due) return;
  if (due && (automatic || enabled())) {
    try {
      if (!claimReset(dir, accountId, selected)) {
        return { skipped: true, notice: 'A reset was already attempted for this period. Check usage online.' };
      }
    } catch {
      return { unverified: true, notice: 'Could not coordinate reset attempts across windows. No request was sent.' };
    }
  }
  // A contended database may have taken us past the deadline.
  if (!current() || automatic && !enabled() || due && resetDelay(selected) !== 0) return;
  try {
    const result = await client.consumeReset(selected.id, randomUUID());
    if (Object.hasOwn(outcomes, result?.outcome)) {
      return { applied: result.outcome === 'reset', notice: outcomes[result.outcome] };
    }
  } catch { /* The server may already have used this credit. */ }
  return { notice: 'The reset result could not be confirmed. Check usage online before trying again.' };
}

module.exports = { claimReset, resetDelay, useReset };
