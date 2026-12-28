// Text in ?name= and in the name field must only ever be a name. Opens all 20 setup pages from Next.js in Chrome, with
// their security policy and without it, so the policy isn't what keeps the text harmless. Also presses the buttons on /docs.
//   node apps/site/join.mjs                                      (first)
//   node --test apps/site/checks/names.browser.test.mjs          (set CHROME for another Chromium)
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { NEXT_PAGES } from '../next/pages.mjs';
import { serve } from './a11y.mjs';

const SETUP = NEXT_PAGES.filter((p) => p.startsWith('/setup'));
// These two show the name only in the field and in their links. Every other setup page also says it in words.
const FIELD_ONLY = ['/setup', '/setup/any-agent'];
// Chrome's note about an old word in a header that every page of the site sends. It isn't about the page.
const HEADER_NOTE = "Error with Permissions-Policy header: Unrecognized feature: 'interest-cohort'.";
const RUN = 'globalThis.__ran=1';
const HOSTILE = [
  `<script>${RUN}</script>`,
  `<img src=x onerror=${RUN}>`,
  `"><svg onload=${RUN}>`,
  `' autofocus onfocus=${RUN} x='`,
  `</title></style></script><script>${RUN}</script>`,
  `javascript:${RUN}`,
  `<style>*{display:none}</style>`,
  `<base href=//example.com><iframe srcdoc="<script>parent.__ran=1</script>">`,
  `%3Cimg%20src%3Dx%20onerror%3D${encodeURIComponent(RUN)}%3E`,
  `\${${RUN}}{{${RUN}}}`,
  'Claude Admin',
];
const GOOD = 'Pebble Lantern';
let browser;
const sites = {};
before(async () => {
  const joined = fileURLToPath(new URL('../joined/', import.meta.url));
  sites['with the policy'] = await serve(joined);
  sites['without the policy'] = await serve(joined, { drop: ['Content-Security-Policy'] });
  browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), chromiumSandbox: true });
});
after(async () => { await browser?.close(); for (const s of Object.values(sites)) s.close(); });

/** Runs `job` for each item, a few at a time, each in a page of its own that may not report anything. Stops early once
 *  ten things are wrong, so a page that never draws fails in seconds. */
async function each(site, items, job) {
  const queue = [...items], problems = [];
  await Promise.all(Array.from({ length: 8 }, async () => {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    // setup.js draws the page once at the start, and calls replaceState straight after it draws a typed name.
    await context.addInitScript(() => {
      const was = history.replaceState;
      history.replaceState = function (...a) { was.apply(this, a); if (document.querySelector('[data-bb-name]')?.value) globalThis.__redrawn = true; };
    });
    context.setDefaultTimeout(10_000);
    while (queue.length && problems.length < 10) {
      const item = queue.shift(), page = await context.newPage();
      const say = (text) => problems.push(`${JSON.stringify(item)}: ${text}`);
      page.on('pageerror', (e) => say(`script error: ${e.message}`));
      page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && m.text() !== HEADER_NOTE) say(`console: ${m.text()}`); });
      page.on('dialog', (d) => { say('opened a dialog'); d.dismiss(); });
      page.on('request', (r) => { if (!r.url().startsWith(`${site.origin}/`) && !/^(data|blob):/.test(r.url())) say(`asked for ${r.url()}`); });
      page.on('response', (r) => { if (r.status() >= 400) say(`${r.status()} for ${r.url()}`); });
      try { await job(page, item); } catch (e) { say(e.message); }
      await page.close();
    }
    await context.close();
  }));
  assert.deepEqual(problems, []);
}

const drawn = (page) => page.waitForFunction(() => document.querySelector('[data-bb-crop]')?.childElementCount > 0);
/** What the page shows for a name, and anything in it that could only have come from the text. */
const look = (page) => page.evaluate(() => ({
  ran: globalThis.__ran ?? null,
  shown: [...document.querySelectorAll('[data-bb-buddyname]')].map((e) => e.textContent),
  links: [...document.querySelectorAll('a[href^="/setup/"]')].map((a) => new URL(a.href).searchParams.get('name')),
  handlers: [...document.querySelectorAll('*')].flatMap((e) => e.getAttributeNames()).filter((n) => /^on|^autofocus$|^srcdoc$/.test(n)),
  added: document.querySelectorAll('base, iframe, object, embed, img[src="x"], a[href^="javascript"]').length,
  html: document.documentElement.outerHTML,
  text: document.documentElement.textContent,
}));

