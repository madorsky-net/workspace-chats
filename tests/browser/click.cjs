'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

// Only the latest editor on each OS needs a full browser. Older editor jobs
// exercise the identical packaged service and handoff directly over HTTP.
exports.click = async (url, token, row) => {
  const browser = await chromium.launch(process.env.CHROMIUM
    ? { executablePath: process.env.CHROMIUM } : { channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(url + '/#' + token);
    const chat = page.locator('[data-focus="chat:' + row.key + '"]');
    await chat.waitFor({ timeout: 15000 });
    assert.equal(page.url(), url + '/');
    assert.ok(await page.locator('.brand img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
    const opened = page.waitForResponse(res => res.url() === url + '/api/open', { timeout: 65000 });
    const [response] = await Promise.all([opened, chat.click()]);
    assert.deepEqual(response.request().postDataJSON(), { key: row.key });
    const result = await response.json();
    assert.deepEqual(errors, []);
    console.log('Chromium selected the neighboring workspace in the packaged dashboard.');
    return result;
  } finally { await browser.close(); }
};
