import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const OUT = '/tmp/scripto-qa';
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const errors = [];

function wire(page, label) {
  page.on('pageerror', (e) => errors.push(`[${label}] PAGEERROR ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[${label}] CONSOLE ${m.text()}`);
  });
}

async function waitSaved(page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('.save-status');
    return el && el.textContent.includes('Saved');
  }, { timeout: 5000 });
}

// ---------------------------------------------------------------- desktop
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
wire(page, 'desktop');
await page.goto(process.env.SCRIPTO_URL || 'http://localhost:4173', { waitUntil: 'networkidle' });
await page.waitForSelector('.continue-card');
await page.screenshot({ path: `${OUT}/01-library-light.png` });

// New script modal
await page.click('.sidebar-new');
await page.waitForSelector('.new-script-modal');
await page.waitForTimeout(350);
await page.screenshot({ path: `${OUT}/06-new-script-modal.png` });
await page.fill('.new-script-modal .title-input', 'A Quiet Test');
await page.click('.template-option:nth-child(2)');
await page.click('.new-script-modal button[type=submit]');
await page.waitForSelector('.script-input');
await page.waitForSelector('.editor-shell');

// Type a small scene using the automatic formatting rules.
const inputs = page.locator('.script-input');
await inputs.nth(0).click();
await page.keyboard.type('int. cafe - day');
await page.keyboard.press('Enter');
await page.keyboard.type('Rain drums on the awning. ');
await page.keyboard.press('Enter');
await page.keyboard.type('MARA');
await page.keyboard.press('Enter');
await page.keyboard.type('You came.');
await page.keyboard.press('Enter');
await page.keyboard.type('DANIEL');
await page.keyboard.press('Enter');
// We are in Dialogue; Tab cycles to Parenthetical.
await page.keyboard.press('Tab');
await page.keyboard.type('(softly)');
await page.keyboard.press('Enter');
await page.keyboard.type('I said I would.');
await page.keyboard.press('Enter');
await page.waitForTimeout(80);
await page.keyboard.press('Backspace');
await page.waitForTimeout(400);

const blockState = await page.$$eval('.script-block', (els) =>
  els.map((el) => ({
    type: el.getAttribute('data-type'),
    value: el.querySelector('textarea').value,
    display: getComputedStyle(el.querySelector('textarea')).textTransform,
  })),
);
console.log('TYPED BLOCKS', JSON.stringify(blockState, null, 1));
await page.screenshot({ path: `${OUT}/07-editor-typed.png` });

// Wait for autosave, reload, then reopen the new script.
await waitSaved(page);
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.continue-card');
await page.screenshot({ path: `${OUT}/08-library-two.png` });
const firstTitle = await page.textContent('.continue-card h2');
console.log('FIRST PROJECT AFTER RELOAD:', firstTitle);
await page.click('.continue-card');
await page.waitForSelector('.script-input');
const persisted = await page.$$eval('.script-block', (els) =>
  els.map((el) => [el.getAttribute('data-type'), el.querySelector('textarea').value]),
);
console.log('PERSISTED BLOCKS', JSON.stringify(persisted));

// Title page modal
await page.click('.topbar-titlepage');
await page.waitForSelector('.title-modal');
await page.waitForTimeout(350);
await page.screenshot({ path: `${OUT}/09-title-modal.png` });
await page.locator('.title-form input[placeholder="Your name"]').fill('QA Writer');
await page.locator('.title-form textarea').nth(0).fill('A short scene about rain, coffee and an apology.');
await page.waitForTimeout(200);
await page.screenshot({ path: `${OUT}/09b-title-modal-filled.png` });
await page.click('.title-modal button[type=submit]');
await page.waitForSelector('.title-modal', { state: 'detached' });

// Preview modal
await page.click('.topbar-preview');
await page.waitForSelector('.preview-modal');
await page.waitForTimeout(450);
await page.screenshot({ path: `${OUT}/10-preview-new.png` });
const previewPages = await page.locator('.preview-page-block').count();
console.log('PREVIEW PAGES:', previewPages);
await page.click('.preview-modal .preview-head .icon-btn');

// More menu -> shortcuts
await page.click('.more-btn');
await page.waitForSelector('.more-menu');
await page.waitForTimeout(250);
await page.screenshot({ path: `${OUT}/11-more-menu.png` });
await page.click('.more-menu button:has-text("Keyboard shortcuts")');
await page.waitForSelector('.shortcuts-modal');
await page.waitForTimeout(250);
await page.screenshot({ path: `${OUT}/12-shortcuts.png` });
await page.click('.shortcuts-modal .modal-inline-close');

