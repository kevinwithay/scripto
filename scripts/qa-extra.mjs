import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const OUT = '/tmp/scripto-qa';
mkdirSync(OUT, { recursive: true });
const exe = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const errors = [];
const wire = (page, label) => {
  page.on('pageerror', (e) => errors.push(`[${label}] PAGEERROR ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[${label}] CONSOLE ${m.text()}`);
  });
};
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
};

// Test fixture for import
writeFileSync(
  '/tmp/scripto-import.fountain',
  `Title: Paper Lanterns
Credit: Written by
Author: Jordan Teo
Draft date: First draft · December 2026
Logline: Two neighbours hang lanterns on the same balcony.

FADE IN:

EXT. APARTMENT BALCONY - DUSK

A string of paper lanterns waits in a cardboard box.

NOOR
(under her breath)
Left a little.

She climbs onto a stool.

CUT TO:

INT. HALLWAY - CONTINUOUS

A door opens. AARON, 40s, watches her through the gap.

FADE OUT.
`,
);

/* ------------------------------------------------------------------ */
/* 1. Empty state, delete, restore                                     */
/* ------------------------------------------------------------------ */
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
wire(page, 'main');
await page.goto(process.env.SCRIPTO_URL || 'http://localhost:4173', { waitUntil: 'networkidle' });
await page.waitForSelector('.continue-card');

await page.click('.project-card:first-child .card-menu-btn');
await page.waitForSelector('.project-menu');
await page.waitForTimeout(200);
await page.click('.project-menu button.danger');
await page.waitForSelector('.confirm-modal');
await page.waitForTimeout(250);
await page.screenshot({ path: `${OUT}/40-confirm-delete.png` });
await page.click('.confirm-modal .btn-danger');
await page.waitForSelector('.empty-library');
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/41-empty-library.png` });
check('Deleting the last script reveals the empty state', (await page.locator('.project-card').count()) === 0);

await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.empty-library');
check('Empty library persists after reload (sample is not re-seeded)', true);

await page.click('.empty-actions .btn-ghost');
await page.waitForSelector('.script-input');
check('Restore sample from empty state opens the editor', (await page.locator('.script-input').count()) >= 100, `${await page.locator('.script-input').count()} blocks`);
await page.waitForTimeout(400);
await page.click('.topbar-back');
await page.waitForSelector('.library');
await page.waitForSelector('.continue-card');
check('Sample is back in the library', (await page.locator('.project-card').count()) === 1);

/* ------------------------------------------------------------------ */
/* 2. Import a Fountain file                                           */
/* ------------------------------------------------------------------ */
const [chooser] = await Promise.all([
  page.waitForEvent('filechooser'),
  page.click('.side-action:first-child'),
]);
await chooser.setFiles('/tmp/scripto-import.fountain');
await page.waitForSelector('.script-input', { timeout: 8000 });
await page.waitForTimeout(500);
const importedTitle = await page.inputValue('.topbar-title-input');
check('Fountain file imports and opens', importedTitle === 'Paper Lanterns', importedTitle);
const importedTypes = await page.$$eval('.script-block', (els) => els.map((e) => e.getAttribute('data-type')));
check(
  'Imported Fountain has the expected elements',
  JSON.stringify(importedTypes) ===
    JSON.stringify(['transition', 'scene_heading', 'action', 'character', 'parenthetical', 'dialogue', 'action', 'transition', 'scene_heading', 'action', 'transition']),
  importedTypes.join(','),
);
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/42-imported-editor.png` });
await page.waitForFunction(() => document.querySelector('.save-status')?.textContent.includes('Saved'));

/* ------------------------------------------------------------------ */
/* 3. Undo / redo and automatic formatting                             */
/* ------------------------------------------------------------------ */
const firstInput = page.locator('.script-input').first();
await firstInput.click();
await page.keyboard.press('End');
await page.keyboard.type('X');
await page.waitForTimeout(120);
const typedValue = await page.locator('.script-input').first().inputValue();
check('Typing edits the active block', typedValue.includes('X'), typedValue);
await page.keyboard.press('Meta+z');
await page.waitForTimeout(150);
const afterUndo = await page.locator('.script-input').first().inputValue();
check('Cmd+Z undoes the typing burst', !afterUndo.includes('X'), afterUndo);
await page.keyboard.press('Meta+Shift+z');
await page.waitForTimeout(150);
const afterRedo = await page.locator('.script-input').first().inputValue();
check('Cmd+Shift+Z redoes it', afterRedo.includes('X'), afterRedo);
// undo again so the export below is clean
await page.keyboard.press('Meta+z');
await page.waitForTimeout(150);

