// Browser checks for caret movement, suggestions and Fountain synopsis import.
import { chromium } from 'playwright-core';

const url = process.env.SCRIPTO_URL || 'http://localhost:4173';
const exe = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

let failures = 0;
const check = (name, ok, extra) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  — ${JSON.stringify(extra)}`}`);
};
const caret = () =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll('.script-input')];
    const el = document.activeElement;
    return { index: all.indexOf(el), at: el.selectionStart, value: el.value, type: el.parentElement?.dataset.type };
  });
const press = async (...keys) => {
  for (const key of keys) await page.keyboard.press(key);
};
const options = () => page.locator('.suggest-item span').allTextContents();

const LONG = 'The rain keeps falling on the harbour while the two of them wait for the last boat to come in and nobody says anything at all.';
await page.goto(url, { waitUntil: 'networkidle' });
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.side-action:first-child')]);
await chooser.setFiles({
  name: 'caret.fountain',
  mimeType: 'text/plain',
  buffer: Buffer.from(`Title: Caret\n\nINT. KITCHEN - DAY\n= They wait.\n\n${LONG}\n\nMARA\nYou came.\n\nEnd.\n`),
});
await page.waitForSelector('.script-input');
const inputs = page.locator('.script-input');
// Blocks: 0 heading, 1 long action, 2 cue, 3 dialogue, 4 action

check('Imported synopsis reaches the scene list', (await page.textContent('.rail-sub')).includes('They wait.'));

await inputs.nth(0).click();
await press('Home', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown');
let c = await caret();
check('Down enters the next block and keeps the column', c.index === 1 && c.at === 3, c);
await press('ArrowDown');
c = await caret();
check('Down moves inside a wrapped block first', c.index === 1 && c.at > 40 && c.at < 80, c);
await press('ArrowDown', 'ArrowDown');
c = await caret();
check('Down leaves from the last wrapped line', c.index === 2, c);
await press('ArrowUp');
c = await caret();
check('Up lands on the last wrapped line', c.index === 1 && c.at > 100, c);
await press('ArrowDown', 'Home', 'ArrowLeft');
c = await caret();
check('Left at the start goes to the end of the previous block', c.index === 1 && c.at === LONG.length, c);
await press('ArrowRight');
c = await caret();
check('Right at the end goes to the start of the next block', c.index === 2 && c.at === 0, c);
await press('Shift+ArrowUp');
c = await caret();
check('Shift+Up does not leave the block', c.index === 2, c);

// Leaving Write and coming back.
await page.click('.rail-item');
await inputs.nth(3).click();
await press('Home', 'ArrowRight', 'ArrowRight');
await page.click('.view-tab:nth-child(2)');
await page.waitForSelector('.index-card');
await page.click('.view-tab:nth-child(1)');
await page.waitForSelector('.script-input');
c = await caret();
check('Returning to Write restores block and caret', c.index === 3 && c.at === 2, c);

// Suggestions.
await inputs.nth(3).click();
await press('End', 'Enter');
await page.keyboard.type('ma');
check('Typing a cue suggests known names', (await options()).join() === 'MARA', await options());
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await press('Enter');
c = await caret();
check('Enter keeps the typed name', c.type === 'dialogue' && (await inputs.nth(4).inputValue()) === 'ma', c);
await press('Meta+z');
await inputs.nth(4).click();
await press('End', 'Backspace');
await press('Tab');
c = await caret();
check('Tab accepts the suggestion', c.value === 'MARA' && c.type === 'character', c);
check('The list closes after accepting', (await options()).length === 0);
await press('Tab');
c = await caret();
check('Tab cycles formats when nothing is suggested', c.type === 'dialogue', c);
await press('Shift+Tab', 'Backspace');
await press('Escape');
check('Escape hides suggestions', (await options()).length === 0);
await page.keyboard.type('A');
await press('Enter', 'Tab', 'Tab');
await page.keyboard.type('fin');
await press('Enter');
await page.keyboard.type('int. k');
c = await caret();
check('Heading typed on an empty line suggests locations', c.type === 'scene_heading' && (await options()).join() === 'INT. KITCHEN', [c, await options()]);
await page.locator('.suggest-item').first().click();
c = await caret();
check('Clicking a suggestion fills it and keeps focus', c.value === 'INT. KITCHEN', c);
await page.keyboard.type(' - n');
await press('ArrowDown', 'Enter');
c = await caret();
check('Down then Enter picks a time', c.value === 'INT. KITCHEN - NIGHT', c);

// Find and replace
const values = () => page.$$eval('.script-input', (all) => all.map((el) => el.value));
await page.locator('.view-tab').first().click();
const before = await values();
await page.keyboard.press('ControlOrMeta+f');
await page.keyboard.type('mara');
await page.waitForSelector('.script-mirror mark.is-current');
const drift = await page.evaluate(() => {
  const mark = document.querySelector('.script-mirror');
  const box = mark.getBoundingClientRect();
  const input = mark.parentElement.querySelector('.script-input').getBoundingClientRect();
  return Math.max(Math.abs(box.left - input.left), Math.abs(box.top - input.top), Math.abs(box.width - input.width), Math.abs(box.height - input.height));
});
check('Highlights line up with the text', drift < 1, drift);
await page.fill('[aria-label="Replace with"]', 'Nina');
await page.click('text="Replace all"');
const renamed = await values();
check('Replace all renames the cue in capitals', renamed.includes('NINA') && !renamed.some((v) => /mara/i.test(v)), renamed);
await page.keyboard.press('ControlOrMeta+z');
check('One undo restores every replacement', JSON.stringify(await values()) === JSON.stringify(before), await values());
await page.keyboard.press('Escape');
check('Escape closes find', (await page.locator('.find-bar').count()) === 0);

// Undo belongs to the field being typed in.
await page.click('.topbar-title-input');
await page.keyboard.type('X');
await page.keyboard.press('ControlOrMeta+z');
check('Undo in the title leaves the script alone', JSON.stringify(await values()) === JSON.stringify(before), await values());

check('No browser errors', errors.length === 0, errors);
await browser.close();
console.log(`FAILURES: ${failures}`);
process.exitCode = failures ? 1 : 0;
