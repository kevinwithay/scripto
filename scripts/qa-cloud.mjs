/**
 * End-to-end QA for Scripto cloud autosave on the deployed Cloudflare app.
 *
 *   node scripts/qa-cloud.mjs
 *   SCRIPTO_URL=http://localhost:4178 node scripts/qa-cloud.mjs
 *
 * Simulates two separate devices (fresh browser contexts) sharing one sync
 * key: connect, autosave, pick up on the other device, delete propagation,
 * and an offline edit that flushes when the connection returns.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const URL = process.env.SCRIPTO_URL || 'https://scripto-app.pages.dev';
const OUT = '/tmp/scripto-cloud-qa';
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const key = `qa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const title = `Cloud QA ${Date.now().toString(36)}`;
const browser = await chromium.launch({ executablePath: exe, headless: true });
const errors = [];
const results = [];

function wire(page, label) {
  page.on('pageerror', (e) => errors.push(`[${label}] PAGEERROR ${e.message}`));
  page.on('console', (m) => {
    // Offline autosave QA intentionally cuts the network; Chrome logs those fetch failures.
    if (m.type() === 'error' && !m.text().includes('ERR_INTERNET_DISCONNECTED')) {
      errors.push(`[${label}] CONSOLE ${m.text()}`);
    }
  });
}

function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function apiLibrary(k) {
  const response = await fetch(`${URL}/api/library`, { headers: { Authorization: `Bearer ${k}` } });
  if (!response.ok) throw new Error(`library ${response.status}`);
  return response.json();
}

async function waitSaved(page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('.save-status');
      return el && el.textContent.includes('Saved');
    },
    { timeout: 12000 },
  );
}

async function connectCloud(page, k) {
  await page.click('.sidebar-foot .side-action:has-text("Cloud sync")');
  await page.waitForSelector('.settings-modal');
  await page.fill('[data-testid="sync-key-input"]', k);
  await page.click('[data-testid="sync-connect"]');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="sync-state"]')?.textContent?.includes('On'),
    { timeout: 20000 },
  );
  await page.screenshot({ path: `${OUT}/${page._label}-settings-sync.png` });
  await page.click('.settings-head .icon-btn');
  await page.waitForSelector('.settings-modal', { state: 'detached' });
}

async function newScript(page, name, lines) {
  await page.click('.sidebar-new');
  await page.waitForSelector('.new-script-modal');
  await page.fill('.new-script-modal .title-input', name);
  await page.click('.new-script-modal button[type=submit]');
  await page.waitForSelector('.script-input');
  const first = page.locator('.script-input').nth(0);
  await first.click();
  for (const [index, line] of lines.entries()) {
    if (index > 0) await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
  await waitSaved(page);
}

try {
  /* ---------------------------------------------------------- device 1 */
  const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const a = await ctxA.newPage();
  a._label = 'a';
  wire(a, 'device-a');
  await a.goto(URL, { waitUntil: 'networkidle' });
  await a.waitForSelector('.continue-card');
  check('Fresh visit seeds the sample script', (await a.locator('.project-card').count()) >= 1);
  check(
    'Fresh browser says it is stored in this browser',
    (await a.locator('.sidebar-meta').innerText()).includes('Stored in this browser'),
    await a.locator('.sidebar-meta').innerText(),
  );

  await connectCloud(a, key);
  await a.waitForFunction(() => document.querySelector('.sidebar-meta')?.textContent?.includes('Synced to your cloud'), {
    timeout: 10000,
  });
  check('Sidebar reports cloud sync after connecting', true);

  let lib = await apiLibrary(key);
  check('Sample script reached the cloud on connect', lib.initialized === true && lib.projects.length >= 1, `${lib.projects.length} projects`);

  await newScript(a, title, ['int. rooftop - night', 'Rain taps on the tin roof.']);
  await a.waitForTimeout(400);
  lib = await apiLibrary(key);
  const pushed = lib.projects.find((p) => p.title === title);
  check('Autosave wrote the new script to the cloud', Boolean(pushed));
  check(
    'Cloud copy has the typed scene heading and action',
    Boolean(pushed) && pushed.blocks.some((b) => b.text.toLowerCase().includes('rooftop')) && pushed.blocks.some((b) => b.text.includes('tin roof')),
  );
  await a.screenshot({ path: `${OUT}/a-editor.png` });

  /* ---------------------------------------------------------- device 2 */
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const b = await ctxB.newPage();
  b._label = 'b';
  wire(b, 'device-b');
  await b.goto(URL, { waitUntil: 'networkidle' });
  await b.waitForSelector('.continue-card');
  await b.screenshot({ path: `${OUT}/b-before-connect.png` });
  await connectCloud(b, key);
  await b.waitForSelector('.project-card');
  await b.waitForFunction((name) => document.body.innerText.includes(name), title, { timeout: 10000 });
  const cardsB = await b.locator('.project-card').allInnerTexts();
  check('Second device picks up the script after connecting the same key', cardsB.some((t) => t.includes(title)));
  await b.screenshot({ path: `${OUT}/b-library.png` });

  await b.locator('.project-card', { hasText: title }).first().click();
  await b.waitForSelector('.script-input');
  await b.waitForFunction(() => {
    const values = Array.from(document.querySelectorAll('.script-input')).map((el) => el.value);
    return values.some((v) => v.includes('tin roof'));
  });
  check('Script text arrived intact on the second device', true);

  // Edit on device 2 and wait for autosave.
  const lastInput = b.locator('.script-input').last();
  await lastInput.click();
  await b.keyboard.press('End');
  await b.keyboard.type(' Edited on device two.');
  await waitSaved(b);
  await b.waitForTimeout(500);
  lib = await apiLibrary(key);
  const edited = lib.projects.find((p) => p.title === title);
  check(
    'Edit on device two reaches the cloud',
    Boolean(edited) && edited.blocks.some((blk) => blk.text.includes('Edited on device two')),
  );

  /* ------------------------------------- device 1 reloads the edit */
  await a.reload({ waitUntil: 'networkidle' });
  await a.waitForSelector('.project-card');
  await a.locator('.project-card', { hasText: title }).first().click();
  await a.waitForSelector('.script-input');
  await a.waitForFunction(() => {
    const values = Array.from(document.querySelectorAll('.script-input')).map((el) => el.value);
    return values.some((v) => v.includes('Edited on device two'));
  });
  check('Device one sees the edit after reload', true);

  /* ------------------------------------- delete propagates */
  await b.click('.topbar-back');
  await b.waitForSelector('.project-card');
  await b.locator('.project-card', { hasText: title }).first().locator('.card-menu-btn').click();
  await b.waitForSelector('.project-menu');
  await b.click('.project-menu button.danger');
  await b.waitForSelector('.confirm-modal');
  await b.click('.confirm-modal .btn-danger');
  await b.waitForTimeout(800);
  lib = await apiLibrary(key);
  check('Delete on device two leaves a tombstone in the cloud', !lib.projects.some((p) => p.title === title) && lib.deleted.some((d) => d.deletedAt));

  await a.reload({ waitUntil: 'networkidle' });
  await a.waitForSelector('.project-card');
  await a.waitForTimeout(500);
  const cardsA = await a.locator('.project-card').allInnerTexts();
  check('Deleted script disappears on device one after reload', !cardsA.some((t) => t.includes(title)));

  /* ------------------------------------- offline edit + queue flush */
  await ctxA.setOffline(true);
  const offlineTitle = `${title} offline`;
  await newScript(a, offlineTitle, ['ext. pier - dawn', 'Gulls circle the pilings.']);
  check('Offline edit still reports Saved (kept in browser)', true);
  lib = await apiLibrary(key);
  check('Offline script is not in the cloud yet', !lib.projects.some((p) => p.title === offlineTitle));
  await ctxA.setOffline(false);
  await a.evaluate(() => window.dispatchEvent(new Event('online')));
  let flushed = false;
  for (let i = 0; i < 12; i += 1) {
    await a.waitForTimeout(1000);
    lib = await apiLibrary(key);
    if (lib.projects.some((p) => p.title === offlineTitle)) {
      flushed = true;
      break;
    }
  }
  check('Queued offline script flushes to the cloud when back online', flushed);

  /* ------------------------------------- wrong key rejected */
  const ctxBad = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const bad = await ctxBad.newPage();
  bad._label = 'bad';
  wire(bad, 'bad-key');
  await bad.goto(URL, { waitUntil: 'networkidle' });
  await bad.waitForSelector('.continue-card');
  await bad.click('.sidebar-foot .side-action:has-text("Cloud sync")');
  await bad.waitForSelector('.settings-modal');
  await bad.fill('[data-testid="sync-key-input"]', 'short');
  await bad.click('[data-testid="sync-connect"]');
  await bad.waitForSelector('[data-testid="sync-error"]');
  check(
    'A too-short sync key is rejected before connecting',
    (await bad.locator('[data-testid="sync-state"]').innerText()).includes('Off') &&
      (await bad.locator('[data-testid="sync-error"]').innerText()).toLowerCase().includes('8 characters'),
  );
  await bad.screenshot({ path: `${OUT}/bad-key-error.png` });
  await ctxBad.close();

  await a.screenshot({ path: `${OUT}/a-final-library.png` });
  await ctxA.close();
  await ctxB.close();

  /* ------------------------------------- clean up test workspace */
  for (const proj of (await apiLibrary(key)).projects) {
    await fetch(`${URL}/api/projects/${encodeURIComponent(proj.id)}/delete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deletedAt: new Date(Date.now() + 1000).toISOString() }),
    });
  }
} catch (error) {
  errors.push(`SCRIPT ${error?.message || error}`);
  results.push({ name: 'script completed', ok: false });
  console.log(`FAIL  script threw — ${error?.message || error}`);
} finally {
  await browser.close();
}

if (errors.length) console.log('\nERRORS:\n' + errors.join('\n'));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed · key ${key}`);
process.exit(failed.length || errors.length ? 1 : 0);