// Outline + add synopsis, then back to write via Open scene
await page.click('.view-tab:nth-child(2)');
await page.waitForSelector('.index-card');
await page.fill('.synopsis-input', 'Mara walks in out of the rain. Daniel already has her coffee waiting.');
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/13-outline-new.png` });

// Back to library (flushes autosave)
await page.click('.topbar-back');
await page.waitForSelector('.library');
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/14-library-two-after-back.png` });
console.log('LIBRARY CARDS:', await page.locator('.project-card').count());

// Search + no results
await page.fill('.search-box input', 'zzzz');
await page.waitForSelector('.no-results');
await page.screenshot({ path: `${OUT}/15-search-empty.png` });
await page.click('.no-results .btn');
await page.waitForSelector('.project-card');

// Project menu
await page.click('.project-card:first-child .card-menu-btn');
await page.waitForSelector('.project-menu');
await page.screenshot({ path: `${OUT}/16-project-menu.png` });
await page.click('.project-menu button:nth-child(2)'); // duplicate
await page.waitForTimeout(500);
console.log('CARDS AFTER DUPLICATE:', await page.locator('.project-card').count());
await page.screenshot({ path: `${OUT}/17-library-three.png` });

// Continuity: open sample outline + breakdown in light for the record
await page.locator('.project-card', { hasText: 'The Last Ferry' }).first().click();
await page.waitForSelector('.script-input');
await page.click('.view-tab:nth-child(2)');
await page.waitForSelector('.index-card');
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/03-outline-light.png` });
await page.click('.view-tab:nth-child(3)');
await page.waitForSelector('.stat-grid');
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/04-breakdown-light.png` });
await page.click('.view-tab:nth-child(1)');
await page.waitForSelector('.script-input');
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/02-editor-light.png` });
await ctx.close();

// ---------------------------------------------------------------- dark desktop
const dark = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', deviceScaleFactor: 1 });
const dpage = await dark.newPage();
wire(dpage, 'dark');
await dpage.goto(process.env.SCRIPTO_URL || 'http://localhost:4173', { waitUntil: 'networkidle' });
await dpage.waitForSelector('.continue-card');
await dpage.screenshot({ path: `${OUT}/20-library-dark.png` });
await dpage.click('.continue-card');
await dpage.waitForSelector('.script-input');
await dpage.waitForTimeout(350);
await dpage.screenshot({ path: `${OUT}/21-editor-dark.png` });
await dpage.click('.view-tab:nth-child(2)');
await dpage.waitForSelector('.index-card');
await dpage.waitForTimeout(350);
await dpage.screenshot({ path: `${OUT}/22-outline-dark.png` });
await dpage.click('.view-tab:nth-child(3)');
await dpage.waitForSelector('.stat-grid');
await dpage.waitForTimeout(350);
await dpage.screenshot({ path: `${OUT}/23-breakdown-dark.png` });
await dark.close();

// ---------------------------------------------------------------- mobile
const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const m = await mob.newPage();
wire(m, 'mobile');
await m.goto(process.env.SCRIPTO_URL || 'http://localhost:4173', { waitUntil: 'networkidle' });
await m.waitForSelector('.continue-card');
await m.screenshot({ path: `${OUT}/30-mobile-library.png` });
await m.click('.continue-card');
await m.waitForSelector('.script-input');
await m.waitForTimeout(400);
await m.screenshot({ path: `${OUT}/31-mobile-editor.png` });
await m.click('.mobile-tab:nth-child(2)');
await m.waitForSelector('.index-card');
await m.waitForTimeout(400);
await m.screenshot({ path: `${OUT}/32-mobile-outline.png` });
await m.click('.mobile-tab:nth-child(3)');
await m.waitForSelector('.stat-grid');
await m.waitForTimeout(400);
await m.screenshot({ path: `${OUT}/33-mobile-breakdown.png` });
await m.click('.mobile-tab:nth-child(1)');
await m.click('.topbar-preview');
await m.waitForSelector('.preview-modal');
await m.waitForTimeout(500);
await m.screenshot({ path: `${OUT}/34-mobile-preview.png` });
await m.click('.preview-head .icon-btn');
await m.click('.more-btn');
await m.waitForSelector('.more-menu');
await m.waitForTimeout(250);
await m.screenshot({ path: `${OUT}/35-mobile-more.png` });
await m.click('.more-menu button:has-text("Title page")');
await m.waitForSelector('.title-modal');
await m.waitForTimeout(350);
await m.screenshot({ path: `${OUT}/36-mobile-title.png` });
await m.click('.title-modal .modal-inline-close');
await m.click('.topbar-back');
await m.waitForSelector('.library');
await m.click('.mobile-new');
await m.waitForSelector('.new-script-modal');
await m.waitForTimeout(250);
await m.screenshot({ path: `${OUT}/37-mobile-new.png` });
await mob.close();

console.log('ERRORS:', errors.length ? errors : 'none');
await browser.close();