/* ------------------------------------------------------------------ */
/* 4. Add scene from Outline and land in Write                         */
/* ------------------------------------------------------------------ */
await page.click('.view-tab:nth-child(2)');
await page.waitForSelector('.index-card');
const cardsBefore = await page.locator('.index-card:not(.index-add-card)').count();
await page.click('.subview-head .btn-secondary');
await page.waitForSelector('.script-input');
await page.waitForTimeout(350);
const activePlaceholder = await page.evaluate(() => document.activeElement?.getAttribute('placeholder'));
check('Add scene opens Write with a fresh heading focused', activePlaceholder === 'INT. LOCATION - DAY', String(activePlaceholder));
await page.keyboard.type('ext. rooftop - dawn');
await page.keyboard.press('Enter');
await page.keyboard.type('Sunrise over the roofs.');
await page.waitForTimeout(250);
await page.click('.view-tab:nth-child(2)');
await page.waitForSelector('.index-card');
const cardsAfter = await page.locator('.index-card:not(.index-add-card)').count();
check('New scene appears as an index card', cardsAfter === cardsBefore + 1, `${cardsBefore} → ${cardsAfter}`);
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/43-outline-imported.png` });

// Open a scene from its index card
const secondOpen = page.locator('.index-open').nth(1);
await secondOpen.click();
await page.waitForSelector('.script-input');
await page.waitForTimeout(300);
const focusedValue = await page.evaluate(() => document.activeElement?.value);
check('Open scene jumps to Write and focuses that heading', /HALLWAY/i.test(focusedValue || ''), String(focusedValue));

/* ------------------------------------------------------------------ */
/* 5. Export Fountain + backup downloads (browser fallback)            */
/* ------------------------------------------------------------------ */
await page.click('.topbar-preview');
await page.waitForSelector('.preview-modal');
await page.waitForTimeout(300);
const [download] = await Promise.all([
  page.waitForEvent('download'),
  page.click('.export-buttons .btn-secondary'),
]);
const exported = readFileSync(await download.path(), 'utf8');
check('Export Fountain downloads a .fountain file', download.suggestedFilename().endsWith('.fountain'), download.suggestedFilename());
check('Exported Fountain contains title, scene and new scene', exported.includes('Title: Paper Lanterns') && exported.includes('EXT. ROOFTOP - DAWN') && exported.includes('Sunrise over the roofs.'));
const [backup] = await Promise.all([
  page.waitForEvent('download'),
  page.click('.export-buttons .btn-backup'),
]);
const backupText = readFileSync(await backup.path(), 'utf8');
const backupObj = JSON.parse(backupText);
check('Backup downloads a valid .scripto JSON', backup.suggestedFilename().endsWith('.scripto') && backupObj.title === 'Paper Lanterns' && Array.isArray(backupObj.blocks), backup.suggestedFilename());

// title page toggle in preview updates the page count
const pagesBefore = Number(await page.locator('.export-facts dd').first().textContent());
await page.click('.export-toggle input');
await page.waitForTimeout(250);
const pagesAfter = Number(await page.locator('.export-facts dd').first().textContent());
check('Unchecking title page reduces the PDF page count', pagesAfter === pagesBefore - 1 && !(await page.locator('.export-toggle input').isChecked()), `${pagesBefore} → ${pagesAfter}`);
await page.screenshot({ path: `${OUT}/44-preview-imported.png` });
await page.click('.preview-head .icon-btn');

// back to library
await page.click('.topbar-back');
await page.waitForSelector('.library');
await page.waitForTimeout(400);
check('Imported project is in the library', (await page.locator('.project-card').count()) === 2);
await page.screenshot({ path: `${OUT}/45-library-after-import.png` });
await ctx.close();

/* ------------------------------------------------------------------ */
/* 6. 960 × 700 small laptop window                                    */
/* ------------------------------------------------------------------ */
const small = await browser.newContext({ viewport: { width: 960, height: 700 } });
const s = await small.newPage();
wire(s, '960');
await s.goto(process.env.SCRIPTO_URL || 'http://localhost:4173', { waitUntil: 'networkidle' });
await s.waitForSelector('.continue-card');
await s.screenshot({ path: `${OUT}/50-960-library.png` });
const libOverflow = await s.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
check('960px library has no horizontal overflow', libOverflow.sw <= libOverflow.iw, JSON.stringify(libOverflow));
await s.click('.continue-card');
await s.waitForSelector('.script-input');
await s.waitForTimeout(400);
await s.screenshot({ path: `${OUT}/51-960-editor.png` });
const edOverflow = await s.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
check('960px editor has no horizontal overflow', edOverflow.sw <= edOverflow.iw, JSON.stringify(edOverflow));
const topbarMetrics = await s.evaluate(() => {
  const tabs = document.querySelector('.view-tabs').getBoundingClientRect();
  const actions = document.querySelector('.topbar-actions').getBoundingClientRect();
  const left = document.querySelector('.topbar-left').getBoundingClientRect();
  return { tabsLeft: tabs.left, leftRight: left.right, tabsRight: tabs.right, actionsLeft: actions.left, actionsRight: actions.right, iw: innerWidth };
});
check('960px top bar regions do not overlap', topbarMetrics.leftRight <= topbarMetrics.tabsLeft + 1 && topbarMetrics.tabsRight <= topbarMetrics.actionsLeft + 1 && topbarMetrics.actionsRight <= topbarMetrics.iw, JSON.stringify(topbarMetrics));
await s.click('.view-tab:nth-child(3)');
await s.waitForSelector('.stat-grid');
await s.waitForTimeout(350);
await s.screenshot({ path: `${OUT}/52-960-breakdown.png` });
const bd = await s.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
check('960px breakdown has no horizontal overflow', bd.sw <= bd.iw, JSON.stringify(bd));
await small.close();

/* ------------------------------------------------------------------ */
/* 7. Small Android phone 360 × 760                                    */
/* ------------------------------------------------------------------ */
const tiny = await browser.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const t = await tiny.newPage();
wire(t, '360');
await t.goto(process.env.SCRIPTO_URL || 'http://localhost:4173', { waitUntil: 'networkidle' });
await t.waitForSelector('.continue-card');
await t.screenshot({ path: `${OUT}/60-360-library.png` });
const tinyOverflow = await t.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
check('360px library has no horizontal overflow', tinyOverflow.sw <= tinyOverflow.iw, JSON.stringify(tinyOverflow));
await t.click('.continue-card');
await t.waitForSelector('.script-input');
await t.waitForTimeout(350);
await t.screenshot({ path: `${OUT}/61-360-editor.png` });
const tinyEd = await t.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
check('360px editor has no horizontal overflow', tinyEd.sw <= tinyEd.iw, JSON.stringify(tinyEd));
await t.click('.topbar-preview');
await t.waitForSelector('.preview-modal');
await t.waitForTimeout(350);
await t.screenshot({ path: `${OUT}/62-360-preview.png` });
await t.click('.preview-head .icon-btn');
await t.click('.topbar-back');
await t.waitForSelector('.library');
await t.click('.mobile-new');
await t.waitForSelector('.new-script-modal');
await t.waitForTimeout(350);
await t.screenshot({ path: `${OUT}/63-360-new.png` });
await tiny.close();

/* ------------------------------------------------------------------ */
/* 8. Empty state in dark mode                                         */
/* ------------------------------------------------------------------ */
const emptyDark = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
const ed = await emptyDark.newPage();
wire(ed, 'empty-dark');
await ed.goto(process.env.SCRIPTO_URL || 'http://localhost:4173', { waitUntil: 'networkidle' });
await ed.evaluate(() => {
  localStorage.setItem('scripto.dev.projects', '[]');
  localStorage.setItem('scripto.dev.initialized', '1');
});
await ed.reload({ waitUntil: 'networkidle' });
await ed.waitForSelector('.empty-library');
await ed.waitForTimeout(400);
await ed.screenshot({ path: `${OUT}/64-empty-dark.png` });
await emptyDark.close();

console.log('\nFAILURES:', results.filter((r) => !r.ok).length);
console.log('ERRORS:', errors.length ? errors : 'none');
await browser.close();
