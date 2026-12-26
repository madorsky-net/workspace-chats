'use strict';

// Run in separate processes like VS Code extension hosts. No Codex connection.
const { availableReset } = require('../src/usageDetails');
const { useReset } = require('../src/autoReset');

process.once('message', async ({ dir, limits }) => {
  const credit = availableReset(limits);
  const client = {
    usage: async () => limits,
    consumeReset: async (id, key) => {
      process.send({ id, key });
      throw new Error('Simulate a lost response after submission');
    },
  };
  const result = await useReset({ client, dir, accountId: limits.accountId, credit,
    automatic: true, enabled: () => true, current: () => true });
  process.send({ notice: result.notice, skipped: !!result.skipped });
  process.disconnect();
});
process.send('ready');
