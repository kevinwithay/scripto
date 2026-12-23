/**
 * Two browsers sharing one sync key, against the real API code and schema with
 * an in-memory database. Every request is answered here; the deployed site is
 * never contacted.
 */
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import { onRequest } from '../functions/api/[[path]].js';

const url = process.env.SCRIPTO_URL || 'http://localhost:4173';
const exe = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
const prepare = (sql) => {
  let args = [];
  const statement = {
    bind: (...values) => ((args = values), statement),
    run: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async () => db.prepare(sql).get(...args) ?? null,
  };
  return statement;
};
const env = { DB: { prepare, batch: (list) => Promise.all(list.map((s) => s.run())) } };

const browser = await chromium.launch({ executablePath: exe, headless: true });
let failures = 0;
const check = (name, ok, extra) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${JSON.stringify(extra)}`}`);
};

async function device() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => localStorage.setItem('scripto.cloud.key', 'local-qa-key'));
  await context.route('https://scripto-app.pages.dev/**', async (route) => {
    const request = route.request();
    const response = await onRequest({
      env,
      request: new Request(request.url(), {
        method: request.method(),
        headers: request.headers(),
        body: request.method() === 'POST' ? request.postData() : undefined,
      }),
    });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => check('No page errors', false, e.message));
  // Lets the test move time on without waiting for the refresh limits.
  await page.clock.install();
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.project-card');
  return page;
}
const open = async (page) => {
  await page.locator('.project-card').first().click();
  await page.waitForSelector('.script-input');
};
const typeAtEnd = async (page, text) => {
  await page.locator('.script-input').last().click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
  await page.clock.runFor(1500);
  await page.waitForFunction(() => document.querySelector('.save-status')?.textContent.includes('Saved'));
};
const lastLine = (page) => page.locator('.script-input').last().inputValue();
const comeBack = async (page, seconds) => {
  await page.clock.runFor(seconds * 1000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(500);
};

const a = await device();
const b = await device();
await open(a);
await open(b);

await typeAtEnd(a, ' ONE');
await comeBack(b, 60);
check('Returning to an open script shows the other device’s edit', (await lastLine(b)).endsWith(' ONE'), await lastLine(b));

await typeAtEnd(b, ' TWO');
await a.clock.runFor(200_000);
await typeAtEnd(a, ' THREE');
check('A stale copy keeps the words just typed', (await lastLine(a)).endsWith(' ONE THREE'), await lastLine(a));
await a.click('.topbar-back');
await a.waitForSelector('.project-card');
const titles = await a.locator('.project-card').allInnerTexts();
check('The overwritten version is kept as a copy', titles.filter((t) => t.includes('conflicted copy')).length === 1, titles);

await browser.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