const says = (path, shown, name) => assert.ok(shown.length > 0 !== FIELD_ONLY.includes(path) && shown.every((t) => t === name), `shows ${JSON.stringify(shown)}`);

function harmless(path, seen, name) {
  assert.equal(seen.ran, null, 'the text ran');
  says(path, seen.shown, 'Unnamed buddy');
  assert.ok(seen.links.length > 0 && seen.links.every((n) => n === null), 'a link carries the name');
  assert.deepEqual([seen.handlers, seen.added], [[], 0], 'an element or attribute was added');
  assert.ok(!seen.html.includes(name) && !seen.text.includes(name), 'the text is on the page');
}

for (const mode of ['with the policy', 'without the policy']) {
  test(`${mode}: hostile text in the address only shows as "Unnamed buddy"`, () => each(sites[mode], SETUP.flatMap((p) => HOSTILE.map((name) => [p, name])), async (page, [path, name]) => {
    await page.goto(`${sites[mode].origin}${path}?name=${encodeURIComponent(name)}`);
    await drawn(page);
    harmless(path, await look(page), name);
    assert.equal(await page.locator('[data-bb-name]').inputValue(), 'Unnamed buddy');
  }));

  test(`${mode}: hostile text typed into the field only shows there`, () => each(sites[mode], SETUP.map((p, i) => [p, HOSTILE[i % HOSTILE.length]]), async (page, [path, name]) => {
    await page.goto(sites[mode].origin + path);
    await drawn(page);
    await page.locator('[data-bb-name]').fill(name);
    await page.waitForFunction(() => globalThis.__redrawn);
    harmless(path, await look(page), name);
  }));

  test(`${mode}: an ordinary name reaches the page and its links`, () => each(sites[mode], SETUP, async (page, path) => {
    await page.goto(`${sites[mode].origin}${path}?name=pebble+lantern`);
    await drawn(page);
    const { ran, shown, links } = await look(page);
    assert.equal(ran, null);
    says(path, shown, GOOD);
    assert.equal(await page.locator('[data-bb-name]').inputValue(), GOOD);
    assert.ok(links.length > 0 && links.every((n) => n === GOOD), `links carry ${JSON.stringify([...new Set(links)])}`);
  }));
}

test('the policy stops an added script on every new page, and without it the same script runs', async () => {
  for (const [mode, ran] of [['with the policy', null], ['without the policy', 1]]) {
    const page = await browser.newPage();
    for (const path of NEXT_PAGES) {
      await page.goto(sites[mode].origin + path);
      assert.equal(await page.evaluate((code) => { document.body.append(Object.assign(document.createElement('script'), { textContent: code })); return globalThis.__ran ?? null; }, RUN), ran, `${path}, ${mode}`);
    }
    await page.close();
  }
});

test('the state buttons on /docs keep their names when pressed, and a copy button still says it copied', async () => {
  const page = await browser.newPage(), site = sites['with the policy'];
  await page.clock.install();
  await page.goto(`${site.origin}/docs`);
  const states = page.locator('[data-bb-canvas-states] button');
  const names = ['thinking', 'working', 'speaking', 'needs-you', 'idle'];
  await states.last().waitFor();
  for (const [i, name] of names.entries()) {
    await states.nth(i).click();
    assert.deepEqual(await states.allTextContents(), names, `after pressing ${name}`);
    await page.clock.runFor(2000); // a copy button's text changes back after 1.4 seconds
    assert.deepEqual(await states.allTextContents(), names, `two seconds after pressing ${name}`);
    assert.deepEqual(await states.evaluateAll((all) => all.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)), [name]);
  }
  await page.goto(`${site.origin}/setup/x`);
  const copy = page.locator('.bb-copy[data-copy="#bb-spec"]');
  await copy.click();
  await page.waitForFunction(() => ['copied', 'select + copy'].includes(document.querySelector('.bb-copy[data-copy="#bb-spec"]').textContent));
  await page.clock.runFor(2000);
  assert.equal(await copy.textContent(), 'copy');
  await page.close();
});
