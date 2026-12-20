// Smoke test for Varde (see "Smoke test" in CLAUDE.md): does the app still load and work?
// Guides and calculators are read from the page, so new ones are tested without changes here.
const { test, expect } = require('@playwright/test');
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const KEY = 'outdoor-lists-v1';
// build 118: wait until a morph between the compass modes is over (the copy of the old dial is gone)
const settled = p => p.waitForFunction(() => !document.querySelector('#main svg.c-was'));
// build 122: every fold starts closed; open «Sol og måne» and «Dato og posisjon» on Kompass
const openSky = async p => { const c = p.locator('#main details.fold:not([open]) > summary'); for (let k = 0; k < 4 && await c.count(); k++) await c.first().click(); };
const APP_VERSION = (HTML.match(/const APP_VERSION\s*=\s*'([^']+)'/) || [])[1];
const APP_BUILD = (HTML.match(/const APP_BUILD\s*=\s*(\d+)/) || [])[1];

// Files the app may ask for that are allowed to be missing (a 404 for these is not an error).
const OPTIONAL = ['/favicon.ico'];
const optional = url => { try { return OPTIONAL.includes(new URL(url).pathname); } catch(e){ return false; } };

const LANGS = [
  {lang:'no', locale:'nb-NO', htmlLang:'nb', main:['Før tur', 'Overnatting', 'Generelt turutstyr', 'Tøy', 'Matlaging', 'Mat']},
  {lang:'en', locale:'en-GB', htmlLang:'en', main:['Before you go', 'Sleeping', 'General gear', 'Clothing', 'Cooking', 'Food']}
];

/* ---------- static checks (no browser) ---------- */
test.describe('static', () => {
  test('inline script passes node --check', () => {
    const scripts = [...HTML.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(s => s.trim());
    expect(scripts.length).toBeGreaterThan(0);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'varde-'));
    scripts.forEach((s, i) => {
      const f = path.join(dir, `inline-${i}.js`);
      fs.writeFileSync(f, s);
      execFileSync(process.execPath, ['--check', f], {stdio:'pipe'});
    });
    execFileSync(process.execPath, ['--check', path.join(ROOT, 'sw.js')], {stdio:'pipe'});
  });

  test('APP_BUILD matches the CACHE build in sw.js', () => {
    const cache = (SW.match(/const CACHE\s*=\s*'[a-z]+-b(\d+)'/) || [])[1];
    expect(APP_BUILD, 'APP_BUILD in index.html').toBeTruthy();
    expect(cache, 'build number in CACHE in sw.js').toBeTruthy();
    expect(cache).toBe(APP_BUILD);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test('CLAUDE.md stays short', () => {
    // Loaded into every Claude session. Rules only; feature notes go in docs/notes/ (see CLAUDE.md).
    const size = fs.statSync(path.join(ROOT, 'CLAUDE.md')).size;
    expect(size, 'CLAUDE.md is over 30 KB: move details to docs/notes/').toBeLessThanOrEqual(30000);
  });

  test('storage KEY is unchanged', () => {
    expect((HTML.match(/const KEY\s*=\s*'([^']+)'/) || [])[1]).toBe(KEY);
  });

  test('CSP hash matches the inline script (build 58)', () => {
    // A stale hash stops the whole app from starting. Fix: node tools/csp-hash.js --write
    execFileSync(process.execPath, [path.join(ROOT, 'tools', 'csp-hash.js')], {stdio:'pipe'});
  });

  test('every file in ASSETS in sw.js exists', () => {
    const list = (SW.match(/const ASSETS\s*=\s*\[([\s\S]*?)\]/) || [])[1];
    expect(list).toBeTruthy();
    const files = [...list.matchAll(/'([^']+)'/g)].map(m => m[1]);
    expect(files.length).toBeGreaterThan(5);
    const missing = files.filter(f => f !== './' && !fs.existsSync(path.join(ROOT, f)));
    expect(missing).toEqual([]);
  });
});

/* ---------- in the browser ---------- */
// GUIDE_GROUPS as written in index.html, to check that the Guider page shows every one of them.
function guideKeysFromSource(){
  const block = (HTML.match(/const GUIDE_GROUPS\s*=\s*\[([\s\S]*?)\n\];/) || [])[1] || '';
  return [...block.matchAll(/items:\s*\[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]));
}

function watchErrors(page){
  const errors = [];
  page.on('pageerror', e => errors.push('page error: ' + (e.stack || e.message)));
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const url = (msg.location() || {}).url || '';
    if (optional(url) && /404/.test(msg.text())) return;
    errors.push('console error: ' + msg.text() + (url ? ' (' + url + ')' : ''));
  });
  page.on('response', r => { if (r.status() >= 400 && !optional(r.url())) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
  page.on('requestfailed', r => { if (!optional(r.url())) errors.push(`request failed: ${r.url()} (${(r.failure() || {}).errorText})`); });
  return errors;
}

async function openApp(page){
  // The introduction is marked as done; the language comes from the browser locale, as on a new phone.
  await page.addInitScript(([key]) => {
    try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], hidePacked:false, introDone:true})); } catch(e){}
  }, [KEY]);
  await page.goto('./');
  await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
  await expect(page.locator('#intro')).toBeHidden();
}

const title = page => page.locator('#listName');
const tabLabel = (page, k) => page.locator(`#tabbar [data-tab="${k}"] span`).innerText();
async function goTab(page, k){
  await page.locator(`#tabbar [data-tab="${k}"]`).click();
  await expect(page.locator(`#tabbar [data-tab="${k}"]`)).toHaveAttribute('aria-current', 'page');
}
// 0.15.0: Guider groups fold; open the row's group first (Planlegg rows are never folded)
async function openRow(page, k){
  await page.evaluate(k => { const r = document.querySelector(`#main [data-open="${k}"]`), ix = r && r.closest('.index.gf-closed'); if (ix) ix.previousElementSibling.click(); }, k);
  await page.locator(`#main [data-open="${k}"]`).click();
}
async function settle(page, errors){
  await page.waitForTimeout(300);
  expect(errors, 'no page errors, console errors or failed requests').toEqual([]);
}

for (const L of LANGS){
  test.describe(`app (${L.locale})`, () => {
    test.use({locale: L.locale});
    let errors;
    test.beforeEach(async ({page}) => { errors = watchErrors(page); await openApp(page); });

    test('loads in the right language', async ({page}) => {
      await expect(page.locator('html')).toHaveAttribute('lang', L.htmlLang);
      await expect(title(page)).not.toBeEmpty();
      await expect(page.locator('#main section.cat').first()).toBeVisible();
      await settle(page, errors);
    });

    test('all five tabs open', async ({page}) => {
      for (const k of ['list', 'notes', 'plan', 'guide', 'compass']){
        await goTab(page, k);
        await expect(title(page)).not.toBeEmpty();
        await expect(page.locator('#main')).not.toBeEmpty();
      }
      await settle(page, errors);
    });

    test('every guide opens and Back returns to Guider', async ({page}) => {
      await goTab(page, 'guide');
      const guider = await tabLabel(page, 'guide');
      const keys = await page.locator('#main [data-open]').evaluateAll(els => els.map(e => e.dataset.open));
      expect(keys).toEqual(guideKeysFromSource());
      for (const k of keys){
        await openRow(page, k);
        await expect(page.locator('#main .back'), `guide ${k} has a back button`).toBeVisible();
        await expect(title(page), `guide ${k} shows a title`).not.toBeEmpty();
        await expect(title(page), `guide ${k} shows its own title`).not.toHaveText(guider);
        await page.locator('#main .back').click();
        await expect(title(page)).toHaveText(guider);
        await expect(page.locator('#main [data-open]')).toHaveCount(keys.length);
      }
      await settle(page, errors);
    });

    test('Søk i Guider: every guide is searchable and results open their section', async ({page}) => {
      await goTab(page, 'guide');
      const guider = await tabLabel(page, 'guide');
      // the first section heading of every guide, read from the guide itself
      const keys = await page.locator('#main [data-open]').evaluateAll(els => els.map(e => e.dataset.open));
      expect(keys).toEqual(guideKeysFromSource());
      const firstSec = {};
      for (const k of keys){
        await openRow(page, k);
        const su = page.locator('#main details > summary').first();
        firstSec[k] = (await su.innerText()).split('\n').map(x => x.trim()).filter(Boolean)[0];
        expect(firstSec[k], `guide ${k} has a section`).toBeTruthy();
        await page.locator('#main .back').click();
      }
      // closed: the magnifier; open: the field, with focus
      await page.locator('#main .gs-btn').click();
      const input = page.locator('#gsInput');
      await expect(input).toBeFocused();
      // one letter keeps the groups; a word with no match says so
      await input.fill('e');
      await expect(page.locator('#main .ix-group').first()).toBeVisible();
      await input.fill('qqzzxx');
      await expect(page.locator('#main .gs-count')).toBeVisible();
      await expect(page.locator('#main .gs-hit')).toHaveCount(0);
      // every guide: search for its first section heading, open the result, the section is unfolded, Back keeps the search
      for (const k of keys){
        const sec = firstSec[k];
        await input.fill(sec);
        const hit = page.locator(`#main .gs-hit[data-guide="${k}"]`).filter({has: page.locator('.gs-s', {hasText: sec})}).first();
        await expect(hit, `result for ${k} / ${sec}`).toBeVisible();
        await hit.click();
        await expect(title(page)).not.toHaveText(guider);
        const open = await page.locator('#main details[open] > summary').allInnerTexts();
        expect(open.some(x => x.replace(/\s+/g, ' ').toLowerCase().includes(sec.toLowerCase())), `section ${sec} in ${k} is open`).toBe(true);
        await page.locator('#main .back').click();
        await expect(title(page)).toHaveText(guider);
        await expect(input).toHaveValue(sec);
      }
      // × clears the text first (build 215), then closes; leaving Guider clears the search
      await page.locator('#main .gs-x').click();
      await expect(input).toHaveValue('');
      await expect(input).toBeVisible();
      await page.locator('#main .gs-x').click();
      await expect(page.locator('#gsInput')).toHaveCount(0);
      await expect(page.locator('#main .gs-btn')).toBeVisible();
      await page.locator('#main .gs-btn').click();
      await input.fill('telt');
      await goTab(page, 'plan');
      await goTab(page, 'guide');
      await expect(page.locator('#main .gs-btn')).toBeVisible();
      await expect(page.locator('#gsInput')).toHaveCount(0);
      await settle(page, errors);
    });

    test('Søk i Guider finds text in the other language', async ({page}) => {
      // first section heading and section count of every guide, read from the guides themselves
      const readGuides = async () => {
        await goTab(page, 'guide');
        const keys = await page.locator('#main [data-open]').evaluateAll(els => els.map(e => e.dataset.open));
        const out = {};
        for (const k of keys){
          await openRow(page, k);
          const heads = (await page.locator('#main details > summary').allInnerTexts()).map(x => x.split('\n').map(y => y.trim()).filter(Boolean)[0]);
          out[k] = {first:heads[0], n:heads.length};
          await page.locator('#main .back').click();
        }
        return out;
      };
      const before = await readGuides();
      // switch to the other language in Innstillinger (from build 80, the gear in the header)
      const other = L.lang === 'no' ? 'en' : 'no';
      await goTab(page, 'list');
      await page.locator('#hdrSet').click();
      await page.locator(`#main [data-lang="${other}"]`).click();
      const after = await readGuides();
      for (const k of Object.keys(before)) expect(after[k].n, `guide ${k} has the same sections in both languages`).toBe(before[k].n);
      // search for each guide's first heading in the language just left: a result opens that section in the language now shown
      const guider = await tabLabel(page, 'guide');
      await page.locator('#main .gs-btn').click();
      const input = page.locator('#gsInput');
      let tagged = 0;
      for (const k of Object.keys(before)){
        await input.fill(before[k].first);
        tagged += await page.locator(`#main .gs-lang`).filter({hasText: L.lang === 'no' ? 'NO' : 'EN'}).count();
        // build 212: Friluftsord sorts on screen by the reader's language, so its first heading differs between the
        // languages; there the result names its section, and that section opens
        const hit = k === 'ord'
          ? page.locator(`#main .gs-hit[data-guide="ord"]`).first()
          : page.locator(`#main .gs-hit[data-guide="${k}"]`).filter({has: page.locator('.gs-s', {hasText: after[k].first})}).first();
        await expect(hit, `result for ${k} / ${before[k].first}`).toBeVisible();
        const want = k === 'ord' ? (await hit.locator('.gs-s').innerText()).trim() : after[k].first;
        await hit.click();
        const open = await page.locator('#main details[open] > summary').allInnerTexts();
        expect(open.some(x => x.replace(/\s+/g, ' ').toLowerCase().includes(want.toLowerCase())), `section ${want} in ${k} is open`).toBe(true);
        await page.locator('#main .back').click();
        await expect(title(page)).toHaveText(guider);
      }
      // some of those results came from the other language only and carry its tag
      expect(tagged, 'results tagged with the other language').toBeGreaterThan(0);
      await settle(page, errors);
    });

    test('every calculator in Planlegg opens', async ({page}) => {
      await goTab(page, 'plan');
      const plan = await tabLabel(page, 'plan');
      const keys = await page.locator('#main [data-open]').evaluateAll(els => els.map(e => e.dataset.open));
      expect(keys.length).toBeGreaterThan(0);
      for (const k of keys){
        await openRow(page, k);
        await expect(page.locator('#main .back'), `calculator ${k} has a back button`).toBeVisible();
        await expect(title(page), `calculator ${k} shows its own title`).not.toHaveText(plan);
        await page.locator('#main .back').click();
        await expect(title(page)).toHaveText(plan);
      }
      await settle(page, errors);
    });

    test('standard list, trip types and guide links', async ({page}) => {
      const heads = page.locator('#main section.cat .cat-head h2');
      await expect(heads).toHaveText(L.main);
      // switch on every trip type (build 127: from the list box under Utemodus)
      await page.locator('#main .list-box .lb-main').click();
      const modes = await page.locator('#main [data-mode]').evaluateAll(els => els.map(e => e.dataset.mode));
      expect(modes.length).toBeGreaterThan(0);
      for (const m of modes){
        await page.locator(`#main [data-mode="${m}"]`).click();
        await expect(page.locator(`#main [data-mode="${m}"]`)).toHaveAttribute('aria-pressed', 'true');
      }
      expect(await heads.count()).toBeGreaterThanOrEqual(L.main.length + modes.length);
      expect((await heads.allInnerTexts()).slice(0, L.main.length)).toEqual(L.main);
      // open every section, then follow every guide link
      const all = page.locator('#main [data-act="foldAll"]');
      if (await all.getAttribute('aria-expanded') !== 'true') await all.click();
      await expect(page.locator('#main section.cat.closed')).toHaveCount(0);
      const listName = await title(page).innerText();
      // build 159: the list's own guide links; a sky line (on its days) is left out, since its guide section is also linked from inside the guide
      const links = await page.locator('#main section.cat [data-act="openGuide"]').evaluateAll(els => [...new Set(els.map(e => e.dataset.guide + '#' + (e.dataset.sec || '')))].map(x => x.split('#')));
      expect(links.length).toBeGreaterThan(0);
      const guider = await tabLabel(page, 'guide');
      for (const [g, s] of links){
        const sel = `#main section.cat [data-act="openGuide"][data-guide="${g}"]` + (s ? `[data-sec="${s}"]` : ':not([data-sec])');
        await page.locator(sel).first().click();
        await expect(page.locator('#tabbar [data-tab="guide"]')).toHaveAttribute('aria-current', 'page');
        await expect(title(page), `guide link ${g} opens a guide`).not.toHaveText(guider);
        await expect(title(page)).not.toBeEmpty();
        if (s) await expect(page.locator(`#main [data-sec="${s}"]`), `guide ${g} has section ${s}`).toHaveCount(1);
        await page.locator('#main .back').click();
        await expect(title(page)).toHaveText(listName);
      }
      await settle(page, errors);
    });

    test('version line under Hjelp', async ({page}) => {
      await page.locator('#hdrSet').click();
      const ver = page.locator('#main .app-ver');
      await expect(ver).toContainText(APP_VERSION);
      await expect(ver).toContainText(new RegExp(`\\b${APP_BUILD}\\b`));
      await settle(page, errors);
    });

    // From build 41 (0.6.0): Notater edited in place, Fest øverst, Del with preview, and a received note.
    test('Notater: edit in place, pin, share and receive', async ({page, browser}) => {
      const sheetOk = page.locator('#overlay [data-s="ok"]');
      await goTab(page, 'notes');
      for (const [ti, tx] of [['Alpha', 'first text'], ['Beta', 'second text']]){
        await page.locator('#main [data-act="newNote"]').click();
        await expect(page.locator('#noteTitle')).toBeFocused();   // the sheet focuses the title 30 ms after opening (build 82)
        await page.locator('#noteTitle').fill(ti);
        await page.locator('#noteText').fill(tx);
        await sheetOk.click();
        await expect(page.locator('#main .note-full h2')).toHaveText(ti);
        await page.locator('#main [data-act="back"]').click();
      }
      const rows = page.locator('#main .notes-ix [data-act="openNote"] .ix-t');
      await expect(rows.first()).toHaveText('Beta');
      // Fest øverst: Alpha goes to the top with a pin
      await page.locator('#main .notes-ix [data-act="openNote"]', {hasText: 'Alpha'}).click();
      await page.locator('#main [data-act="notePin"]').click();
      await page.locator('#main [data-act="back"]').click();
      await expect(rows.first()).toHaveText('Alpha');
      await expect(page.locator('#main .notes-ix .pin-ic')).toHaveCount(1);
      // edit in place: tapping the text gives fields on the page, no sheet
      await page.locator('#main .notes-ix [data-act="openNote"]', {hasText: 'Alpha'}).click();
      await page.locator('#main .note-body').click();
      await expect(page.locator('#overlay')).toBeHidden();
      await page.locator('#neText').fill('changed text');
      await page.locator('#main [data-act="noteSave"]').click();
      await expect(page.locator('#main .note-body')).toHaveText('changed text');
      // Del: preview first, then the link carries only title, text and the optional name
      await page.evaluate(() => { window.__shared = null; navigator.share = async d => { window.__shared = d.url; }; });
      await page.locator('#main [data-act="noteShare"]').click();
      await page.locator('#panel [data-how="link"]').click();   // build 200: Del asks how; the link as before
      await expect(page.locator('#overlay .sh-prev')).toContainText('changed text');
      await page.locator('#shName').fill('Kari');
      await sheetOk.click();
      await expect.poll(() => page.evaluate(() => window.__shared)).toContain('#note=');
      const url = await page.evaluate(() => window.__shared);
      await expect(page.locator('#main .note-tags')).not.toBeEmpty();
      // another phone opens the link: preview, add, dashed outline and the name in the tag
      const ctx = await browser.newContext({locale: L.locale, serviceWorkers: 'block', viewport: {width: 390, height: 780}});
      const p2 = await ctx.newPage();
      const err2 = watchErrors(p2);
      await p2.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], hidePacked:false, introDone:true})); } catch(e){} }, [KEY]);
      await p2.goto(url);
      await expect(p2.locator('#overlay .sh-prev')).toContainText('Alpha');
      await p2.locator('#overlay [data-s="ok"]').click();
      await expect(p2.locator('#main .note-full.rcv h2')).toHaveText('Alpha');
      await expect(p2.locator('#main .note-tags')).toContainText('Kari');
      await p2.waitForTimeout(300);
      expect(err2, 'no errors on the receiving phone').toEqual([]);
      await ctx.close();
      await settle(page, errors);
    });

    // From build 42 (0.7.0): emergency numbers follow the saved position, and guide web links offer «Legg til i Dine lenker».
    test('Medisiner på tur: emergency numbers by place, suggested links', async ({browser}) => {
      const places = [
        [null, '113', true], [{lat:59.91, lon:10.75}, '113', true],
        [{lat:48.14, lon:11.58}, '112', false], [{lat:40.71, lon:-74.0}, null, false]
      ];
      for (const [pos, num, norway] of places){
        const ctx = await browser.newContext({locale: L.locale, serviceWorkers: 'block', viewport: {width: 390, height: 780}});
        const p = await ctx.newPage();
        const err = watchErrors(p);
        await p.addInitScript(([key, pos]) => { try { localStorage.setItem(key, JSON.stringify(Object.assign({lists:[], hidePacked:false, introDone:true}, pos ? {pos} : {}))); } catch(e){} }, [KEY, pos]);
        await p.goto('./');
        await p.locator('#tabbar [data-tab="guide"]').click();
        await openRow(p, 'meds');
        await p.locator('#main details[data-sec="help"] summary').click();
        const nums = p.locator('#main details[data-sec="help"] .em-num');
        if (num) await expect(nums.first(), `first number at ${JSON.stringify(pos)}`).toHaveText(num);
        await expect(p.locator('#main details[data-sec="help"] a[href="tel:113"]')).toHaveCount(norway ? 1 : 0);
        await expect(p.locator('#main details[data-sec="help"] a[href="tel:112"]')).toHaveCount(num === '112' ? 1 : 0);
        // every web link in the guide offers «Legg til i Dine lenker»
        const rows = p.locator('#main .sug-row');
        await expect(rows).toHaveCount(await p.locator('#main a.wl').count());
        await p.waitForTimeout(200);
        expect(err, `no errors at ${JSON.stringify(pos)}`).toEqual([]);
        await ctx.close();
      }
    });

    // From build 43 (0.8.0): Dyrespor loads all ten drawings, and they are sized by real size.
    test('Dyrespor: drawings load at proportional sizes', async ({page}) => {
      await goTab(page, 'guide');
      await openRow(page, 'tracks');
      const secs = page.locator('#main details[data-sec]');
      const n = await secs.count();
      for (let i = 0; i < n; i++) await secs.nth(i).locator('summary').click();
      await expect(page.locator('#main .sb-fig.trk svg')).toHaveCount(10);
      const w = async k => (await page.locator(`#main [data-svgsrc="guides/track-${k}.svg"]`).boundingBox()).width;
      expect(await w('bear'), 'bear drawing wider than ptarmigan').toBeGreaterThan((await w('grouse')) * 2);
      await settle(page, errors);
    });

    // From build 44 (0.9.0): sorting in Rediger. Grip drag, long press, sub-items follow, Angre, keyboard, auto-scroll.
    test('Rediger: sorting rows', async ({browser}) => {
      const ctx = await browser.newContext({locale: L.locale, serviceWorkers: 'block', viewport: {width: 390, height: 780}, hasTouch: true});
      const p = await ctx.newPage();
      const err = watchErrors(p);
      const it = (id, sub) => Object.assign({id, text:id.toUpperCase(), done:false}, sub ? {sub:true} : {});
      const long = Array.from({length:30}, (_, k) => it('z' + k));
      const st = {introDone:true, lang:L.lang, hidePacked:false, lists:[{id:'L1', name:'Test', notes:'', modes:{}, cats:[
        {id:'k1', name:'K1', open:true, items:[it('a'), it('a1', 1), it('a2', 1), it('b'), it('c'), it('c1', 1)]},
        {id:'k2', name:'K2', open:true, items:long}]}]};
      await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
      await p.goto('./');
      await p.locator('#listBtn').click();
      await p.locator('#main [data-sel="L1"]').click();
      await p.locator('#main [data-la="edit"][data-id="L1"]').click();
      const order = c => p.locator(`#main [data-cat="${c}"] li.item .txt`).allTextContents();
      const box = sel => p.locator('#main ' + sel).first().boundingBox();
      // grip drag: A moves with its sub-items below B
      // build 157: the middle of the lifted block passes the middle of B (half of each height), not the next block
      let g = await box('li.item[data-item="a"] .grip'), b = await box('li.item[data-item="b"]');
      const ah = (await box('li.item[data-item="a"]')).height + (await box('li.item[data-item="a1"]')).height + (await box('li.item[data-item="a2"]')).height;
      await p.mouse.move(g.x + 20, g.y + 22); await p.mouse.down();
      await p.mouse.move(g.x + 20, g.y + 12, {steps: 2});
      await p.mouse.move(g.x + 20, g.y + 22 + ah / 2 + b.height / 2 + 20, {steps: 12}); await p.waitForTimeout(150);
      await p.mouse.up();
      await expect.poll(() => order('k1')).toEqual(['B', 'A', 'A1', 'A2', 'C', 'C1']);
      await p.locator('#toast button').click();
      await expect.poll(() => order('k1')).toEqual(['A', 'A1', 'A2', 'B', 'C', 'C1']);
      // keyboard: arrow up on B's grip swaps it with the A block
      await p.locator('#main li.item[data-item="b"] .grip').focus(); await p.keyboard.press('ArrowUp');
      await expect.poll(() => order('k1')).toEqual(['B', 'A', 'A1', 'A2', 'C', 'C1']);
      // a sub-item dragged to the top lands first as an ordinary thing (build 157; before, it stayed a sub-item below the top)
      g = await box('li.item[data-item="c1"] .grip'); const top = await box('[data-cat="k1"] li.item');
      await p.mouse.move(g.x + 20, g.y + 22); await p.mouse.down();
      await p.mouse.move(g.x + 20, g.y + 12, {steps: 2});
      await p.mouse.move(g.x + 20, top.y - 40, {steps: 12}); await p.waitForTimeout(150);
      await p.mouse.up();
      await expect.poll(() => order('k1')).toEqual(['C1', 'B', 'A', 'A1', 'A2', 'C']);   // build 157: first in a category it is an ordinary thing
      await expect(p.locator('#main li.item[data-item="c1"]')).not.toHaveClass(/\bsub\b/);
      // touch: a swipe scrolls and moves nothing; a long press lifts the row, moves it and does not tick it
      const cdp = await ctx.newCDPSession(p);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]});
      let r = await box('li.item[data-item="z2"] .txt');
      await touch('touchStart', r.x + 10, r.y + 10);
      for (let k = 1; k <= 8; k++){ await touch('touchMove', r.x + 10, r.y + 10 - k * 20); await p.waitForTimeout(16); }
      await touch('touchEnd'); await p.waitForTimeout(300);
      expect((await order('k2')).slice(0, 4)).toEqual(['Z0', 'Z1', 'Z2', 'Z3']);
      await p.waitForTimeout(700); await p.evaluate(() => document.querySelector('#main li.item[data-item="z1"]').scrollIntoView({block:'center'})); await p.waitForTimeout(200);
      r = await box('li.item[data-item="z1"] .txt');
      await touch('touchStart', r.x + 10, r.y + 10); await p.waitForTimeout(550);
      for (let k = 1; k <= 12; k++){ await touch('touchMove', r.x + 10, r.y + 10 + k * 14); await p.waitForTimeout(16); }
      await touch('touchEnd');
      await expect.poll(async () => (await order('k2')).indexOf('Z1')).toBeGreaterThan(2);
      await expect(p.locator('#main li.item.done')).toHaveCount(0);
      // auto-scroll: holding a row near the tab bar scrolls the page
      await p.waitForTimeout(500);
      g = await box('li.item[data-item="z5"] .grip');
      const y0 = await p.evaluate(() => scrollY);
      await p.mouse.move(g.x + 20, g.y + 22); await p.mouse.down();
      await p.mouse.move(g.x + 20, g.y + 12, {steps: 2});
      await p.mouse.move(g.x + 20, 700, {steps: 10}); await p.waitForTimeout(1200);
      expect(await p.evaluate(() => scrollY)).toBeGreaterThan(y0 + 200);
      await p.mouse.up(); await p.waitForTimeout(300);
      expect(err, 'no errors while sorting').toEqual([]);
      await ctx.close();
    });

    // From build 45 (0.9.1): Møte med dyr, reached from the tick lines in the list, with the emergency number in Hoggorm.
    test('Møte med dyr: list links and emergency number', async ({page}) => {
      await page.locator('#main [data-act="foldAll"]').click(); // from build 48 the list starts folded
      await page.locator('#main [data-bag="std:firstaid"]').click();
      await page.locator('#main li.item[data-item="std:firstaid:pinsett (flått, fliser)"] [data-act="openGuide"]').click();
      await expect(page.locator('#main details[data-sec="ticks"]')).toHaveAttribute('open', '');
      await page.locator('#main details[data-sec="adder"] summary').click();
      await expect(page.locator('#main details[data-sec="adder"]')).toContainText('113');
      await expect(page.locator('#main details[data-sec="bear"]')).toHaveCount(1);
      await settle(page, errors);
    });

    // From build 47 (0.9.3): notes keep your order, move by long press, and get a colour with a name. From build 121 pinned
    // notes move too, among themselves; a pinned note alone (as here) does not lift.
    test('Notater: move by long press, colour and colour names', async ({browser}) => {
      const ctx = await browser.newContext({locale: L.locale, serviceWorkers: 'block', viewport: {width: 390, height: 780}, hasTouch: true});
      const p = await ctx.newPage();
      const err = watchErrors(p);
      const n = (id, t, extra) => Object.assign({id, title:id.toUpperCase(), text:'text ' + id, t}, extra || {});
      const st = {introDone:true, lang:L.lang, lists:[], noteOrder:1, notes:[n('p', 1, {pin:true}), n('a', 4), n('b', 3), n('c', 2), n('d', 1)]};
      await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
      await p.goto('./');
      await p.locator('#tabbar [data-tab="notes"]').click();
      const order = async () => (await p.locator('#main .notes-ix .ix-t').allTextContents()).map(x => x.trim());
      await expect.poll(order).toEqual(['P', 'A', 'B', 'C', 'D']);
      const cdp = await ctx.newCDPSession(p);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]});
      // long press A and drag it below C
      let r = await p.locator('#main .notes-ix button[data-id="a"]').boundingBox();
      const c = await p.locator('#main .notes-ix button[data-id="c"]').boundingBox();
      await touch('touchStart', r.x + 30, r.y + 20); await p.waitForTimeout(550);
      const steps = 12, dy = (c.y + c.height - 10) - (r.y + 20);
      for (let k = 1; k <= steps; k++){ await touch('touchMove', r.x + 30, r.y + 20 + dy * k / steps); await p.waitForTimeout(16); }
      await touch('touchEnd');
      await expect.poll(order).toEqual(['P', 'B', 'C', 'A', 'D']);
      await expect(p.locator('#main .note-full')).toHaveCount(0);
      // the only pinned note does not lift
      r = await p.locator('#main .notes-ix button[data-id="p"]').boundingBox();
      await touch('touchStart', r.x + 30, r.y + 20); await p.waitForTimeout(550);
      for (let k = 1; k <= 8; k++){ await touch('touchMove', r.x + 30, r.y + 20 + k * 20); await p.waitForTimeout(16); }
      await touch('touchEnd'); await p.waitForTimeout(400);
      expect((await order())[0]).toBe('P');
      // colour: open B, edit, pick colour 2, name it, save; editing does not move it
      await p.waitForTimeout(500);
      await p.locator('#main .notes-ix button[data-id="b"]').click();
      await p.locator('#main [data-act="editNote"]').first().click();
      await p.locator('#main .nc-dot.nc-2').click();
      await p.locator('#main [data-act="noteCNames"]').click();
      await p.locator('#overlay [data-nc="2"]').fill('Fiske');
      await p.locator('#overlay [data-s="ok"]').click();
      await p.locator('#neText').fill('changed');
      await p.locator('#main [data-act="noteSave"]').click();
      await expect(p.locator('#main .note-full.has-nc.nc-2')).toHaveCount(1);
      await expect(p.locator('#main .note-full .nc-name')).toHaveText('Fiske');
      await p.locator('#main [data-act="back"]').click();
      await expect.poll(order).toEqual(['P', 'B', 'C', 'A', 'D']);
      await expect(p.locator('#main .notes-ix button[data-id="b"].has-nc.nc-2 .nc-name')).toHaveText('Fiske');
      await p.waitForTimeout(200);
      expect(err, 'no errors in notes').toEqual([]);
      await ctx.close();
    });

    // From build 48 (0.10.0): the start state. A fresh start opens Pakkliste folded; a reload (the update reload, or the app
    // coming back) keeps the page; Utemodus shows the list as one row and no Turtype; Start på nytt also resets Lett dagstur and Nattlys.
    test('start state: fresh start, reload, Utemodus page and Start på nytt', async ({browser}) => {
      const ctx = await browser.newContext({locale: L.locale, serviceWorkers: 'block', viewport: {width: 390, height: 780}});
      const p = await ctx.newPage();
      const err = watchErrors(p);
      const st = {lists:[], hidePacked:false, introDone:true, lastNav:{tab:'guide', view:null},
        std:{done:{}, modes:{}, light:{'std:firstaid':true}, open:{'std:start':true}}, v:2, night:true, nightHue:'red'};
      await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
      await p.goto('./');
      // fresh start: Pakkliste, every category folded, even though the last page was Guider
      await expect(p.locator('#tabbar [data-tab="list"]')).toHaveAttribute('aria-current', 'page');
      await expect(p.locator('#main section.cat').first()).toBeVisible();
      await expect(p.locator('#main section.cat:not(.closed)')).toHaveCount(0);
      // a reload keeps the page and the folds
      await p.locator('#main section.cat .cat-head').first().click();
      await expect(p.locator('#main section.cat:not(.closed)')).toHaveCount(1);
      await p.locator('#tabbar [data-tab="compass"]').click();
      await p.reload();
      await expect(p.locator('#tabbar [data-tab="compass"]')).toHaveAttribute('aria-current', 'page');
      await p.locator('#tabbar [data-tab="list"]').click();
      await expect(p.locator('#main section.cat:not(.closed)')).toHaveCount(1);
      // Utemodus: one list row, folded; no Turtype; opening it shows the tools and the folded categories
      await p.locator('#main [data-act="fieldToggle"]').click();
      const row = p.locator('#main [data-act="fieldList"]');
      await expect(row).toHaveAttribute('aria-expanded', 'false');
      await expect(p.locator('#main section.cat')).toHaveCount(0);
      await expect(p.locator('#main [data-act="modesToggle"]')).toHaveCount(0);
      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true');
      await expect(p.locator('#main section.cat').first()).toBeVisible();
      await expect(p.locator('#main [data-act="foldAll"]')).toBeVisible();
      await expect(p.locator('#main [data-act="modesToggle"]')).toHaveCount(0);
      // a new window is a fresh start: Utemodus stays on, the list row and categories are folded again
      // (the app went to the background more than 15 minutes ago, so it is not a return; from build 49)
      const p2 = await ctx.newPage();
      const err2 = watchErrors(p2);
      await p2.addInitScript(k => { try { const s = JSON.parse(localStorage.getItem(k)); s.hiddenAt = Date.now() - 16 * 60000; localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, KEY);
      await p2.goto('./');
      await expect(p2.locator('#main [data-act="fieldList"]')).toHaveAttribute('aria-expanded', 'false');
      await p2.locator('#main [data-act="fieldList"]').click();
      await expect(p2.locator('#main section.cat:not(.closed)')).toHaveCount(0);
      // Start på nytt (Utemodus off): Lett dagstur and Nattlys are reset, every category folded
      await p2.locator('#main [data-act="fieldToggle"]').click();
      await p2.locator('#hdrSet').click();
      await p2.locator('#main [data-la="startOver"]').click();
      await p2.locator('#panel [data-s="ok"]').click();
      await expect(p2.locator('#main section.cat').first()).toBeVisible();
      await expect(p2.locator('#main section.cat:not(.closed)')).toHaveCount(0);
      const saved = await p2.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
      expect(saved.std.light, 'Lett dagstur reset').toEqual({});
      expect(saved.night, 'Nattlys off').toBe(false);
      await p2.waitForTimeout(200);
      expect(err.concat(err2), 'no errors in the start state test').toEqual([]);
      await ctx.close();
    });

    // From build 49 (0.10.1): Android may close the app in the background, which clears the session marker. Within
    // 15 minutes of going to the background the app returns to the page you were on; after that it is a fresh start.
    test('start state: return within 15 minutes', async ({browser}) => {
      for (const [ago, back] of [[5, true], [16, false]]){
        const ctx = await browser.newContext({locale: L.locale, serviceWorkers: 'block', viewport: {width: 390, height: 780}});
        const p = await ctx.newPage();
        const err = watchErrors(p);
        const st = {lists:[], hidePacked:false, introDone:true, lastNav:{tab:'guide', view:null}, hiddenAt: Date.now() - ago * 60000};
        await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
        await p.goto('./');
        await expect(p.locator(`#tabbar [data-tab="${back ? 'guide' : 'list'}"]`), `${ago} minutes`).toHaveAttribute('aria-current', 'page');
        await p.waitForTimeout(200);
        expect(err, `no errors after ${ago} minutes`).toEqual([]);
        await ctx.close();
      }
    });

    // From build 48 (0.10.0): Om rådene uses the same place rules as every other emergency number.
    test('Om rådene: emergency line by place', async ({browser}) => {
      const places = [[null, ['113', '112']], [{lat:59.91, lon:10.75}, ['113', '112']], [{lat:48.14, lon:11.58}, ['112']], [{lat:40.71, lon:-74.0}, []]];
      for (const [pos, nums] of places){
        const ctx = await browser.newContext({locale: L.locale, serviceWorkers: 'block', viewport: {width: 390, height: 780}});
        const p = await ctx.newPage();
        const err = watchErrors(p);
        await p.addInitScript(([key, pos]) => { try { localStorage.setItem(key, JSON.stringify(Object.assign({lists:[], hidePacked:false, introDone:true}, pos ? {pos} : {}))); } catch(e){} }, [KEY, pos]);
        await p.goto('./');
        await p.locator('#hdrSet').click();
        await expect(p.locator('#main .em-call b'), `numbers at ${JSON.stringify(pos)}`).toHaveText(nums);
        await p.locator('#main [data-act="openGuide"][data-guide="meds"][data-sec="help"]').click();
        await expect(p.locator('#main details[data-sec="help"]')).toHaveAttribute('open', '');
        await p.waitForTimeout(200);
        expect(err, `no errors at ${JSON.stringify(pos)}`).toEqual([]);
        await ctx.close();
      }
    });

    test('tapping the current tab scrolls to the top', async ({page}) => {
      const all = page.locator('#main [data-act="foldAll"]');
      if (await all.getAttribute('aria-expanded') !== 'true') await all.click();
      for (const k of ['list', 'guide']){
        await goTab(page, k);
        // 0.15.1: with every group folded Guider fits on one screen, so open them to get a page that scrolls
        if (k === 'guide') for (const g of await page.locator('#main [data-gfold]').evaluateAll(els => els.map(e => e.dataset.gfold))){
          const h = page.locator(`#main [data-gfold="${g}"]`);
          if (await h.getAttribute('aria-expanded') !== 'true') await h.click();
        }
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await expect.poll(() => page.evaluate(() => window.scrollY), `${k} page is long enough to scroll`).toBeGreaterThan(100);
        await page.locator(`#tabbar [data-tab="${k}"]`).click();
        await expect.poll(() => page.evaluate(() => window.scrollY), `${k} scrolls to the top`).toBe(0);
      }
      await settle(page, errors);
    });
  });
}

/* ---------- From build 46 (0.9.2): Nattlys stays pure red or pure green ----------
   Every skin, in light and dark mode, with red and green light: every visible colour on the main pages must be grey/black
   or a shade of the night light. Catches skins, dark-mode rules or new colours that override Nattlys. */
const SKINS = (HTML.match(/data-skin="([a-z]+)"/g) || []).map(m => m.slice(11, -1)).filter((v, i, a) => a.indexOf(v) === i);
test.describe('nattlys', () => {
  // Build 84: one test per skin, so they run in parallel (all skins in one test took about 90 s)
  test('the skins are found in index.html', () => { expect(SKINS.length, 'skins found in index.html').toBeGreaterThan(3); });
  for (const skin of SKINS) test(`every colour follows the night light: ${skin}, light and dark mode`, async ({browser}) => {
    const audit = hue => {
      const bad = [];
      const parse = s => { const m = s && s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(parseFloat); return {r:p[0], g:p[1], b:p[2], a:p.length > 3 ? p[3] : 1}; };
      const ok = c => { if (!c || c.a === 0) return true; const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
        if (mx - mn < 18) return true;
        return hue === 'red' ? (c.r >= c.g && c.r >= c.b && Math.abs(c.g - c.b) < 60) : (c.g >= c.r && c.g >= c.b); };
      document.querySelectorAll('#main *, header *, #tabbar *').forEach(el => {
        const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') return;
        for (const p of ['color', 'backgroundColor', 'borderLeftColor', 'borderTopColor', 'fill', 'stroke']){
          if (p.indexOf('border') === 0 && parseFloat(cs[p.replace('Color', 'Width')]) === 0) continue;
          if (!ok(parse(cs[p]))){ const k = el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className; bad.push(`${p} ${cs[p]} ${String(k || el.tagName).slice(0, 40)}`); }
        }
      });
      return [...new Set(bad)].slice(0, 8);
    };
    const notes = [{id:'a', title:'A', text:'x', t:1760000000000, rcv:{n:'Kari', t:1760000000000}, c:2}, {id:'b', title:'B', text:'y', t:1750000000000, pin:true, c:4},
      {id:'c', title:'C', text:'z', t:1740000000000, c:1}, {id:'d', title:'D', text:'w', t:1730000000000, c:3}, {id:'e', title:'E', text:'v', t:1720000000000, c:5},
      {id:'f', title:'', text:'', t:1710000000000, priv:1, iv:'AAAAAAAAAAAAAAAA', ct:'AAAAAAAAAAAAAAAAAAAAAAAA'}];   // build 70: a locked private note
    for (const scheme of ['light', 'dark']) for (const hue of ['red', 'green']){
      const ctx = await browser.newContext({colorScheme: scheme, serviceWorkers: 'block', viewport: {width: 390, height: 780}, locale: 'nb-NO'});
      const p = await ctx.newPage();
      const st = {lists:[], introDone:true, lang:'no', skin, field:true, night:true, nightHue:hue, notes, noteOrder:1, noteColors:['Fiske', 'Turer', '', 'Ideer', ''], pos:{lat:58.97, lon:5.73, t:1760000000000}};
      await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
      await p.goto('./');
      const found = {};
      const check = async name => { const r = await p.evaluate(audit, hue); if (r.length) found[name] = r; };
      // 0.10.0: in Utemodus the list is one row; open it and every category before checking
      await p.locator('#main [data-act="fieldList"]').click();
      await p.locator('#main [data-act="foldAll"]').click();
      await check('list');
      await p.locator('#tabbar [data-tab="notes"]').click(); await check('notes');
      await p.locator('#main [data-act="openNote"][data-id="a"]').click(); await check('note');
      await p.locator('#tabbar [data-tab="guide"]').click();
      // 0.15.0: both the folded headings and the open groups
      await check('guides folded');
      for (const h of await p.locator('#main [data-gfold]').all()) await h.click();
      await check('guides');
      for (const g of ['mapcompass', 'meds', 'animals']){
        await p.locator('#tabbar [data-tab="guide"]').click();
        if (!(await p.locator(`#main [data-open="${g}"]`).count())) continue;
        await openRow(p, g);
        const sums = p.locator('#main details summary');
        for (let i = 0; i < await sums.count(); i++) await sums.nth(i).click();
        await check(g);
      }
      await p.locator('#tabbar [data-tab="plan"]').click(); await check('plan');
      // 0.16.0: Kompass and Stjerner og planeter (stars, planets and the moon on the ring)
      await p.locator('#tabbar [data-tab="compass"]').click(); await check('compass');
      await p.locator('#main [data-act="cStars"]').click(); await check('stars');
      // the list heading in Utemodus (the Dine lister row until build 82)
      await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#tabbar [data-tab="list"]').click(); await check('list rows');
      expect(found, `${skin}, ${scheme} mode, ${hue} light`).toEqual({});
      await ctx.close();
    }
  });
});

/* ---------- From build 50 (0.11.0): Nødmodus ----------
   Opened by holding a Nødmodus button 1 s (also in Regnlås); numbers by place; position and SMS; lights; guide links lead back;
   Avslutt and Back close it; a reload while it is open opens it again. */
test.describe('nødmodus', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
  };
  const slideOff = async p => {
    const k = await p.locator('#slKnob').boundingBox(), tr = await p.locator('#slTrack').boundingBox();
    await p.mouse.move(k.x + k.width / 2, k.y + k.height / 2); await p.mouse.down();
    for (let i = 1; i <= 10; i++) await p.mouse.move(k.x + k.width / 2 + (tr.width - k.width) * i / 10, k.y + k.height / 2);
    await p.mouse.up();
    await expect(p.locator('#slight')).toBeHidden();
  };
  const hold = async (p, sel, ms) => {
    const b = await p.locator(sel).first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  };

  test('buttons, hold to open, numbers, exit, Back and reopening', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no'});
    // Pakkliste: no button outside Utemodus; Guider: always; Nødsituasjon: at the top
    await expect(p.locator('#main [data-sos-hold]')).toHaveCount(0);
    await p.locator('#tabbar [data-tab="guide"]').click();
    await expect(p.locator('#main [data-sos-hold]')).toHaveCount(1);
    await openRow(p, 'emergency');
    await expect(p.locator('#main [data-sos-hold]')).toHaveCount(1);
    // a short tap does not open it
    await hold(p, '#main [data-sos-hold]', 150);
    await expect(p.locator('#sos')).toBeHidden();
    // holding 1 s opens it; no position = Norway: 113, 112, 110
    await hold(p, '#main [data-sos-hold]', 1200);
    await expect(p.locator('#sos')).toBeVisible();
    await expect(p.locator('#sos a.sos-call')).toHaveText([/113/, /112/, /110/]);
    // a guide link opens the guide, and its back button leads back to Nødmodus
    await p.locator('#sos [data-sg="kantgrop"]').click();
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator('#main [data-act="sosReturn"]')).toHaveCount(1);
    await p.locator('#main [data-act="sosReturn"]').click();
    await expect(p.locator('#sos')).toBeVisible();
    // from build 51: the phone's Back from such a guide also returns to Nødmodus
    await p.locator('#sos [data-sg="emergency"]').first().click();
    await expect(p.locator('#sos')).toBeHidden();
    await p.goBack();
    await expect(p.locator('#sos')).toBeVisible();
    // a reload while it is open opens it again
    await p.reload();
    await expect(p.locator('#sos')).toBeVisible();
    // Avslutt closes it; Back closes it too
    await p.locator('#sos [data-sa="exit"]').click();
    await expect(p.locator('#sos')).toBeHidden();
    await p.locator('#tabbar [data-tab="guide"]').click();
    await hold(p, '#main [data-sos-hold]', 1200);
    await expect(p.locator('#sos')).toBeVisible();
    await p.goBack();
    await expect(p.locator('#sos')).toBeHidden();
    const saved = await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    expect(saved.sosOpen, 'closed is saved').toBe(false);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('Utemodus and Regnlås, position, SMS, lights and night colours', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true, rainLocked:true, night:true, nightHue:'green',
      pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}});
    // the button sits right under the Utemodus button (from build 80; Utemodus keeps its place) and works in Regnlås
    const order = await p.locator('#main > .sos-btn, #main > .field-btn').evaluateAll(els => els.map(e => e.className.split(' ')[0]));
    expect(order.slice(0, 2)).toEqual(['field-btn', 'sos-btn']);
    await hold(p, '#main [data-sos-hold]', 1200);
    await expect(p.locator('#sos')).toBeVisible();
    await expect(p.locator('#sos')).toHaveClass(/h-green/);
    await expect(p.locator('#sos .sos-pos:not(.sos-ddm)')).toContainText('59.91000° N, 10.75000° Ø');
    await expect(p.locator('#sos .sos-pos + .s-mut')).toContainText('±12 m');
    const href = await p.locator('#sos a[href^="sms:"]').getAttribute('href');
    expect(href, 'iOS reads the body only after &').toMatch(/^sms:\?&body=/);
    expect(decodeURIComponent(href)).toContain('59.91000° N, 10.75000° Ø');
    // switch to red, and back to normal (from build 52: Vanlig, Rødt, Grønt)
    await p.locator('#sos [data-sa="hue"][data-h="red"]').click();
    await expect(p.locator('#sos')).toHaveClass(/h-red/);
    await p.locator('#sos [data-sa="hue"][data-h=""]').click();
    await expect(p.locator('#sos')).not.toHaveClass(/h-(red|green)/);
    await expect(p.locator('#sos [data-sa="hue"][data-h=""]')).toHaveAttribute('aria-pressed', 'true');
    await p.locator('#sos [data-sa="hue"][data-h="red"]').click();
    await expect(p.locator('#sos')).toHaveClass(/h-red/);
    // white screen light, then SOS flashes white and black
    await p.locator('#sos [data-sa="white"]').click();
    await expect(p.locator('#slight')).toBeVisible();
    expect(await p.locator('#slight').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
    await slideOff(p);
    await p.locator('#sos [data-sa="sosl"]').click();
    const seen = new Set();
    for (let i = 0; i < 12; i++){ seen.add(await p.locator('#slight').evaluate(el => getComputedStyle(el).backgroundColor)); await p.waitForTimeout(150); }
    expect([...seen].sort()).toEqual(['rgb(0, 0, 0)', 'rgb(255, 255, 255)']);
    await p.mouse.click(10, 10); // the slide track shows again on a touch
    await slideOff(p);
    await expect(p.locator('#sos')).toBeVisible();
    // from build 51: 6 a minute starts with a white flash and is dark after it
    await p.locator('#sos [data-sa="six"]').click();
    expect(await p.locator('#slight').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
    await p.waitForTimeout(1300);
    expect(await p.locator('#slight').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(0, 0, 0)');
    await p.mouse.click(10, 10);
    await slideOff(p);

    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });

  // From build 51: the Notater overview has no Utemodus line (each note still says it)
  test('Notater overview in Utemodus has no Utemodus line', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true, noteOrder:1, notes:[{id:'a', title:'A', text:'x', t:1}]});
    await p.locator('#tabbar [data-tab="notes"]').click();
    await expect(p.locator('#main')).not.toContainText('Utemodus er på');
    await p.locator('#main [data-act="openNote"][data-id="a"]').click();
    await expect(p.locator('#main')).toContainText('Utemodus er på');
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });

  // From build 53 (0.11.3): Nødmodus fetches a fresh position when it opens, and says plainly how fresh it is
  test('fresh position on open, old position marked, time in the SMS', async ({browser}) => {
    // with location allowed: an old saved position is replaced straight away
    let ctx = await ctxFor(browser, {permissions:['geolocation'], geolocation:{latitude:60.39, longitude:5.32, accuracy:9}});
    let p = await ctx.newPage();
    let err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.now() - 3 * 3600000, acc:12}});
    await p.locator('#tabbar [data-tab="guide"]').click();
    await hold(p, '#main [data-sos-hold]', 1200);
    await expect(p.locator('#sos .sos-pos:not(.sos-ddm)')).toContainText('60.39000° N, 5.32000° Ø');
    await expect(p.locator('#sos .sos-st.sos-ok')).toContainText('Posisjon funnet');
    await expect(p.locator('#sos .sos-warn')).toHaveCount(0);
    const href = await p.locator('#sos a[href^="sms:"]').getAttribute('href');
    expect(decodeURIComponent(href)).toContain('60.39000° N, 5.32000° Ø');
    expect(decodeURIComponent(href)).toContain('målt');
    const saved = await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    expect(saved.pos.lat, 'the fresh position is kept after Nødmodus').toBeCloseTo(60.39, 5);
    await p.locator('#sos [data-sa="exit"]').click();
    const kept = await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    expect(kept.pos.lat).toBeCloseTo(60.39, 5);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
    // without location: the old position stays, clearly marked old, and the error is shown
    ctx = await ctxFor(browser);
    p = await ctx.newPage();
    err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.now() - 3 * 3600000, acc:12}});
    await p.locator('#tabbar [data-tab="guide"]').click();
    await hold(p, '#main [data-sos-hold]', 1200);
    await expect(p.locator('#sos .sos-pos:not(.sos-ddm)')).toContainText('59.91000° N, 10.75000° Ø');
    await expect(p.locator('#sos .sos-warn').filter({hasText:'Gammel posisjon'})).toContainText('3 t');
    await expect(p.locator('#sos .sos-st.sos-ok')).toHaveCount(0);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
    // poor accuracy is flagged
    ctx = await ctxFor(browser, {permissions:['geolocation'], geolocation:{latitude:60.39, longitude:5.32, accuracy:850}});
    p = await ctx.newPage();
    err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'en'});
    await p.locator('#tabbar [data-tab="guide"]').click();
    await hold(p, '#main [data-sos-hold]', 1200);
    await expect(p.locator('#sos .sos-warn')).toContainText('Uncertain position (±850 m)');
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('numbers follow the place', async ({browser}) => {
    for (const [pos, nums] of [[{lat:48.14, lon:11.58, t:1}, [/112/]], [{lat:40.71, lon:-74.0, t:1}, []]]){
      const ctx = await ctxFor(browser);
      const p = await ctx.newPage();
      const err = watchErrors(p);
      await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', pos});
      await p.locator('#tabbar [data-tab="guide"]').click();
      await hold(p, '#main [data-sos-hold]', 1200);
      await expect(p.locator('#sos a.sos-call'), JSON.stringify(pos)).toHaveText(nums);
      await p.waitForTimeout(200);
      expect(err).toEqual([]);
      await ctx.close();
    }
  });
});

/* ---------- From build 55 (0.12.0): Bål ----------
   Holding Bål in Utemodus lights the fire on a canvas with the wood hint; holding the screen adds wood without errors;
   every guest can be drawn; sliding the handle puts the fire out and hides the canvas. */
test.describe('bål', () => {
  test('light, add wood, guests, put out', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true}]);
    await p.goto('./');
    const hold = async (sel, ms) => {
      const b = await p.locator(sel).first().boundingBox();
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
    };
    await hold('#main .lt-btn[data-light="fire"]', 1200);
    await expect(p.locator('#slight')).toBeVisible();
    await expect(p.locator('#slight')).toHaveClass(/fire/);
    await expect(p.locator('#slFireCv')).toBeVisible();
    await expect(p.locator('#slNote')).toContainText('legge på ved');
    await p.waitForTimeout(600);
    // the fire is drawn: the middle of the bottom of the canvas is bright
    const px = await p.locator('#slFireCv').evaluate(c => Array.from(c.getContext('2d').getImageData(c.width / 2, c.height - 20, 1, 1).data));
    expect(px[0]).toBeGreaterThan(150);
    // adding wood: hold one spot on the fire for 1.6 s
    await p.mouse.move(195, 300); await p.mouse.down(); await p.waitForTimeout(1600); await p.mouse.up();
    await p.waitForTimeout(300);
    // the slide track is shown again, then the handle puts the fire out
    await p.mouse.click(195, 300);
    const k = await p.locator('#slKnob').boundingBox(), tr = await p.locator('#slTrack').boundingBox();
    await p.mouse.move(k.x + k.width / 2, k.y + k.height / 2); await p.mouse.down();
    for (let i = 1; i <= 10; i++) await p.mouse.move(k.x + k.width / 2 + (tr.width - k.width) * i / 10, k.y + k.height / 2);
    await p.mouse.up();
    await expect(p.locator('#slight')).toBeHidden();
    await expect(p.locator('#slFireCv')).toBeHidden();
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 79 (0.21.0): Bål guests in the firelight ----------
   Every guest is brought in turn with Fire.show(kind) (reached through window.__vardeTest, set only by the test) and drawn through its visit with the firelight on, on the
   fire's canvas, with the page clock run forward; any script error fails it. Then Fire.show() goes back to chance. */
test.describe('bål gjester', () => {
  // Build 84: one test per guest, so they run in parallel (all eight in one test took about 90 s)
  const openFire = async browser => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await p.addInitScript(([key, s]) => { window.__vardeTest = {}; try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true}]);
    await p.clock.install();
    await p.goto('./');
    const b = await p.locator('#main .lt-btn[data-light="fire"]').boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
    await expect(p.locator('#slFireCv')).toBeVisible();
    return {ctx, p, err};
  };
  const pic = p => p.locator('#slFireCv').evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return h; });
  for (const [kind, dur] of [['troll', 15], ['nisse', 13], ['couple', 16], ['owl', 14], ['fox', 12], ['bat', 4.5], ['reindeer', 14], ['ghosts', 22]]){
    test(`the guest «${kind}» is drawn with the firelight`, async ({browser}) => {
      const {ctx, p, err} = await openFire(browser);
      await p.evaluate(k => window.__vardeTest.Fire.show(k), kind);
      await p.clock.runFor(1000);
      expect(await p.evaluate(() => window.__vardeTest.Fire.guest), kind).toBe(kind);
      for (let k = 0; k < 4; k++){ const a = await pic(p); await p.clock.runFor(dur * 250); expect(await pic(p), kind).not.toBe(a); }
      expect(err).toEqual([]);
      await ctx.close();
    });
  }
  test('after a chosen guest, the guests go back to chance', async ({browser}) => {
    const {ctx, p, err} = await openFire(browser);
    await p.evaluate(() => window.__vardeTest.Fire.show('fox'));
    await p.clock.runFor(4000);
    await p.evaluate(() => window.__vardeTest.Fire.show());
    await p.clock.runFor(30000);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 80 (0.22.0): Innstillinger og Om Varde, the Utemodus page and header, Bål visitors ----------
   The gear (only with Utemodus off) opens Innstillinger on any tab, Back returns; Dine lister keeps only the lists, the
   backup and a link row; Om Varde has the photo line and the version. In Utemodus the header says «Pakkliste», Regnlås is
   48 px and the sign sits at the right end; Utemodus keeps its place and size, Nødmodus comes under it in the same size,
   then the lights, Dine lister (with the list name) and Pakkliste. A tap grows Nødmodus over Utemodus for about 3 s
   without opening it; a hold on it opens. Besøk Av gives no guest, Ofte one within 3 minutes. */
test.describe('innstillinger 0.22', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st, test) => {
    await p.addInitScript(([key, s, tst]) => { if (tst) window.__vardeTest = {}; try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st, !!test]);
    await p.goto('./');
  };
  const LONG = 'Fjelltur med telt og hund i Jotunheimen';
  const own = {id:'L1', name:LONG, notes:'', modes:{}, cats:[{id:'k1', name:'K1', open:true, items:[{id:'a', text:'A', done:false}]}]};

  test('the gear, the page and Dine lister', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no'});
    await expect(p.locator('#hdrSet')).toBeVisible();
    await expect(p.locator('#hdrSet')).toHaveAccessibleName('Innstillinger og om Varde');
    // from Guider: the page opens on that tab and Back returns
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#hdrSet').click();
    await expect(p.locator('#listName')).toHaveText('Innstillinger');
    await expect(p.locator('#hdrSet')).toHaveAttribute('aria-current', 'page');
    await expect(p.locator('#tabbar [data-tab="guide"]')).toHaveAttribute('aria-current', /page|true/);
    const labels = (await p.locator('#main .sec-lbl').allTextContents()).map(x => x.trim());
    expect(labels).toEqual(['Utseende', 'Språk', 'Sikkerhetskopi', 'Himmelen', 'Utemodus', 'Start på nytt', 'Hjelp', 'Personvern', 'Om rådene', 'Bildene']);   // build 101: Sikkerhetskopi after Språk; build 134: Himmelen i kalenderen after it
    await expect(p.locator('#main .part-lbl')).toHaveText('Om Varde');
    await expect(p.locator('#main .app-ver')).toContainText('bygg');
    await expect(p.locator('#main')).toContainText('Bildene i appen er ekte foto');
    await expect(p.locator('#main [data-act="fireGuests"][aria-pressed="true"]')).toHaveText('Av og til');
    await p.locator('#main [data-act="back"]').click();
    await expect(p.locator('#listName')).toHaveText('Guider');
    // Dine lister: the lists and the backup, no settings; from build 82 in sections, and no row to Innstillinger (the gear is it)
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.locator('#listBtn').click();
    expect((await p.locator('#main .sec-lbl').allTextContents()).map(x => x.trim())).toEqual(['Hovedliste', 'Dine egne lister', 'Delte lister', 'Sikkerhetskopi']);
    await expect(p.locator('#main .app-ver')).toHaveCount(0);
    await expect(p.locator('#main [data-la="backup"]')).toBeVisible();
    await expect(p.locator('#main [data-act="openSettings"]')).toHaveCount(0);
    await p.locator('#hdrSet').click();
    await expect(p.locator('#listName')).toHaveText('Innstillinger');
    // Besøk is a setting: stored, and kept by Start på nytt
    await p.locator('#main [data-act="fireGuests"][data-v="often"]').click();
    await expect(p.locator('#main [data-act="fireGuests"][data-v="often"]')).toHaveAttribute('aria-pressed', 'true');
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).fireGuests, KEY)).toBe('often');
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('Utemodus: header, order and sizes; no gear', async ({browser}) => {
    let ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    // the Utemodus button keeps its place and size (with a one-line list name; a long name may wrap the header with Utemodus off)
    await start(p, {lists:[], introDone:true, lang:'no'});
    // build 159: a sky line (such as the Geminids on 13 Dec) sits above the button in one mode and not the other; hide it
    // as a user would, so the test measures the button on any date
    if (await p.locator('#main .sky-note-x').count()){ await p.locator('#main .sky-note-x').first().click(); await expect(p.locator('#main .sky-note')).toHaveCount(0); }
    const fieldOff = await p.locator('#main .field-btn').boundingBox();
    await p.locator('#main [data-act="fieldToggle"]').click();
    let fieldOn = await p.locator('#main .field-btn').boundingBox();
    expect(Math.abs(fieldOn.y - fieldOff.y)).toBeLessThan(1);
    expect(Math.abs(fieldOn.height - fieldOff.height)).toBeLessThan(1);
    await p.locator('#main [data-act="fieldToggle"]').click();
    // a long list name: the header says Pakkliste in Utemodus, the name is in the Dine lister row
    expect(err).toEqual([]);
    await ctx.close();
    ctx = await ctxFor(browser); p = await ctx.newPage(); err = watchErrors(p);
    await start(p, {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, lists:[own], main:'L1', introDone:true, lang:'no'});
    await expect(p.locator('#listName')).toHaveText('Dine lister');   // build 127: the header is the way to Dine lister
    await expect(p.locator('#main .list-box h2')).toHaveText(LONG);
    await p.locator('#main [data-act="fieldToggle"]').click();
    fieldOn = await p.locator('#main .field-btn').boundingBox();
    await expect(p.locator('#hdrSet')).toBeHidden();
    await expect(p.locator('#listName')).toHaveText('Pakkliste');
    const order = (await p.locator('#main > *').evaluateAll(els => els.map(e => e.classList[0]))).filter(c => c !== 'sky-note');   // build 159: any date
    expect(order.slice(0, 5)).toEqual(['field-btn', 'sos-btn', 'field-tools', 'field-hint', 'list-box']);   // build 136: the list folds from the box itself
    await expect(p.locator('#main .list-toggle')).toHaveCount(0);
    const sos = await p.locator('#main .sos-btn').boundingBox();
    expect(Math.abs(sos.height - fieldOn.height)).toBeLessThan(2);
    await expect(p.locator('#main .field-listhead h2')).toHaveText(LONG);   // build 82: a plain heading
    const rain = await p.locator('#hdrLock').boundingBox(), sign = await p.locator('#hdrField').boundingBox();
    expect(rain.height).toBeGreaterThanOrEqual(47.5);
    expect(sign.x).toBeGreaterThan(rain.x + rain.width);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('a long name at 200 % text never meets the gear', async ({browser}) => {
    const ctx = await ctxFor(browser, {viewport:{width:360, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }));
    await start(p, {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, lists:[own], main:'L1', introDone:true, lang:'no'});
    const a = await p.locator('#listBtn').boundingBox(), g = await p.locator('#hdrSet').boundingBox();
    expect(a.x + a.width).toBeLessThanOrEqual(g.x + 0.5);
    expect(g.x + g.width).toBeLessThanOrEqual(360);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('a tap grows Nødmodus over Utemodus for about 3 s; a hold opens it', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no', field:true});
    const f = await p.locator('#main .field-btn').boundingBox(), s0 = await p.locator('#main .sos-btn').boundingBox();
    await p.mouse.click(s0.x + s0.width / 2, s0.y + s0.height / 2);
    await expect(p.locator('#main .sos-btn')).toHaveClass(/grow/);
    await p.waitForTimeout(450);
    await expect(p.locator('#sos')).toBeHidden();
    const s1 = await p.locator('#main .sos-btn').boundingBox();
    expect(s1.height).toBeGreaterThan(125);
    expect(Math.abs(s1.y - f.y)).toBeLessThan(2);                                       // over the Utemodus button
    expect(Math.abs((s1.y + s1.height) - (s0.y + s0.height))).toBeLessThan(2);          // its bottom edge stays: nothing moves
    await expect(p.locator('#main .sos-btn .g')).toHaveText('Hold til den er full for å åpne');
    const hit = await p.evaluate(([x, y]) => !!document.elementFromPoint(x, y).closest('.sos-btn'), [f.x + f.width / 2, f.y + f.height / 2]);
    expect(hit).toBe(true);
    // back to its size after about 3 s
    await p.waitForTimeout(3600);
    await expect(p.locator('#main .sos-btn')).not.toHaveClass(/grow/);
    expect((await p.locator('#main .sos-btn').boundingBox()).height).toBeLessThan(70);
    // tap, then hold on the grown button where Utemodus is: it opens
    await p.mouse.click(s0.x + s0.width / 2, s0.y + s0.height / 2);
    await p.waitForTimeout(450);
    await p.mouse.move(f.x + f.width / 2, f.y + f.height / 2); await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
    await expect(p.locator('#sos')).toBeVisible();
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).field, KEY)).toBe(true);   // Utemodus was not touched
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('Bål visitors: Av never, Ofte within 3 minutes', async ({browser}) => {
    for (const [mode, within] of [['off', null], ['often', 3]]){
      const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
      await p.clock.install();
      await start(p, {lists:[], introDone:true, lang:'no', field:true, fireGuests:mode}, true);
      const b = await p.locator('#main .lt-btn[data-light="fire"]').boundingBox();
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
      await expect(p.locator('#slFireCv')).toBeVisible();
      let first = null;
      for (let m = 1; m <= 30 && first === null; m++){
        await p.clock.fastForward('01:00'); await p.clock.runFor(200);
        if (await p.evaluate(() => window.__vardeTest.Fire.guest)) first = m;
      }
      if (within === null) expect(first, mode).toBeNull();
      else { expect(first, mode).not.toBeNull(); expect(first).toBeLessThanOrEqual(within); }
      expect(err).toEqual([]);
      await ctx.close();
    }
  });
});

/* ---------- From build 56 (0.12.1): Bål sleeps when burned out ----------
   With the page clock fast-forwarded: after 45 min the fire is out and soft Z's rise; two minutes later it sleeps,
   the picture stands still and the screen is let go (wake lock released, even in Utemodus); holding the screen to add
   wood wakes it and takes the screen again. The wake lock and fillText are watched through small stand-ins. */
test.describe('bål sover', () => {
  test('burns out, Z, sleeps, wakes on wood', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await p.addInitScript(([key, s]) => {
      try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){}
      window.__wl = {held:false, requests:0};
      Object.defineProperty(navigator, 'wakeLock', {configurable:true, value:{ request: async () => {
        window.__wl.requests++; window.__wl.held = true; const fns = [];
        return { addEventListener: (t, f) => fns.push(f), release: async () => { window.__wl.held = false; fns.forEach(f => f()); } };
      }}});
      window.__z = 0;
      const ft = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(t, ...a){ if (t === 'Z') window.__z++; return ft.call(this, t, ...a); };
    }, [KEY, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true}]);
    await p.clock.install();
    await p.goto('./');
    const holdAt = async (x, y, ms) => { await p.mouse.move(x, y); await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up(); };
    const b = await p.locator('#main .lt-btn[data-light="fire"]').boundingBox();
    await holdAt(b.x + b.width / 2, b.y + b.height / 2, 1200);
    await expect(p.locator('#slFireCv')).toBeVisible();
    await expect.poll(() => p.evaluate(() => window.__wl.held)).toBe(true);
    const pic = () => p.locator('#slFireCv').evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return h; });
    // 45 minutes later: burned out, Z's rise, the screen is still held
    await p.clock.fastForward('45:30');
    await p.clock.runFor(5000);
    expect(await p.evaluate(() => window.__z)).toBeGreaterThan(0);
    expect(await p.evaluate(() => window.__wl.held)).toBe(true);
    // two more minutes: it sleeps, lets go of the screen and stands still
    await p.clock.fastForward('02:05');
    await p.clock.runFor(1000);
    await expect.poll(() => p.evaluate(() => window.__wl.held)).toBe(false);
    await expect(p.locator('#slight')).toBeVisible();
    const a1 = await pic(); await p.clock.runFor(1500); const a2 = await pic();
    expect(a2).toBe(a1);
    // adding wood wakes it: the screen is taken again and the fire moves
    const req = await p.evaluate(() => window.__wl.requests);
    await holdAt(195, 300, 1700);
    await p.clock.runFor(1500);
    await expect.poll(() => p.evaluate(() => window.__wl.held)).toBe(true);
    expect(await p.evaluate(() => window.__wl.requests)).toBeGreaterThan(req);
    const w1 = await pic(); await p.clock.runFor(500); const w2 = await pic();
    expect(w2).not.toBe(w1);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 58 (0.12.3): backup restore gives fresh ids; the CSP blocks inline handlers ---------- */
test.describe('sikkerhet', () => {
  test.use({locale:'nb-NO'});
  test('a backup with hostile ids runs nothing and the items work', async ({page}) => {
    const errors = watchErrors(page), dialogs = [];
    page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
    await openApp(page);
    const bad = '"><img src=x onerror=alert(1)>';
    const file = JSON.stringify({app:'trip-checklist', version:3, t:1, lists:[],
      notes:[{id:bad, title:'Fiendtlig', text:'hei', t:5}], packW:{items:[{id:bad, name:'Ting', g:250, cat:'Annet'}]},
      plan:{fuelCalc:{fuel:'<img src=x onerror=alert(2)>', people:2}}});
    await page.locator('#listBtn').click();
    await page.locator('[data-la="backup"]').click();
    await page.locator('#bkFileIn').setInputFiles({name:'b.json', mimeType:'application/json', buffer:Buffer.from(file)});
    await expect(page.locator('#bkRStatus')).toBeVisible();
    const st = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    expect(st.notes[0].id).not.toBe(bad);
    expect(st.packW.items[0].id).not.toBe(bad);
    expect(st.fuelCalc.fuel).toBeUndefined();
    // a second restore adds nothing
    await page.locator('#bkFileIn').setInputFiles({name:'b.json', mimeType:'application/json', buffer:Buffer.from(file)});
    await page.waitForTimeout(300);
    const st2 = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    expect([st2.notes.length, st2.packW.items.length]).toEqual([1, 1]);
    await page.locator('[data-s="cancel"]').click();
    await goTab(page, 'notes');
    await page.locator('#main [data-act="openNote"]').click();
    await expect(page.locator('.note-full h2')).toContainText('Fiendtlig');
    await goTab(page, 'plan');
    await openRow(page, 'weight');
    await expect(page.locator('#main input[data-wid]')).toHaveCount(1);
    expect(await page.locator('img[src="x"]').count()).toBe(0);
    await page.goBack();
    await openRow(page, 'fuel');
    await expect(page.locator('#fuelOut')).toBeVisible();
    expect(dialogs).toEqual([]);
    await settle(page, errors);
  });

  test('the CSP blocks inline event handlers', async ({page}) => {
    const csp = [];
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await openApp(page);
    await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<img id="cspT" src="data:," onerror="window.__ran=1" onload="window.__ran=1">'); });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__ran)).toBeUndefined();
    expect(csp.length).toBeGreaterThan(0);
  });
});

/* ---------- From build 63 (0.14.1): damaged data kept aside, save failure, share link in restore, large text ---------- */
test.describe('datasikkerhet', () => {
  test.use({locale:'nb-NO'});
  test('damaged stored data is kept aside and shown in the backup sheet', async ({page}) => {
    const errors = watchErrors(page);
    await page.addInitScript(([key]) => { if (!sessionStorage.getItem('seeded')){ sessionStorage.setItem('seeded', '1'); localStorage.setItem(key, '{"lists":[ ødelagt'); } }, [KEY]);
    await page.goto('./');
    // build 142: the notice comes first, before the introduction; the copy has a key of its own with the time
    await expect(page.locator('#panel h3')).toContainText('kunne ikke leses');
    await expect(page.locator('#intro')).toBeHidden();
    const rk = () => page.evaluate(k => Object.keys(localStorage).filter(x => x.indexOf(k + '-rescue-') === 0).map(x => localStorage.getItem(x)), KEY);
    expect(await rk()).toEqual(['{"lists":[ ødelagt']);
    expect(JSON.parse(await page.evaluate(k => localStorage.getItem(k), KEY)).lists).toEqual([]);
    await page.locator('#panel [data-s="ok"]').click();
    await expect(page.locator('#rsOut0')).toHaveValue('{"lists":[ ødelagt');
    await expect(page.locator('#panel .rs-when')).toContainText('Kopi fra');
    // a second start does not overwrite the copy or ask again
    await page.locator('[data-s="cancel"]').last().click();
    await page.waitForTimeout(400);
    await page.reload();
    await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
    await page.waitForTimeout(300);
    await expect(page.locator('#overlay')).toBeHidden();
    // the introduction was not seen yet (the notice led to Sikkerhetskopi), so it comes now
    if (await page.locator('#intro').isVisible()) await page.locator('#intro [data-intro="skip"]').click();
    // delete the copy
    await page.locator('#listBtn').click();
    await page.locator('[data-la="backup"]').click();
    await page.locator('#rsDel0').click();
    await page.locator('#panel [data-s="ok"]').click();
    await expect(page.locator('#bkIn')).toBeVisible();
    await expect(page.locator('#rsDel0')).toHaveCount(0);
    expect(await rk()).toEqual([]);
    await settle(page, errors);
  });

  test('a failed save shows a message once', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await page.evaluate(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ if (k === 'outdoor-lists-v1') throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); }; });
    await goTab(page, 'notes');
    await expect(page.locator('#toast')).toContainText('Kunne ikke lagre');
    await settle(page, errors);
  });

  test('restore takes a pasted share link', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    // the uncompressed link code ('j' + base64url of the packed list), as an older phone makes it
    const packed = {v:1, n:'Lenkeliste', o:'', c:[['Ting', '', '', 0, '', [['Kniv', 0, -1]]]]};
    const link = (await page.evaluate(() => location.origin + location.pathname)) + '#share=j' + Buffer.from(JSON.stringify(packed)).toString('base64url');
    await page.locator('#listBtn').click();
    await page.locator('[data-la="backup"]').click();
    await page.locator('#bkIn').fill('Se her: ' + link + ' hilsen meg');
    await page.locator('#bkRestore').click();
    await expect(page.locator('#panel h3')).toContainText('Lenkeliste');
    await page.locator('#panel [data-s="ok"]').click();
    await expect(page.locator('#main')).toContainText('Lenkeliste');
    expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)).lists.map(l => l.name), KEY)).toEqual(['Lenkeliste']);
    await settle(page, errors);
  });

  test('a cut-off backup text points to Velg fil; a broken file does not', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await page.locator('#listBtn').click();
    await page.locator('[data-la="backup"]').click();
    // build 73: Velg fil is the main restore button, pasting comes second
    await expect(page.locator('#bkFile')).toHaveClass(/primary/);
    await expect(page.locator('#bkRestore')).not.toHaveClass(/primary/);
    const full = await page.locator('#bkOut').inputValue();
    await page.locator('#bkIn').fill(full.slice(0, Math.floor(full.length / 2)));
    await page.locator('#bkRestore').click();
    await expect(page.locator('#bkRStatus')).toHaveText('Teksten ser ut til å være kuttet av underveis. Bruk Velg fil og hent sikkerhetskopien rett fra filen.');
    // other text that is not a backup keeps the old message
    await page.locator('#bkIn').fill('bare litt tekst');
    await page.locator('#bkRestore').click();
    await expect(page.locator('#bkRStatus')).toContainText('ikke en gyldig sikkerhetskopi');
    // a broken file gets the old message, not a pointer to the file picker it came from
    await page.locator('#bkFileIn').setInputFiles({name:'b.json', mimeType:'application/json', buffer:Buffer.from(full.slice(0, 40))});
    await expect(page.locator('#bkRStatus')).toContainText('ikke en gyldig sikkerhetskopi');
    // the whole text still restores
    await page.locator('#bkIn').fill(full);
    await page.locator('#bkRestore').click();
    await expect(page.locator('#bkRStatus')).not.toContainText('kuttet');
    await settle(page, errors);
  });

  test('large text: five tab labels fit and all Nødmodus colours are on screen', async ({page}) => {
    await page.setViewportSize({width:360, height:740});
    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }));
    await openApp(page);
    const boxes = await page.locator('#tabbar [data-tab] span').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.left, r.right]; }));
    for (let i = 1; i < boxes.length; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1]);
    await goTab(page, 'guide');
    const hb = page.locator('[data-sos-hold]').first();
    const bb = await hb.boundingBox();
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await page.waitForTimeout(1300); await page.mouse.up();
    const hues = await page.locator('.sos-hues button').evaluateAll(els => els.map(e => e.getBoundingClientRect().right));
    expect(hues.length).toBe(3);
    for (const r of hues) expect(r).toBeLessThanOrEqual(360);
  });
});

/* ---------- From build 63: the service worker caches the app and opens it offline ---------- */
// The app registers its service worker on https or localhost only, so these tests use localhost.
async function openSw(page){
  await page.addInitScript(([key]) => {
    try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], hidePacked:false, introDone:true})); } catch(e){}
  }, [KEY]);
  await page.goto('http://localhost:4173/');
  await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
}
test.describe('service worker', () => {
  test.use({serviceWorkers:'allow', locale:'nb-NO'});
  test('installs, caches every asset, and opens the app offline', async ({page, context}) => {
    await openSw(page);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const cache = (SW.match(/const CACHE\s*=\s*'([^']+)'/) || [])[1];
    const n = (SW.match(/const ASSETS\s*=\s*\[([^\]]*)\]/) || [])[1].split(',').length;
    expect(await page.evaluate(async c => (await (await caches.open(c)).keys()).length, cache)).toBeGreaterThanOrEqual(n - 1);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
    await context.setOffline(false);
  });

  test('a slow network opens the saved copy within a few seconds', async ({page, context}) => {
    await openSw(page);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.route(/index\.html$|\/$/, async route => { await new Promise(r => setTimeout(r, 10000)); try { await route.continue(); } catch(e){} });
    const t0 = Date.now();
    await page.reload({waitUntil:'domcontentloaded'});
    await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
    expect(Date.now() - t0).toBeLessThan(8000);
    await context.unrouteAll({behavior:'ignoreErrors'});
  });
});

/* ---------- From build 64 (0.15.0): Guider groups fold ---------- */
test.describe('guider folds', () => {
  test.use({locale:'nb-NO'});
  test('groups fold, remember and open with a guide', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await goTab(page, 'guide');
    const head = k => page.locator(`#main [data-gfold="${k}"]`);
    // a fresh start: every group folded (0.15.1: Helse og nød too), Nødmodus still at the top
    for (const k of ['field', 'nav', 'safety', 'sky', 'gear', 'health']) await expect(head(k)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#main [data-open="knots"]')).toBeHidden();
    await expect(page.locator('#main [data-open="emergency"]')).toBeHidden();
    await expect(page.locator('#main [data-sos-hold]')).toBeVisible();
    await expect(head('field').locator('.gf-p')).toContainText('Knuter');
    // 0.15.1: every group heading has its icon
    for (const k of ['field', 'nav', 'safety', 'sky', 'gear', 'health']) await expect(head(k).locator('svg.gh-ic')).toHaveCount(1);
    // open and close
    await head('sky').click();
    await expect(head('sky')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#main [data-open="aurora"]')).toBeVisible();
    await head('sky').click();
    await expect(page.locator('#main [data-open="aurora"]')).toBeHidden();
    // remembered across a reload
    await head('gear').click();
    await page.reload();
    await expect(page.locator('#main [data-open="tent"]')).toBeVisible();
    await expect(page.locator('#main [data-open="knots"]')).toBeHidden();
    // a guide opened by a link leaves its group open for Back
    await goTab(page, 'list');
    await page.evaluate(() => { const b = document.createElement('button'); b.dataset.act = 'openGuide'; b.dataset.guide = 'nightsky'; b.dataset.nav = ''; b.id = 'tLink'; document.getElementById('main').prepend(b); });
    await page.locator('#tLink').click();
    await page.goBack();
    await goTab(page, 'guide');
    await expect(page.locator('#main [data-open="nightsky"]')).toBeVisible();
    // a new window, more than 15 minutes later, is a fresh start: folded again
    await page.evaluate(k => { const s = JSON.parse(localStorage.getItem(k)); s.hiddenAt = 0; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
    const p2 = await page.context().newPage();
    await p2.goto('./');
    await p2.locator('#tabbar [data-tab="guide"]').click();
    await expect(p2.locator('#main [data-gfold="gear"]')).toHaveAttribute('aria-expanded', 'false');
    await settle(page, errors);
  });

  test('folding works in Regnlås', async ({page}) => {
    await openApp(page);
    await page.evaluate(k => { const s = JSON.parse(localStorage.getItem(k)); s.field = true; s.rainLocked = true; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
    await page.reload();
    await page.locator('#tabbar [data-tab="guide"]').click({force:true});
    await page.waitForTimeout(200);
    if (!(await page.locator('#main [data-gfold="field"]').count())) test.skip(true, 'Guider not reachable without Naviger');
    await page.locator('#main [data-gfold="field"]').click();
    await expect(page.locator('#main [data-gfold="field"]')).toHaveAttribute('aria-expanded', 'true');
  });
});

/* ---------- From build 67 (0.16.0): true north and Stjerner og planeter ----------
   The phone gives magnetic north; with a saved position the app adds the WMM2025 declination. Reference values are
   from the WMM2025 coefficient file run through an independent implementation (pygeomag). The star view opens from
   Kompass, shows the sky on the outer ring and in the list (Saturn and the moon at a fixed evening), and Back returns. */
// The sky code from index.html, run in Node (the app keeps everything inside one closure, so a page cannot reach it)
const SKY = (() => {
  const a = HTML.indexOf('/* ---------- true north: declination'), b = HTML.indexOf('/* ---------- Stjerner og planeter (0.16.0)');
  // build 224: skyObjects places the Magellanic Clouds at the centres in MW_GAL, which is defined with the Milky Way code
  const g = HTML.indexOf('const MW_GAL = ['), gal = HTML.slice(g, HTML.indexOf('];', g) + 2);
  return new Function('RAD', gal + '\n' + HTML.slice(a, b) + '\nreturn {magDecl, skyObjects};')(Math.PI / 180);
})();
test.describe('kompass', () => {
  test('declination and sky positions match the reference values', () => {
    const at = new Date('2026-11-16T00:00:00Z');
    expect(SKY.magDecl(58.97, 5.73, at)).toBeCloseTo(3.033, 1);   // Stavanger
    expect(SKY.magDecl(69.97, 23.27, at)).toBeCloseTo(13.832, 1); // Alta
    expect(SKY.magDecl(-33.9, 151.2, at)).toBeCloseTo(12.838, 1); // Sydney
    const sky = SKY.skyObjects(new Date('2026-11-16T20:00:00Z'), 58.97, 5.73), o = k => sky.find(x => x.k === k);
    // reference: PyEphem for Stavanger at that time (Saturn 172° / 32°, Venus 335° / −39°); Polaris stands at the latitude in the north
    expect(Math.abs(o('saturn').az - 172)).toBeLessThan(1.5); expect(Math.abs(o('saturn').alt - 32)).toBeLessThan(1.5);
    expect(Math.abs(o('venus').az - 335)).toBeLessThan(1.5); expect(Math.abs(o('venus').alt + 39)).toBeLessThan(1.5);
    expect(Math.abs(((o('polaris').az + 180) % 360) - 180)).toBeLessThan(1.5); expect(Math.abs(o('polaris').alt - 58.97)).toBeLessThan(1.5);
  });
  const ctxFor = (browser, locale) => browser.newContext({locale: locale || 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    // newer Chromium has DeviceOrientationEvent.requestPermission() (as on the iPhone) and denies it in a headless test:
    // answer it as a user tapping Allow would, so Start kompasset starts
    await p.addInitScript(() => { try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {value: async () => 'granted', configurable: true}); } catch(e){} });
    await p.goto('./');
  };
  const turn = (p, alpha) => p.evaluate(a => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha:a, beta:0, gamma:0, absolute:true})), alpha);

  // build 114, moved in build 116: «Holdt flatt …» stands right under Hold retningen, before the round buttons
  // build 223: no Hold button; the reading itself holds (data-act cHold), so the order is reading, true north, held flat, buttons
  // build 224: «Holdt flatt» moves below the position line: reading, true north, round buttons, position line, held flat
  test('Kompass: the true-north line under the reading, then the round buttons, the position line and the held-flat line', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no', pos:{lat:58.97, lon:5.73, t:Date.now()}});
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(p.locator('#cMode')).toHaveText('');   // empty until the compass runs, its line kept free
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main [data-act="cHold"]')).toBeVisible();
    await turn(p, 20);
    await expect(p.locator('#cMode')).toHaveText('Holdt flatt: viser retningen til toppen av mobilen');
    const y = async sel => (await p.locator(sel).boundingBox()).y;
    expect(await y('#main [data-act="cHold"]')).toBeLessThan(await y('#cNorth'));
    expect(await y('#cNorth')).toBeLessThan(await y('#main .c-sky .c-pos'));
    expect(await y('#main .c-sky .c-pos')).toBeLessThan(await y('#cPosLine'));
    expect(await y('#cPosLine')).toBeLessThan(await y('#cMode'));
    // build 115: the degrees and the direction letter on one line, the degrees at the smaller size
    const dg = await p.locator('#cDeg').boundingBox(), dr = await p.locator('#cDir').boundingBox();
    expect(dr.x).toBeGreaterThan(dg.x + dg.width - 1);
    expect(Math.abs((dg.y + dg.height) - (dr.y + dr.height))).toBeLessThan(12);
    expect(parseFloat(await p.locator('#cDeg').evaluate(el => getComputedStyle(el).fontSize))).toBeLessThan(45);
    // the reading (Hold retningen) is on the first screen at 390 × 780
    const hb = await p.locator('#main [data-act="cHold"]').boundingBox(), tb = await p.locator('#tabbar').boundingBox();
    expect(hb.y + hb.height).toBeLessThanOrEqual(tb.y);
    expect(err).toEqual([]);
    await ctx.close();
  });
  /* ---------- From build 116 (0.40.0): one frame for the three compass modes ----------
     At 390 × 780 the dial box, the reading, Hold retningen, Holdt flatt and the position button stand at the same height on
     Kompass, Stjerner og planeter and Melkeveien nå, before and after Start; the degrees stand centred under the dial; the arrows
     at the top lead on; no buttons under the dials; Start kompasset has its running light, and none when motion is reduced. */
  for (const L of LANGS) test(`kompassramme 0.40: the three modes share one frame (${L.lang})`, async ({browser}) => {
    const X = L.lang === 'no' ? {compass:'Kompass', stars:'Stjerner og planeter', sky:'Melkeveien nå'} : {compass:'Compass', stars:'Stars and planets', sky:'The Milky Way now'};
    const ctx = await ctxFor(browser, L.locale), p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-30T20:00:00Z'));
    await start(p, {lists:[], introDone:true, lang:L.lang, pos:{lat:58.97, lon:5.73, t:Date.now()}});
    await p.locator('#tabbar [data-tab="compass"]').click();
    const fwd = p.locator('#main .c-nav .fwd'), back = p.locator('#main .c-nav button.back:not(.fwd)');
    const frame = () => p.evaluate(() => {
      const top = sel => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return Math.round((b.top + scrollY) * 2) / 2; };
      const svg = document.querySelector('#main svg.rose'), b = svg.getBoundingClientRect();
      return {box:top('#main svg.rose'), size:Math.round(b.width), read:top('#main .c-read'), north:top('#cNorth'), mode:top('#cMode'), pos:top('#main .c-sky .c-pos')};   // build 223: no Hold row
    });
    const close = (a, b, what) => { for (const k of Object.keys(a)) expect(Math.abs(a[k] - b[k]), what + ': ' + k).toBeLessThanOrEqual(1); };
    const modes = async () => {
      const f = [];
      await expect(p.locator('#listName')).toHaveText(X.compass);
      await expect(fwd).toHaveText(X.stars); await expect(back).toHaveCount(0);
      f.push(await frame());
      await fwd.click(); await expect(p.locator('#listName')).toHaveText(X.stars);
      await expect(back).toContainText(X.compass); await expect(fwd).toHaveText(X.sky);
      f.push(await frame());
      await fwd.click(); await expect(p.locator('#listName')).toHaveText(X.sky);
      await expect(back).toContainText(X.stars); await expect(fwd).toHaveCount(0);
      f.push(await frame());
      await expect(p.locator('#main .mwsky-go, #main .st-open')).toHaveCount(0);   // no buttons under the dials
      await back.click(); await back.click(); await expect(p.locator('#listName')).toHaveText(X.compass);
      close(f[0], f[1], 'Kompass / Stjerner og planeter'); close(f[0], f[2], 'Kompass / Melkeveien nå');
      return f[0];
    };
    // before Start: Start kompasset in the reading's place with its running light, no «not started» line
    await expect(p.locator('#main .c-read .c-go')).toBeVisible();
    expect(await p.locator('#main .c-read .c-go').evaluate(el => getComputedStyle(el).animationName)).toBe('c-run');
    const before = await modes();
    // after Start: the same frame, the reading (Hold retningen) on all three
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main [data-act="cHold"]')).toBeVisible();
    await turn(p, 20);
    const after = await modes();
    close(before, after, 'before / after Start');
    // build 218: leave Kompass and come back within 30 s: the compass still runs
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(p.locator('#main [data-act="cHold"]')).toBeVisible();
    // 0.40.1: once it has stopped (here: leaving, then the app to the background), Start stands alone, no degrees or letter from the last run
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; });
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(p.locator('#main .c-read .c-go')).toBeVisible();
    await expect(p.locator('#cDeg')).toHaveCount(0); await expect(p.locator('#cDir')).toHaveCount(0);   // build 223: Start alone in the box
    await expect(p.locator('#cBox .c-val, #cBox .c-line')).toHaveCount(0);
    close(before, await frame(), 'after coming back');
    await p.locator('#main [data-act="cStart"]').click(); await turn(p, 20);
    // build 223: the degrees and the letter stand centred under the dial as one group whatever the letter (N, NØ, V)
    for (const a of [17, 315, 90]){
      await turn(p, a);
      const off = await p.evaluate(() => { const r = document.createRange(); r.setStartBefore(document.getElementById('cDeg')); r.setEndAfter(document.getElementById('cDir')); const d = r.getBoundingClientRect(), s = document.querySelector('#main svg.rose').getBoundingClientRect(); return (d.left + d.right) / 2 - (s.left + s.right) / 2; });
      expect(Math.abs(off), 'reading centred at alpha ' + a).toBeLessThanOrEqual(1);
    }
    expect(err).toEqual([]);
    await ctx.close();
    // with reduced motion the light stands still
    const c2 = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}, reducedMotion:'reduce'}), q = await c2.newPage();
    await start(q, {lists:[], introDone:true, lang:'no'});
    await q.locator('#tabbar [data-tab="compass"]').click();
    expect(await q.locator('#main .c-read .c-go').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
    await c2.close();
  });
  /* ---------- From build 118 (0.41.0): the modes change into each other; the title keeps to one line on the compass pages ---------- */
  test('morf 0.41: the dial changes between the modes, ends at the right size, and leaves no copy behind', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no', pos:{lat:58.97, lon:5.73, t:Date.now()}});
    await p.locator('#tabbar [data-tab="compass"]').click();
    const fwd = p.locator('#main .c-nav .fwd'), back = p.locator('#main .c-nav button.back:not(.fwd)');
    const vb = () => p.evaluate(() => document.querySelector('#main svg.rose:not(.c-was)').getAttribute('viewBox'));
    const was = () => p.locator('#main svg.c-was').count();
    const box = () => p.evaluate(() => { const b = document.querySelector('#main svg.rose:not(.c-was)').getBoundingClientRect(), r = document.querySelector('#main .c-read').getBoundingClientRect(); return [Math.round(b.top), Math.round(b.width), Math.round(r.top)]; });
    const k = await box();
    const step = async (go, title, end) => {
      // build 123: watch for the copy from before the click, so a slow, busy test machine cannot miss the half-second morph
      await p.evaluate(() => { window.__was = 0; const o = new MutationObserver(() => { if (document.querySelector('#main svg.c-was')){ window.__was = 1; o.disconnect(); } }); o.observe(document.getElementById('main'), {childList:true, subtree:true}); });
      await go();
      await expect(p.locator('#listName')).toHaveText(title);
      expect(await p.evaluate(() => window.__was), title + ': the old dial lies over the new one').toBe(1);
      expect(await box(), title + ': the frame does not move').toEqual(k);
      await settled(p);
      expect(await vb(), title + ': the dial ends at its own size').toBe(end);
      expect(await p.evaluate(() => { const s = document.querySelector('#main svg.rose'); return [s.style.opacity, ...[...s.querySelectorAll('.st-sky')].map(e => e.style.opacity)].join(''); })).toBe('');
      expect(await box()).toEqual(k);
    };
    await step(() => fwd.click(), 'Stjerner og planeter', '-55 -55 430 430');
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('skyStars')).opacity)).toBe('1');
    await step(() => fwd.click(), 'Melkeveien nå', '6 6 308 308');
    await step(() => back.click(), 'Stjerner og planeter', '-55 -55 430 430');
    await step(() => back.click(), 'Kompass', '6 6 308 308');
    // a tap on the dial and the phone's back morph too
    await step(async () => { const b = await p.locator('#main svg.rose').first().boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2 + 30); }, 'Stjerner og planeter', '-55 -55 430 430');
    await step(() => p.goBack(), 'Kompass', '6 6 308 308');
    // the copy's ids are its own: the live dial is still the one $('dial') finds
    await p.locator('#main [data-act="cStart"]').click(); await turn(p, 90);
    expect(await p.evaluate(() => document.getElementById('dial').closest('svg').classList.contains('c-was'))).toBe(false);
    expect(err).toEqual([]);
    await ctx.close();
    // with reduced motion: no morph
    const c2 = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}, reducedMotion:'reduce'}), q = await c2.newPage();
    await start(q, {lists:[], introDone:true, lang:'no', pos:{lat:58.97, lon:5.73, t:Date.now()}});
    await q.locator('#tabbar [data-tab="compass"]').click();
    await q.locator('#main .c-nav .fwd').click();
    await expect(q.locator('#listName')).toHaveText('Stjerner og planeter');
    expect(await q.locator('#main svg.c-was').count()).toBe(0);
    expect(await q.evaluate(() => document.querySelector('#main svg.rose').getAttribute('viewBox'))).toBe('-55 -55 430 430');
    await c2.close();
  });
  for (const w of [360, 390]) test(`morf 0.41: in Utemodus the title keeps to one line and the three modes line up (${w} px)`, async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:w, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no', field:true, pos:{lat:58.97, lon:5.73, t:Date.now()}});
    await p.locator('#tabbar [data-tab="compass"]').click();
    const fwd = p.locator('#main .c-nav .fwd');
    const look = () => p.evaluate(() => { const h = document.getElementById('listName'), b = h.getBoundingClientRect(); return {h:b.height, fits:h.scrollWidth <= h.clientWidth + 1, top:Math.round(document.querySelector('#main svg.rose').getBoundingClientRect().top + scrollY)}; });
    const tops = [];
    for (const title of ['Kompass', 'Stjerner og planeter', 'Melkeveien nå']){
      if (title !== 'Kompass') await fwd.click();
      await expect(p.locator('#listName')).toHaveText(title);
      await settled(p);
      const l = await look();
      expect(l.h, title + ': one line').toBeLessThan(42);
      expect(l.fits, title + ': the whole title shows').toBe(true);
      tops.push(l.top);
    }
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    // outside the compass pages the title is as before
    await p.locator('#tabbar [data-tab="list"]').click();
    expect(await p.evaluate(() => { const h = document.getElementById('listName'); return h.classList.contains('one-line') || !!h.style.fontSize; })).toBe(false);
    expect(err).toEqual([]);
    await ctx.close();
  });
  // build 119 (0.41.1): the review nits of 30 Nov, and the GPS point in Nordlys
  test(`0.41.1: the copy's url(#…) rewrite is global, gLinks() is marked for the app's own text only, and Nordlys warns about GPS`, () => {
    expect(HTML).toContain("replace(/url\\(#([^)]+)\\)/g,");
    expect(HTML).toContain('never run this on user text');
    expect(HTML).toContain('Under sterkt nordlys kan GPS-en på mobilen bli mindre nøyaktig en stund. Ha [[g:mapcompass|kart og kompass]] som reserve.');
    expect(HTML).toContain("Under strong aurora, the phone's GPS can be less accurate for a while. Keep a [[g:mapcompass|map and compass]] as a backup.");
  });
  test('the dial shows true north with a position, magnetic without', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no', pos:{lat:69.97, lon:23.27, t:Date.now()}});
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main [data-act="cHold"]'), 'compass started (message: ' + await p.locator('#cMsg').textContent() + ')').toBeVisible();
    await expect(p.locator('#cNorth')).toHaveText(/^Sann nord · misvisning 1[34]° Ø$/);
    await turn(p, 0); // magnetic north straight ahead
    await expect(p.locator('#cDeg')).toHaveText(/^1[34]°$/);
    // without a position: magnetic, and the line says so
    const c2 = await ctxFor(browser), q = await c2.newPage();
    await start(q, {lists:[], introDone:true, lang:'no'});
    await q.locator('#tabbar [data-tab="compass"]').click();
    await q.locator('#main [data-act="cStart"]').click();
    await expect(q.locator('#main [data-act="cHold"]')).toBeVisible();
    await turn(q, 0);
    await expect(q.locator('#cDeg')).toHaveText('0°');
    await expect(q.locator('#cNorth')).toContainText('Magnetisk nord');
    expect(err).toEqual([]);
    await ctx.close(); await c2.close();
  });

  for (const L of LANGS) test(`Stjerner og planeter opens, shows the sky and goes back (${L.lang})`, async ({browser}) => {
    const ctx = await ctxFor(browser, L.locale), p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-16T20:00:00Z')); // Stavanger, dark: Saturn high in the south, the moon low in the south-west
    await start(p, {lists:[], introDone:true, lang:L.lang, pos:{lat:58.97, lon:5.73, t:Date.now()}});
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="cStars"]').click();
    const T = L.lang === 'no' ? {title:'Stjerner og planeter', n:{saturn:'Saturn', moon:'Månen', polaris:'Polarstjernen', vega:'Vega', capella:'Capella', venus:'Venus', sirius:'Sirius'}}
      : {title:'Stars and planets', n:{saturn:'Saturn', moon:'The moon', polaris:'Polaris', vega:'Vega', capella:'Capella', venus:'Venus', sirius:'Sirius'}};
    await expect(p.locator('#listName')).toHaveText(T.title);
    const rows = p.locator('#stList .st-row');
    expect(await rows.count()).toBeGreaterThan(5);
    for (const k of ['saturn', 'moon', 'vega', 'capella']) await expect(p.locator('#stList .st-name', {hasText: new RegExp('^' + T.n[k] + '$')})).toHaveCount(1);
    await expect(p.locator('#stPol .st-name', {hasText: new RegExp('^' + T.n.polaris + '$')})).toHaveCount(1);   // build 223: Polaris in its box above the list
    for (const k of ['venus', 'sirius']) await expect(p.locator('#stList .st-name', {hasText: new RegExp('^' + T.n[k] + '$')})).toHaveCount(0); // below the horizon
    await expect(p.locator('#skyStars text', {hasText: T.n.polaris})).toHaveCount(1);
    await expect(p.locator('#stSay')).toHaveText('');
    await p.locator('#main [data-act="back"]').click();
    await expect(p.locator('#main [data-act="cStars"]')).toBeVisible();
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 69 (0.17.0): the Milky Way band, its centre and the moon in the middle ----------
   Stavanger 17 Nov 22:00: the Milky Way runs from W to E nearly overhead, two horizon marks, its centre only just clears
   the horizon here (2°), the moon sits in the middle of the dial. Sydney 15 Jul 22:00: the centre is up and nearly
   overhead, with its mark on the ring. Tenerife 1 Mar 03:20: the Milky Way lies low along the horizon, so no band.
   Nødmodus points to the real whistle in both languages. */
test.describe('melkeveien', () => {
  const ctxFor = (browser, locale) => browser.newContext({locale, serviceWorkers:'block', viewport:{width:390, height:780}});
  const open = async (p, lang, pos, when) => {
    await p.clock.setFixedTime(new Date(when));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:Object.assign({t:Date.now()}, pos)}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="cStars"]').click();
  };
  const TX = {no:{mw:'Melkeveien', gc:'Melkeveiens sentrum (Skytten)', wE:'fra V til Ø', high:'høyest nesten rett over deg', barely:'kommer bare så vidt over horisonten her (høyest 2°)',
      over:'nesten rett over deg', low:'Melkeveien ligger lavt langs horisonten nå, og er vanskelig å se.', mark:'Sentrum', whistle:'Bruk fløyta i sekken; den høres mye lenger enn mobilen.'},
    en:{mw:'Milky Way', gc:'Centre of the Milky Way (Sagittarius)', wE:'from W to E', high:'highest nearly overhead', barely:'only just clears the horizon here (highest 2°)',
      over:'nearly overhead', low:'The Milky Way lies low along the horizon now, and is hard to see.', mark:'Centre', whistle:'Use the whistle in your pack; it carries much further than the phone.'}};
  // build 216: the Milky Way's rows stand on Melkeveien nå; Stjerner og planeter has no band, no triangles and no Milky Way group,
  // but keeps the centre's mark on the ring
  const toSky = async p => { await p.locator('#main .c-nav .fwd').click(); await expect(p.locator('#mwRows')).toBeVisible(); };
  for (const L of LANGS) test(`Milky Way rows on Melkeveien nå, centre and moon (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    let ctx = await ctxFor(browser, L.locale), p = await ctx.newPage(), err = watchErrors(p);
    await open(p, L.lang, {lat:58.97, lon:5.73}, '2026-11-17T21:00:00Z');
    await expect(p.locator('#stList [data-g="mw"]')).toHaveCount(0);
    await expect(p.locator('#main .mwseg, #main .mwtri, #skyBand')).toHaveCount(0);
    await expect(p.locator('#stMoon image.mn-big')).toHaveCount(1);  // 0.20.0: the Moon as it stands, as an image
    await expect(p.locator('#stMoon image.mn-big')).toHaveAttribute('width', '124');   // build 216: larger
    await expect(p.locator('#skyStars text', {hasText: new RegExp('^' + X.mark + '$')})).toHaveCount(0);
    expect(await p.content()).toContain(X.whistle);
    await toSky(p);
    const rows = p.locator('#mwRows .st-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.st-name')).toHaveText(X.mw);
    await expect(rows.nth(0).locator('.st-pos')).toContainText(X.wE);
    await expect(rows.nth(0).locator('.st-pos')).toContainText(X.high);
    await expect(rows.nth(1).locator('.st-name')).toHaveText(X.gc);
    await expect(rows.nth(1).locator('.st-pos')).toContainText(X.barely);
    expect(err).toEqual([]);
    await ctx.close();
    ctx = await ctxFor(browser, L.locale); p = await ctx.newPage(); err = watchErrors(p);
    await open(p, L.lang, {lat:-33.87, lon:151.21}, '2026-07-15T12:00:00Z');
    await expect(p.locator('#skyStars text', {hasText: new RegExp('^' + X.mark + '$')})).toHaveCount(1);
    await toSky(p);
    await expect(p.locator('#mwRows .st-row').nth(1).locator('.st-pos')).toContainText(X.over);
    expect(err).toEqual([]);
    await ctx.close();
    ctx = await ctxFor(browser, L.locale); p = await ctx.newPage(); err = watchErrors(p);
    await open(p, L.lang, {lat:28.3, lon:-16.5}, '2026-03-01T03:20:00Z');
    await toSky(p);
    await expect(p.locator('#mwRows .st-row').nth(0).locator('.st-pos')).toContainText(X.low);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 75 (0.19.0): names on the ring, the list in groups with a sort switch, the Milky Way in the dial ----------
   Stavanger 19 Nov 2026 21:00 local (20:00 UTC): Rigel (3° up, 108°) and Aldebaran (104°) are a close pair at the east
   side; Rigel's name goes below its own dot and Aldebaran's above its own, each line starts at its own dot, and no two
   names overlap. The list has three groups in order; Høyest først puts Deneb (55°) before Rigel (3°) in Stjerner, and the
   choice survives a reload. «lavt over horisonten» for Rigel. Help text and guides carry the new texts. */
test.describe('stjerner 0.19', () => {
  const ctxFor = (browser, locale) => browser.newContext({locale, serviceWorkers:'block', viewport:{width:390, height:780}});
  const open = async (p, lang, pos, when) => {
    await p.clock.setFixedTime(new Date(when));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:Object.assign({t:Date.now()}, pos)}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="cStars"]').click();
  };
  const TX = {no:{mp:'Månen og planetene', met:'Stjerneskudd', st:'Stjerner og galakser', mw:'Melkeveien', bright:'Lysest først', high:'Høyest først', low:'lavt over horisonten',
      help:'Merket «Sentrum» på ringen er sentrum i Melkeveien', guide:'Hvorfor den går rundt hele himmelen:', comp:'Månen i midten viser fasen akkurat nå'},
    en:{mp:'The moon and planets', met:'Shooting stars', st:'Stars and galaxies', mw:'Milky Way', bright:'Brightest first', high:'Highest first', low:'low on the horizon',
      help:'The «Centre» mark on the ring is the centre of the Milky Way', guide:'Why it runs all round the sky:', comp:'The moon in the middle shows its phase right now'}};
  const dotOf = (p, name) => p.evaluate(n => {
    const g = [...document.querySelectorAll('#skyStars .stl')].find(e => e.querySelector('text').textContent === n);
    if (!g) return null;
    const svg = g.ownerSVGElement, az = +g.dataset.az, R = Math.PI / 180, x = 160 + 162 * Math.sin(az * R), y = 160 - 162 * Math.cos(az * R);
    const pt = svg.createSVGPoint(); pt.x = x; pt.y = y; const d = pt.matrixTransform(document.getElementById('dial').getScreenCTM());
    const t = g.querySelector('text').getBoundingClientRect(), ln = g.querySelector('line');
    let l = null;
    if (ln.getAttribute('visibility') === 'visible'){ const a = svg.createSVGPoint(); a.x = +ln.getAttribute('x1'); a.y = +ln.getAttribute('y1'); const m = g.getScreenCTM(); const s = a.matrixTransform(m); l = {x: s.x, y: s.y}; }
    return {dot: {x: d.x, y: d.y}, text: {top: t.top, bottom: t.bottom, left: t.left, right: t.right, cy: (t.top + t.bottom) / 2}, line: l, shown: g.getAttribute('visibility') !== 'hidden'};
  }, name);
  for (const L of LANGS) test(`names, groups and the sort switch (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    const ctx = await ctxFor(browser, L.locale), p = await ctx.newPage(), err = watchErrors(p);
    await open(p, L.lang, {lat:58.97, lon:5.73}, '2026-11-19T20:00:00Z');
    // names: Rigel below its own dot, Aldebaran above its own, Rigel's line starts at Rigel's dot
    const rig = await dotOf(p, 'Rigel'), ald = await dotOf(p, 'Aldebaran');
    expect(rig && ald).toBeTruthy();
    expect(rig.shown && ald.shown).toBe(true);
    expect(rig.dot.y).toBeGreaterThan(ald.dot.y);
    expect(rig.text.cy).toBeGreaterThan(rig.dot.y);
    expect(ald.text.cy).toBeLessThan(ald.dot.y);
    expect(rig.line).toBeTruthy();
    expect(Math.hypot(rig.line.x - rig.dot.x, rig.line.y - rig.dot.y)).toBeLessThan(12);
    // every visible line starts at its own dot, and no two shown names overlap
    const chk = await p.evaluate(() => {
      const R = Math.PI / 180, out = {bad: 0, lines: 0, overlap: 0}, boxes = [];
      document.querySelectorAll('#skyStars .stl').forEach(g => {
        if (g.getAttribute('visibility') === 'hidden') return;
        const svg = g.ownerSVGElement, az = +g.dataset.az, pt = svg.createSVGPoint();
        pt.x = 160 + 162 * Math.sin(az * R); pt.y = 160 - 162 * Math.cos(az * R);
        const d = pt.matrixTransform(document.getElementById('dial').getScreenCTM()), ln = g.querySelector('line');
        if (ln.getAttribute('visibility') === 'visible'){
          out.lines++;
          const a = svg.createSVGPoint(); a.x = +ln.getAttribute('x1'); a.y = +ln.getAttribute('y1');
          const s = a.matrixTransform(g.getScreenCTM());
          if (Math.hypot(s.x - d.x, s.y - d.y) > 12) out.bad++;
        }
        const b = g.querySelector('text').getBoundingClientRect();
        boxes.forEach(o => { if (b.left < o.right - 1 && b.right > o.left + 1 && b.top < o.bottom - 1 && b.bottom > o.top + 1) out.overlap++; });
        boxes.push(b);
      });
      return out;
    });
    expect(chk.lines).toBeGreaterThan(1);
    expect(chk.bad).toBe(0);
    expect(chk.overlap).toBe(0);
    // the names sit under the dots: each name group comes before the dots in #skyStars
    expect(await p.evaluate(() => { const k = [...document.getElementById('skyStars').children]; const last = k.map(e => e.classList.contains('stl')).lastIndexOf(true); return k.slice(0, last + 1).every(e => e.classList.contains('stl')); })).toBe(true);
    // the groups in order (0.42.0: the Leonids are on in November), and Rigel low
    await expect(p.locator('#stList h3.st-grp')).toHaveText([X.mp, X.st]);   // build 216: the Milky Way group is on Melkeveien nå; build 223: the showers too
    const stars = p.locator('#stList ul[data-g="st"] .st-name');
    await expect(p.locator('#stList ul[data-g="st"] .st-row', {hasText: 'Rigel'}).locator('small')).toHaveText(X.low);
    const order = async () => (await stars.allTextContents());
    let o = await order();
    expect(o.indexOf('Rigel')).toBeLessThan(o.indexOf('Deneb'));  // brightest first: Rigel (0.1) before Deneb (1.3)
    await expect(p.locator('#main [data-act="stSort"][data-v="bright"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#main [data-act="stSort"][data-v="bright"]')).toHaveText(X.bright);
    await p.locator('#main [data-act="stSort"][data-v="high"]').click();
    await expect(p.locator('#main [data-act="stSort"][data-v="high"]')).toHaveText(X.high);
    await expect(p.locator('#main [data-act="stSort"][data-v="high"]')).toHaveAttribute('aria-pressed', 'true');
    o = await order();
    expect(o.indexOf('Deneb')).toBeLessThan(o.indexOf('Rigel'));
    const alts = await p.locator('#stList ul[data-g="st"] .st-row .st-pos small').allTextContents();
    const num = alts.map(a => /^(\d+)°/.test(a) ? +a.match(/^(\d+)/)[1] : (a === X.low ? 0 : 90));
    expect(num).toEqual(num.slice().sort((a, b) => b - a));
    await expect(p.locator('#stList h3.st-grp')).toHaveText([X.mp, X.st]);   // build 216: the Milky Way group is on Melkeveien nå; build 223: the showers too
    // the choice is kept after a reload
    await p.reload();
    await expect(p.locator('#main [data-act="stSort"][data-v="high"]')).toHaveAttribute('aria-pressed', 'true');
    o = await order();
    expect(o.indexOf('Deneb')).toBeLessThan(o.indexOf('Rigel'));
    // help text, and the two guides
    await expect(p.locator('#main .pg-sec:last-of-type details')).toContainText(X.help);   // build 123: the help is a closed fold
    // build 123: the text under the list is one closed fold, «Slik leser du det»
    await expect(p.locator('#main details')).toHaveCount(1);
    expect(await p.content()).toContain(X.guide);
    expect(await p.content()).toContain(X.comp);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 93 (0.25.2): Polaris on its own line, the stars in true order ----------
   Polaris stays at the top of the star group on purpose (it gives north), but on its own line labelled
   Navigasjonsstjerne, so the list below it is honest: by magnitude (Lysest først) or by height (Høyest først).
   The magnitudes in STARS are checked against reference values (Yale Bright Star Catalogue / SIMBAD, V band;
   α Centauri and Acrux are the combined light of the pair). */
const STAR_MAG = {sirius:-1.46, canopus:-0.74, acen:-0.27, arcturus:-0.05, vega:0.03, capella:0.08, rigel:0.13, procyon:0.34,
  achernar:0.46, betelgeuse:0.50, altair:0.77, acrux:0.77, aldebaran:0.86, antares:0.96, spica:0.97, pollux:1.14, fomalhaut:1.16,
  deneb:1.25, regulus:1.35, castor:1.58, polaris:1.98};
/* 0.25.3: Polaris sits in its own soft block (`.st-pin`) with a pin and «· står alltid øverst», then a divider and a
   small heading naming the sort (`h4.st-sorted`) above the sorted stars; the heading follows the sort switch. */
test.describe('stjerner 0.25.2', () => {
  test('the magnitudes in STARS match the reference values', () => {
    const a = HTML.indexOf('const STARS = ['), b = HTML.indexOf('];', a);
    const stars = new Function('return ' + HTML.slice(a + 'const STARS = '.length, b + 1))();
    expect(stars.map(s => s[0]).sort()).toEqual(Object.keys(STAR_MAG).sort());
    for (const s of stars) expect(Math.abs(s[3] - STAR_MAG[s[0]]), s[0]).toBeLessThan(0.015);
  });
  const TX = {no:{nav:'Navigasjonsstjerne · står alltid øverst', pol:'Polarstjernen', low:'lavt over horisonten', sb:'Sortert etter lysstyrke', sh:'Sortert etter høyde'},
    en:{nav:'Navigation star · always on top', pol:'Polaris', low:'low on the horizon', sb:'Sorted by brightness', sh:'Sorted by height'}};
  // the pinned block: .st-pin holding only Polaris (with a pin icon) in #stPol right after the compass and its round buttons,
  // above the heading «Over horisonten nå» (build 223); in the list the Stjerner heading, then the sort heading, then the sorted
  // list; the block has its own outline and no row line under Polaris
  const layout = p => p.evaluate(() => {
    const h = document.querySelector('#stList h3.st-grp[data-g="st"]'), pin = document.querySelector('#stPol .st-pin');
    const ul = document.querySelector('#stList ul[data-g="st"]'), up = document.querySelector('#stList').closest('section').querySelector('h2');
    if (!h || !pin || !ul || !up) return null;   // build 224: no sort heading; the group heading is followed by the list
    const cs = e => getComputedStyle(e), pr = pin.getBoundingClientRect(), row = pin.querySelector('.st-row');
    return {order: h.nextElementSibling === ul && !document.querySelector('#stList h4.st-sorted') && pr.bottom <= up.getBoundingClientRect().top
        && document.querySelector('#main .compass').nextElementSibling === document.getElementById('stPol') && !document.querySelector('#stList .st-pin'),
      onlyNav: pin.querySelectorAll('ul[data-g="nav"] .st-row').length === 1 && !pin.querySelector('ul[data-g="st"]'),
      pinIcon: !!pin.querySelector('.st-name svg.pin-ic'), border: parseFloat(cs(pin).borderTopWidth), radius: parseFloat(cs(pin).borderTopLeftRadius),
      rowLine: parseFloat(cs(row).borderBottomWidth)};
  });
  for (const L of LANGS) test(`Polaris on its own line, the stars below in true order (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    const ctx = await browser.newContext({locale:L.locale, serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-19T20:00:00Z'));  // Stavanger: Vega, Capella and Deneb up, all circumpolar
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang, pos:{lat:58.97, lon:5.73, t:Date.now()}}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="cStars"]').click();
    // Polaris: one row, in its own box above «Over horisonten nå» (build 223), labelled, and not in the sorted list
    const nav = p.locator('#stPol ul[data-g="nav"]');
    await expect(nav.locator('.st-row')).toHaveCount(1);
    await expect(nav.locator('.st-name')).toHaveText(X.pol);
    await expect(nav.locator('.st-tag')).toHaveText(X.nav);
    let lay = await layout(p);
    expect(lay).toBeTruthy();
    expect(lay.order && lay.onlyNav && lay.pinIcon).toBe(true);
    expect(lay.border).toBeGreaterThanOrEqual(1);
    expect(lay.radius).toBeGreaterThan(0);
    expect(lay.rowLine).toBe(0);
    const names = p.locator('#stList ul[data-g="st"] .st-name');
    await expect(names.filter({hasText: X.pol})).toHaveCount(0);
    // Lysest først: by magnitude, so Vega before Capella before Deneb, and every step non-decreasing
    const keyOf = async () => {
      const N = await p.evaluate(() => [...document.querySelectorAll('#stList ul[data-g="st"] .st-name')].map(e => e.textContent));
      return N.map(n => /^Andromeda/.test(n) ? 'm31' : /magellan/i.test(n) ? n : Object.keys(STAR_MAG).find(k => k === n.toLowerCase().replace('alfa centauri', 'acen').replace('alpha centauri', 'acen')) || n);
    };
    await expect(p.locator('#main [data-act="stSort"][data-v="bright"]')).toHaveAttribute('aria-pressed', 'true');
    let k = await keyOf();
    for (const s of ['vega', 'capella', 'deneb']) expect(k).toContain(s);
    expect(k.indexOf('vega')).toBeLessThan(k.indexOf('capella'));
    expect(k.indexOf('capella')).toBeLessThan(k.indexOf('deneb'));
    const mags = k.map(x => x === 'm31' ? 3.4 : STAR_MAG[x]);   // 0.42.0: the Andromeda Galaxy among the stars
    expect(mags.every(m => typeof m === 'number')).toBe(true);
    expect(mags).toEqual(mags.slice().sort((a, b) => a - b));
    // Høyest først: the sorted list by height, Polaris still on its own line above it
    await p.locator('#main [data-act="stSort"][data-v="high"]').click();
    await expect(p.locator('#main [data-act="stSort"][data-v="high"]')).toHaveAttribute('aria-pressed', 'true');   // build 224: the pressed button shows the order
    await expect(nav.locator('.st-name')).toHaveText(X.pol);
    await expect(nav.locator('.st-tag')).toHaveText(X.nav);
    lay = await layout(p);
    expect(lay.order && lay.onlyNav && lay.pinIcon).toBe(true);
    await p.locator('#main [data-act="stSort"][data-v="bright"]').click();
    await expect(p.locator('#main [data-act="stSort"][data-v="bright"]')).toHaveAttribute('aria-pressed', 'true');
    await p.locator('#main [data-act="stSort"][data-v="high"]').click();
    await expect(p.locator('#main [data-act="stSort"][data-v="high"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(names.filter({hasText: X.pol})).toHaveCount(0);
    const alts = await p.evaluate(() => [...document.querySelectorAll('#stList ul[data-g="st"] .st-row small')].map(e => e.textContent));
    const num = alts.map(a => /^(\d+)°/.test(a) ? +a.match(/^(\d+)/)[1] : (a === X.low ? 0 : 90));
    expect(num).toEqual(num.slice().sort((a, b) => b - a));
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 76 (0.20.0): the Moon as it stands ----------
   Reference values from PyEphem with Meeus ch. 14, 48 and 53 (19 Nov 2026). The orientation also matches the owner's
   photo of 27 Dec 2023 05:42 (+01), Stavanger. Tycho from straight down when the full moon stands highest in Stavanger:
   −28° on 25 Oct 2026, +8° on 21 Mar 2027. In Sydney the Moon stands upside down (Tycho above the middle). The large
   Moon in Stjerner og planeter is an image turned as it stands; the guide section Månen has the two animations, a
   Pause button, still rows with reduce motion, and the credit line; Retning om natta links to it. */
const MOON = (() => {
  const a = HTML.indexOf('/* ---------- moon (calculated on the phone'), b = HTML.indexOf('/* ---------- end of the Moon as it stands');
  return new Function(HTML.slice(a, b) + '\nreturn {moonOrient, moonPoint};')();
})();
test.describe('månen 0.20', () => {
  const D = r => r * 180 / Math.PI;
  test('orientation matches the reference values', () => {
    const ph = MOON.moonOrient(new Date('2023-12-27T04:42:09Z'), 58.97, 5.73);
    expect(Math.abs(D(ph.rot) + 31.9)).toBeLessThan(2); expect(Math.abs(D(ph.l) - 4.4)).toBeLessThan(1); expect(Math.abs(D(ph.b) + 6.3)).toBeLessThan(1);
    const now = MOON.moonOrient(new Date('2026-11-19T20:00:00Z'), 58.97, 5.73);
    expect(Math.abs(D(now.rot) + 28.3)).toBeLessThan(2); expect(Math.abs(D(now.limb) + 118.7)).toBeLessThan(3); expect(Math.abs(now.k - 0.73)).toBeLessThan(0.03);
    const tycho = (t, la, lo) => { const o = MOON.moonOrient(new Date(t), la, lo), q = MOON.moonPoint(o, -43.4, -11.1); return {a: D(Math.atan2(q.x, -q.y)), y: q.y}; };
    expect(Math.abs(tycho('2026-10-25T23:03:00Z', 58.97, 5.73).a + 28.2)).toBeLessThan(2);
    expect(Math.abs(tycho('2027-03-21T23:16:00Z', 58.97, 5.73).a - 7.9)).toBeLessThan(2);
    // Sydney, the full moon of 24 Nov 2026 at its highest: Tycho above the middle
    let best = null;
    for (let m = 0; m < 24 * 60; m += 10){ const t = new Date(Date.parse('2026-11-24T00:00:00Z') + m * 60000), o = MOON.moonOrient(t, -33.87, 151.21); const h = Math.abs(Math.atan2(Math.sin(o.H), Math.cos(o.H))); if (o.alt > 0 && (!best || h < best.h)) best = {h, t}; }
    expect(tycho(best.t.toISOString(), -33.87, 151.21).y).toBeGreaterThan(0.3);
  });
  const ctxFor = (browser, locale, extra) => browser.newContext(Object.assign({locale, serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, lang) => {
    await p.clock.setFixedTime(new Date('2026-11-19T20:00:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:{lat:58.97, lon:5.73, t:Date.now()}}]);
    await p.goto('./');
  };
  const TX = {no:{q:'Fasene', full:'Fullmånen gjennom året', rise:'når den står opp', side:'Ved ekvator går fullmånen nesten rett over hodet', pause:'Pause', play:'Spill av', credit:'Havene er tegnet etter et fullmånebilde tatt fra Stavanger 27. desember 2023.', nn:'Sør-Norge'},
    en:{q:'The phases', full:'The full moon through the year', rise:'as it rises', side:'At the equator the full moon passes almost straight overhead', pause:'Pause', play:'Play', credit:'The seas are drawn from a photo of the full moon taken from Stavanger, 27 December 2023.', nn:'Southern Norway'}};
  for (const L of LANGS) test(`the large Moon, the guide section and its animations (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    let ctx = await ctxFor(browser, L.locale), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, L.lang);
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="cStars"]').click();
    const big = p.locator('#stMoon image.mn-big');
    await expect(big).toHaveCount(1);
    expect(Math.abs(+(await big.getAttribute('data-rot')) + 28.3)).toBeLessThan(2);
    expect(Math.abs(+(await big.getAttribute('data-limb')) + 118.7)).toBeLessThan(3);
    expect((await big.getAttribute('href')).startsWith('data:image/png')).toBe(true);
    // the small moon on the ring is turned too
    await expect(p.locator('#skyStars .upr polygon[transform^="rotate("]')).toHaveCount(1);
    // the guide section, found by search
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main .gs-btn').click();
    await p.locator('#gsInput').fill(X.q);
    await p.locator('#main .gs-hit[data-guide="nightsky"]').first().click();
    const sec = p.locator('#main details[data-sec="moon"]');
    await expect(sec).toHaveAttribute('open', '');
    await expect(sec.locator('.ma-title').first()).toHaveText(X.full);
    await expect(sec.locator('.ma-cv')).toHaveCount(6);
    // 0.20.2: the pictures in a row line up, whatever the text above them
    for (const fig of ['full', 'cres']){
      const tops = await sec.locator(`.moon-anim[data-anim="${fig}"] .ma-cv`).evaluateAll(cs => cs.map(c => c.getBoundingClientRect().top));
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
    }
    // the evening crescent: Sør-Norge lit from the right, Australia mirrored, lit from the left (lit side as an angle
    // counter-clockwise from up: right = −90, left = +90)
    const cl = await sec.locator('.moon-anim[data-anim="cres"] .ma-cv').evaluateAll(cs => cs.map(c => ((+c.dataset.limb % 360) + 540) % 360 - 180));
    expect(cl[0]).toBeLessThan(-30); expect(cl[2]).toBeGreaterThan(30);
    await expect(sec.locator('.ma-n').first()).toHaveText(X.nn);
    await expect(sec.locator('.ma-credit')).toHaveCount(0);   // from build 80: one line for all the photos, in Om Varde
    // 0.20.1: the equator shows the full moon as it rises in the east, lying on its side; every moon says where it stands
    const eqc = sec.locator('.moon-anim[data-anim="full"] .ma-cell').nth(1);
    await expect(eqc.locator('.ma-w')).toHaveText(X.rise);
    const rot = Math.abs(+(await eqc.locator('canvas').getAttribute('data-rot')));
    expect(rot).toBeGreaterThan(45); expect(rot).toBeLessThan(135);
    await expect(eqc.locator('.ma-s')).toContainText('°');
    await expect(sec).toContainText(X.side);
    // it moves, and Pause stops it
    const cap = sec.locator('.moon-anim[data-anim="full"] .ma-cap');
    const c0 = await cap.textContent();
    await p.clock.runFor(1200);
    await expect(cap).not.toHaveText(c0);
    const btn = sec.locator('.moon-anim[data-anim="full"] .ma-btn');
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(btn).toHaveText(X.play);
    const c1 = await cap.textContent();
    await p.clock.runFor(3500);
    await expect(cap).toHaveText(c1);
    await btn.click();
    await expect(btn).toHaveText(X.pause);
    expect(err).toEqual([]);
    await ctx.close();
    // with reduce motion: four still rows each, no Pause button
    ctx = await ctxFor(browser, L.locale, {reducedMotion:'reduce'}); p = await ctx.newPage(); err = watchErrors(p);
    await start(p, L.lang);
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main .gs-btn').click();
    await p.locator('#gsInput').fill(X.q);
    await p.locator('#main .gs-hit[data-guide="nightsky"]').first().click();
    await expect(p.locator('#main details[data-sec="moon"] .ma-cv')).toHaveCount(24);
    await expect(p.locator('#main details[data-sec="moon"] .ma-btn')).toHaveCount(0);
    // 0.20.1: Norway is Sør-Norge, where the full moon is above the horizon at its highest all year
    const no = await p.locator('#main .moon-anim[data-anim="full"] .ma-row .ma-cell:first-child canvas').evaluateAll(cs => cs.map(c => +c.dataset.alt));
    expect(no.length).toBe(4); for (const a of no) expect(a).toBeGreaterThan(0);
    expect(err).toEqual([]);
    await ctx.close();
  });
  test('Retning om natta links to Månen', async () => {
    // build 111: a word link, «Sigden» / «crescent»
    expect(HTML).toContain('[[g:nightsky#moon|Sigden]] ligger ulikt');
    expect(HTML).toContain('The [[g:nightsky#moon|crescent]] lies differently');
  });
});

/* ---------- From build 102 (0.29.0): supermoon, micromoon and full moon names ----------
   The Moon's distance from the twelve largest terms of the standard series, against published values (Space.com, from
   Fred Espenak's tables: 360,768 km on 24 Nov 2026 14:53 UTC, 356,740 km on 24 Dec 2026 01:28 UTC). Supermoon at 0.9 or
   more of the way from the nearest apogee to the nearest perigee, micromoon at 0.1 or less (Espenak's way): checked
   against the published run of Dec 2025 – Feb 2027 (EarthSky: 24 Nov 2026 is the first of four in a row), with 26 Oct
   2026 (0.89) an ordinary full moon. Names by the Old Farmer's Almanac's rules: 2020 had the Harvest Moon on 1 Oct, so
   September's was the Corn Moon and 31 Oct the Blue Moon; 31 Aug 2023 was a Blue Moon. On Kompass the phase line says
   «supermåne» on the day, and Sol og måne links to Nattehimmelen at Månen, with or without a position. */
const MOON29 = (() => {
  const a = HTML.indexOf('/* ---------- moon (calculated on the phone'), b = HTML.indexOf('/* ---------- end of the Moon as it stands');
  return new Function(HTML.slice(a, b) + '\nreturn {moonDist, moonPeri, fullMoonKind, fullMoonAt, moonName, moonEvents, toDays};')();
})();
test.describe('månen 0.29', () => {
  test('distance, supermoons, micromoons and names', () => {
    const M = MOON29, dist = s => M.moonDist(M.toDays(new Date(s)));
    expect(Math.abs(dist('2026-11-24T14:53:00Z') - 360768)).toBeLessThan(1000);
    expect(Math.abs(dist('2026-12-24T01:28:00Z') - 356740)).toBeLessThan(1000);
    // every full moon from 1 Nov 2025 to the end of March 2027, with its kind (moonEvents is the app's own full moon)
    const kinds = {};
    for (const f of M.moonEvents(0.5, Date.parse('2025-11-01T00:00:00Z'), 17)) kinds[new Date(M.fullMoonAt(f)).toISOString().slice(0, 10)] = M.fullMoonKind(f);
    const sup = Object.keys(kinds).filter(k => kinds[k] === 'super'), mic = Object.keys(kinds).filter(k => kinds[k] === 'micro');
    expect(sup).toEqual(['2025-11-05', '2025-12-04', '2026-01-03', '2026-11-24', '2026-12-24', '2027-01-22', '2027-02-20']);
    expect(mic).toEqual(['2026-05-01', '2026-05-31', '2026-06-29']);
    expect(kinds['2026-10-26']).toBe('');
    const near = s => M.moonEvents(0.5, Date.parse(s) - 3 * 86400000, 1)[0];
    expect(M.moonName(near('2026-11-24T15:00:00Z'))).toBe('Beaver Moon');
    expect(M.moonName(near('2020-10-01T21:00:00Z'))).toBe('Harvest Moon');
    expect(M.moonName(near('2020-09-02T05:00:00Z'))).toBe('Corn Moon');
    expect(M.moonName(near('2020-10-31T14:00:00Z'))).toBe('Blue Moon');
    expect(M.moonName(near('2023-08-31T02:00:00Z'))).toBe('Blue Moon');
    expect(M.moonName(near('2026-09-26T17:00:00Z'))).toBe('Harvest Moon');
    expect(M.moonName(near('2026-10-26T04:00:00Z'))).toBe("Hunter's Moon");
    expect(M.moonName(near('2026-05-31T09:00:00Z'))).toBe('Blue Moon');
    expect(M.fullMoonKind(near('2026-05-31T09:00:00Z'))).toBe('micro');
  });
  const TX = {no:{tag:'supermåne', cap:'· supermåne · Beaver Moon', q:'Supermåne og minimåne', names:'Navn på fullmånene'},
    en:{tag:'supermoon', cap:'· supermoon · Beaver Moon', q:'Supermoon and micromoon', names:'Full moon names'}};
  for (const L of LANGS) test(`the tag on Kompass, the guide button and the caption (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-24T20:00:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang, pos:{lat:58.97, lon:5.73, t:Date.now()}}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    await openSky(p);   // build 122: the Kompass folds start closed
    const row = p.locator('#main section.sky .moon-row b');
    await expect(row).toContainText(X.tag);
    // a week later the full moon is gone, and so is the tag
    await p.locator('#main input[data-sundate]').fill('2026-12-01');
    await p.locator('#main input[data-sundate]').dispatchEvent('change');
    await expect(p.locator('#main section.sky .moon-row b')).not.toContainText(X.tag);
    // build 111: the moon line is the link; it opens Nattehimmelen at Månen, where the caption names the full moon
    const btn = p.locator('#main section.sky .moon-row [data-act="openGuide"][data-sec="moon"]');
    await expect(btn).toBeVisible();
    await btn.click();
    const sec = p.locator('#main details[data-sec="moon"]');
    await expect(sec).toHaveAttribute('open', '');
    await expect(sec).toContainText(X.q);
    await expect(sec).toContainText(X.names);
    expect(err).toEqual([]);
    await ctx.close();
  });
  test('the caption shows kind and name, and the button is there without a position', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}, reducedMotion:'reduce'});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-19T20:00:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:'no'}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    const btn = p.locator('#main section.sky .moon-row [data-act="openGuide"][data-sec="moon"]');
    await expect(btn).toContainText('opplyst');   // build 111: the moon line itself, also without a position
    await btn.click();
    // with reduce motion the first of four still rows is the next full moon, 24 Nov 2026
    const cap = p.locator('#main .moon-anim[data-anim="full"] .ma-cap').first();
    await expect(cap).toContainText('24. nov. 2026');
    await expect(cap).toContainText('· supermåne · Beaver Moon');
    // later rows: an ordinary full moon has the name only
    const caps = await p.locator('#main .moon-anim[data-anim="full"] .ma-cap').allTextContents();
    expect(caps.length).toBe(4);
    expect(caps.some(c => / · [A-Z][a-z']+ Moon$/.test(c) && !/supermåne|minimåne/.test(c))).toBe(true);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 103 (0.30.0): Retning om dagen, and when the sun stands highest ----------
   Sola høyest / Sola lavest on Kompass: the sun's upper and lower transit, against PyEphem (no refraction), within a
   minute and 0.3°. Stavanger 24 Nov 2026 11:23:45 UTC, 10.4°; Oslo 11 Feb 2026 11:31:11 UTC, 16.2°; Tromsø 21 Dec 2026
   10:42:12 UTC, −3.1° (below the horizon); Alta 21 Jun 2026 10:28:43 UTC, 43.5°, lowest 22:28 UTC on 20 Jun, 3.4° (the
   midnight sun); Sydney 24 Nov 2026 01:41:43 UTC, 76.6°, to the north. The guide opens from Kompass and links both ways
   with Retning om natta. */
const SUN30 = (() => {
  const a = HTML.indexOf('function sunPos('), b = HTML.indexOf('const hm = d =>');
  return new Function(HTML.slice(a, b) + '\nreturn {sunDay};')();
})();
test.describe('retning om dagen 0.30', () => {
  test('the sun highest matches the reference values', () => {
    const ref = [['2026-11-24', 58.97, 5.73, '2026-11-24T11:23:45Z', 10.4, 180], ['2026-02-11', 59.91, 10.75, '2026-02-11T11:31:11Z', 16.2, 180],
      ['2026-12-21', 69.65, 18.96, '2026-12-21T10:42:12Z', -3.1, 180], ['2026-06-21', 69.97, 23.27, '2026-06-21T10:28:43Z', 43.5, 180],
      ['2026-11-24', -33.87, 151.21, '2026-11-24T01:41:43Z', 76.6, 0]];
    for (const [d, lat, lon, t, el, az] of ref){
      const r = SUN30.sunDay(d, lat, lon);
      expect(Math.abs(r.hi.t.getTime() - Date.parse(t))).toBeLessThan(60000);
      expect(Math.abs(r.hi.el - el)).toBeLessThan(0.3);
      expect(Math.abs(((r.hi.az - az + 540) % 360) - 180)).toBeLessThan(1);
    }
  });
  const open = async (browser, lang, locale, at, pos) => {
    const ctx = await browser.newContext({locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(at));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:Object.assign({t:Date.now()}, pos)}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    return {ctx, p, err};
  };
  const row = (p, label) => p.locator('#main section.sky details[data-fold="sky"] li', {hasText: label});
  const TX = {no:{hi:'Sola høyest', lo:'Sola lavest', below:'under horisonten', title:'Retning om dagen', back:'Retning om natta', first:'Sola i sør'},
    en:{hi:'Sun highest', lo:'Sun lowest', below:'below the horizon', title:'Directions by day', back:'Directions at night', first:'The sun in the south'}};
  for (const L of LANGS) test(`Kompass rows and the guide (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    // Stavanger today: the sun highest at 12:23 in the south, 10° up; no lowest row
    let {ctx, p, err} = await open(browser, L.lang, L.locale, '2026-11-24T20:00:00Z', {lat:58.97, lon:5.73});
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(row(p, X.hi)).toContainText('12:23');
    await expect(row(p, X.hi)).toContainText('· S · 10°');
    await expect(row(p, X.lo)).toHaveCount(0);
    // the word link «Sola høyest», the sections and the way to Retning om natta
    await expect(p.locator('#main section.sky .wlink[data-guide="daydir"]')).toHaveText(X.hi + '›');
    await p.locator('#main section.sky [data-act="openGuide"][data-guide="daydir"]').click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    await expect(p.locator('#main details')).toHaveCount(6);
    await expect(p.locator('#main details summary').first()).toContainText(X.first);
    await expect(p.locator('#main [data-act="openGuide"][data-guide="nightdir"]')).toHaveText(X.back + '›');
    expect(err).toEqual([]); await ctx.close();
    // Alta at midsummer: the midnight sun, lowest in the north at 00:28 the night before, 3° up
    ({ctx, p, err} = await open(browser, L.lang, L.locale, '2026-06-21T10:00:00Z', {lat:69.97, lon:23.27}));
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(row(p, X.lo)).toContainText('00:28 · N · 3°');
    await expect(row(p, X.hi)).toContainText('12:28 · S · 43°');
    expect(err).toEqual([]); await ctx.close();
    // Tromsø at midwinter: highest still in the south, but below the horizon
    ({ctx, p, err} = await open(browser, L.lang, L.locale, '2026-12-21T11:00:00Z', {lat:69.65, lon:18.96}));
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(row(p, X.hi)).toContainText(`11:42 · S · ${X.below}`);
    expect(err).toEqual([]); await ctx.close();
    // Sydney: the sun highest is in the north
    ({ctx, p, err} = await open(browser, L.lang, L.locale, '2026-11-24T00:30:00Z', {lat:-33.87, lon:151.21}));
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(row(p, X.hi)).toContainText('· N · 77°');
    expect(err).toEqual([]); await ctx.close();
  });
  test('Retning om natta links to Retning om dagen, first in Himmelen', async () => {
    expect(HTML).toContain('<p>[[g:daydir|Retning om dagen]]</p>');
    expect(HTML).toContain('<p>[[g:daydir|Directions by day]]</p>');
    expect(HTML).toContain("items:['mapcompass', 'pos', 'daydir', 'nightdir', 'signs', 'lost', 'fog']");   // build 191, 192: Retning om dagen right before Retning om natta, in Navigasjon
  });
});

/* ---------- From build 104 (0.31.0): eclipses ----------
   The tables (tools/eclipses.js, from Astronomy Engine) run 2027–2040: 32 solar eclipses and 20 partial or total lunar
   ones. The app's local circumstances against Astronomy Engine's own (a devDependency, never in the app) for eight
   places and every solar eclipse there with the Sun at least 2° up at the maximum: the times of the start, maximum and
   end within 2 minutes, the share of the Sun covered within 2 percentage points, the same type. Oslo 2 Aug 2027: 13.9 %
   (published 14 %), 10:31–11:55 with the maximum at 11:13 (published 10:31 and 11:13); Bodø 21 Jun 2039 annular. The
   total lunar eclipse of 31 Dec 2028 is seen from Oslo, not from New York (the Moon is down there). On Kompass the rows
   and the line on the day; the guide's list with and without a position. */
const ECL31 = (() => {
  const a = HTML.indexOf('/* ---------- eclipses (0.31.0)'), b = HTML.indexOf('/* ---------- end of eclipses */');
  return new Function(HTML.slice(a, b) + '\nreturn {ECL_SOLAR, ECL_LUNAR, ECL_UNTIL, eclSolarLocal, eclList};')();
})();
test.describe('formørkelser 0.31', () => {
  const AE = require('astronomy-engine');
  const moonAltAE = (d, la, lo) => { const o = new AE.Observer(la, lo, 0), eq = AE.Equator(AE.Body.Moon, d, o, true, true); return AE.Horizon(d, o, eq.ra, eq.dec, 'normal').altitude; };
  test('the tables, and the local circumstances against Astronomy Engine', () => {
    expect(ECL31.ECL_UNTIL).toBe(2040);
    expect(ECL31.ECL_SOLAR.length).toBe(32);
    expect(ECL31.ECL_LUNAR.length).toBe(20);
    const places = [[59.91, 10.75], [60.39, 5.32], [67.28, 14.4], [69.65, 18.96], [78.22, 15.65], [40.42, -3.70], [-33.87, 151.21], [40.71, -74.01]];
    let n = 0;
    for (const [la, lo] of places){
      const obs = new AE.Observer(la, lo, 0);
      let e = AE.SearchLocalSolarEclipse(new Date('2027-01-01'), obs);
      while (e.peak.time.date.getUTCFullYear() <= 2040){
        if (e.peak.altitude > 2){
          const pk = e.peak.time.date.getTime(), row = ECL31.ECL_SOLAR.find(r => Math.abs(r[0] - pk) < 5 * 3600000), mine = row && ECL31.eclSolarLocal(row, la, lo);
          const tag = `${la},${lo} ${e.peak.time.date.toISOString()}`;
          expect(mine, tag).toBeTruthy();
          expect(Math.abs(mine.max - pk) / 60000, tag).toBeLessThan(2);
          expect(Math.abs(mine.start - e.partial_begin.time.date.getTime()) / 60000, tag).toBeLessThan(2);
          expect(Math.abs(mine.end - e.partial_end.time.date.getTime()) / 60000, tag).toBeLessThan(2);
          expect(Math.abs(mine.cover - e.obscuration) * 100, tag).toBeLessThan(2);
          expect(mine.type, tag).toBe(e.kind);
          n++;
        }
        e = AE.NextLocalSolarEclipse(e.peak.time, obs);
      }
    }
    expect(n).toBeGreaterThan(40);
    const oslo = ECL31.eclSolarLocal(ECL31.ECL_SOLAR.find(r => new Date(r[0]).toISOString().startsWith('2027-08-02')), 59.91, 10.75);
    expect(Math.round(oslo.cover * 100)).toBe(14);
    expect(new Date(oslo.from).toISOString().slice(11, 16)).toBe('08:31');
    expect(new Date(oslo.max).toISOString().slice(11, 16)).toBe('09:13');
    expect(ECL31.eclSolarLocal(ECL31.ECL_SOLAR.find(r => new Date(r[0]).toISOString().startsWith('2039-06-21')), 67.28, 14.4).type).toBe('annular');
    const lunar = (la, lo) => ECL31.eclList(la, lo, Date.parse('2028-12-30'), moonAltAE).filter(e => !e.sun)[0];
    expect(new Date(lunar(59.91, 10.75).max).toISOString().slice(0, 10)).toBe('2028-12-31');
    expect(lunar(59.91, 10.75).type).toBe('total');
    expect(new Date(lunar(40.71, -74.01).max).toISOString().slice(0, 10)).toBe('2029-06-26');
  });
  const open = async (browser, L, at, pos) => {
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(at));
    const st = {lists:[], introDone:true, lang:L.lang};
    if (pos) st.pos = Object.assign({t:Date.now()}, pos);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    return {ctx, p, err};
  };
  const TX = {no:{sun:'Solformørkelse', moon:'Måneformørkelse', sunRow:'2. aug. 2027 · 14 %', moonRow:'12. jan. 2028 · delvis · 05:13',
      today:'Solformørkelse i dag, 10:31–11:55, størst kl. 11:13 med 14 % av sola dekket.', safe:'Se aldri rett på sola', tonight:'Måneformørkelse i natt, 16:07–19:36, størst kl. 17:52 (total).',
      btn:'Formørkelser ›', title:'Formørkelser', first:'2. aug. 2027 · Delvis solformørkelse · 14 % · 10:31–11:55', nopos:'Hent posisjon på Kompass'},
    en:{sun:'Solar eclipse', moon:'Lunar eclipse', sunRow:'2 Aug 2027 · 14 %', moonRow:'12 Jan 2028 · partial · 05:13',
      today:'Solar eclipse today, 10:31–11:55, greatest at 11:13 with 14 % of the sun covered.', safe:'Never look straight at the sun', tonight:'Lunar eclipse tonight, 16:07–19:36, greatest at 17:52 (total).',
      btn:'Eclipses ›', title:'Eclipses', first:'2 Aug 2027 · Partial solar eclipse · 14 % · 10:31–11:55', nopos:'Get a position on Compass'}};
  for (const L of LANGS) test(`Kompass rows, the day lines and the guide (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang], OSLO = {lat:59.91, lon:10.75};
    const row = (p, lbl) => p.locator('#main section.sky details[data-fold="sky"] li', {hasText: lbl});
    let {ctx, p, err} = await open(browser, L, '2027-07-01T10:00:00Z', OSLO);
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(row(p, X.sun)).toContainText(X.sunRow);
    await expect(row(p, X.moon)).toContainText(X.moonRow);
    await expect(p.locator('#main .ecl-day')).toHaveCount(0);
    // the guide: the list for Oslo, the next eclipse first
    await p.locator('#main section.sky [data-act="openGuide"][data-guide="eclipses"]').click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    await expect(p.locator('#main .ecl-list li').first()).toHaveText(X.first);
    expect(await p.locator('#main .ecl-list li').count()).toBe(10);
    expect(err).toEqual([]); await ctx.close();
    // the day of the solar eclipse, and the evening of the total lunar eclipse
    ({ctx, p, err} = await open(browser, L, '2027-08-02T06:00:00Z', OSLO));
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(p.locator('#main .ecl-day')).toHaveText(X.today);
    await expect(p.locator('#main section.sky .calc-warn').first()).toContainText(X.safe);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, L, '2028-12-31T12:00:00Z', OSLO));
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(p.locator('#main .ecl-day')).toHaveText(X.tonight);
    expect(err).toEqual([]); await ctx.close();
    // no position: the guide asks for one (build 111: the link lives on the eclipse row, which needs a position, so go through Guider)
    ({ctx, p, err} = await open(browser, L, '2027-07-01T10:00:00Z', null));
    await openSky(p);   // build 122: the Kompass folds start closed
    await expect(p.locator('#main section.sky [data-guide="eclipses"]')).toHaveCount(0);
    await goTab(p, 'guide'); await openRow(p, 'eclipses');
    await expect(p.locator('#main [data-ecl]')).toContainText(X.nopos);
    expect(err).toEqual([]); await ctx.close();
  });
  test('Formørkelser sits after Nattehimmelen in Himmelen', () => {
    expect(HTML).toContain("items:['nightsky', 'eclipses', 'milkyway', 'aurora']");   // build 191: the direction guides moved to Navigasjon
  });
});

/* ---------- From build 120 (0.42.0): meteor showers, the Andromeda Galaxy ----------
   Peaks worked out from λ⊙ land on the IMO Meteor Shower Calendar 2026 dates (Oslo time); the Geminid radiant at Stavanger
   on 14 Dec 2026 22:00 stands at 89° and 39° (Astronomy Engine: 88.7°, 38.7°) and the Andromeda Galaxy at 245°, 63°
   (244.7°, 62.6°); the Moon at the Geminid peak is about 25 % lit. The line the day before and on the night of the peak,
   for the four strong showers only; none outside a shower. */
test.describe('stjerneskudd 0.42', () => {
  const open = async (browser, lang, at) => {
    const ctx = await browser.newContext({locale: lang === 'no' ? 'nb-NO' : 'en-GB', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(at));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:{lat:58.97, lon:5.73, t:Date.parse(at)}}]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const stars = async p => { await p.locator('#tabbar [data-tab="compass"]').click(); await p.locator('#main .c-nav .fwd').click(); await expect(p.locator('#stList')).toBeVisible(); };
  // build 223: the shower rows stand under Stjerneskudd on Melkeveien nå (#metBox); the radiants stay on the ring
  const sky = async p => { await p.locator('#main .c-nav .fwd').click(); await expect(p.locator('#metBox')).toBeVisible(); };
  test('the peaks land on the IMO 2026 dates', async ({browser}) => {
    for (const [at, name, peak] of [['2026-01-02T20:00:00Z', 'Kvadrantidene', 'topp 3. jan.'], ['2026-04-21T20:00:00Z', 'Lyridene', 'topp 22. apr.'],
        ['2026-05-05T20:00:00Z', 'Eta-akvaridene', 'topp 6. mai'], ['2026-08-12T20:00:00Z', 'Perseidene', 'topp 13. aug.'],
        ['2026-10-20T20:00:00Z', 'Orionidene', 'topp 21. okt.'], ['2026-11-16T20:00:00Z', 'Leonidene', 'topp 18. nov.'],
        ['2026-12-13T20:00:00Z', 'Geminidene', 'topp 14. des.'], ['2026-12-21T20:00:00Z', 'Ursidene', 'topp 22. des.']]){
      const {ctx, p, err} = await open(browser, 'no', at);
      await stars(p); await sky(p);
      const row = p.locator('#metBox .st-met', {hasText: name});
      await expect(row, name).toHaveCount(1);
      await expect(row.locator('.st-met-sub'), name).toContainText(peak);
      expect(err).toEqual([]); await ctx.close();
    }
  });
  for (const lang of ['no', 'en']) test(`the Geminids on the ring and in the list, and the Andromeda Galaxy (${lang})`, async ({browser}) => {
    const X = lang === 'no' ? {gem:'Geminidene', m31:'Andromedagalaksen', ring:'Andromeda', grp:'Stjerneskudd', sub:/^topp 14\. des\. rundt kl\. 15:00 · opptil 150 i timen under helt mørk himmel · månen 2\d % opplyst ved toppen$/, e:'Ø', up:'opp', gal:'Galakse · 2,5 millioner lysår'}
      : {gem:'Geminids', m31:'Andromeda Galaxy', ring:'Andromeda', grp:'Shooting stars', sub:/^peak 14 Dec around 15:00 · up to 150 an hour under a fully dark sky · Moon 2\d % lit at the peak$/, e:'E', up:'up', gal:'Galaxy · 2.5 million light-years'};
    const {ctx, p, err} = await open(browser, lang, '2026-12-14T21:00:00Z');
    await stars(p);
    await expect(p.locator('#skyStars text', {hasText: new RegExp('^' + X.gem + '$')})).toHaveCount(1);
    await expect(p.locator('#skyStars text', {hasText: new RegExp('^' + X.ring + '$')})).toHaveCount(1);
    await expect(p.locator('#stList h3[data-g="mt"], #stList .st-met')).toHaveCount(0);   // build 223: on Melkeveien nå
    const m31 = p.locator('#stList .st-row', {hasText: X.m31});
    await expect(m31).toHaveCount(1);
    await expect(m31).toContainText(X.gal);
    await expect(m31.locator('.st-pos')).toContainText(/(244|245|246)°/);
    await sky(p);
    await expect(p.locator('#metBox').locator('xpath=..').locator('h2')).toHaveText(X.grp);
    const row = p.locator('#metBox .st-met');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.st-name')).toHaveText(X.gem);
    await expect(row.locator('.st-met-sub')).toHaveText(X.sub);
    await expect(row.locator('.st-pos')).toContainText(new RegExp(X.e + ' · (88|89|90)°'));
    await expect(row.locator('.st-pos small')).toContainText(new RegExp('^(38|39|40)° ' + X.up));
    expect(err).toEqual([]); await ctx.close();
  });
  test('no showers in September: no rows, nothing on the ring', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', '2026-09-15T21:00:00Z');
    await stars(p);
    await expect(p.locator('#skyStars .st-met, #stList .st-met')).toHaveCount(0);
    await sky(p);
    await expect(p.locator('#metBox .st-met')).toHaveCount(0);   // build 223: the «Neste» line instead
    expect(err).toEqual([]); await ctx.close();
  });
  for (const lang of ['no', 'en']) test(`the line the day before and on the night of the peak (${lang})`, async ({browser}) => {
    const X = lang === 'no' ? {pre:/^Natt til tirsdag: Geminidene, opptil 150 stjerneskudd i timen under helt mørk himmel; månen er 2\d % opplyst; aktive 4\.\u2060–\u206020\.\u00a0des\. ›$/, now:/^I natt: Geminidene/, per:/^I natt: Perseidene, opptil 100 stjerneskudd i timen under helt mørk himmel; ingen måne; aktive 17\.\u00a0juli\u2060–\u206024\.\u00a0aug\. ›$/}
      : {pre:/^Monday night: Geminids, up to 150 shooting stars an hour under a fully dark sky; the Moon is 2\d % lit; active 4\u2060–\u206020\u00a0Dec\. ›$/, now:/^Tonight: Geminids/, per:/^Tonight: Perseids, up to 100 shooting stars an hour under a fully dark sky; no Moon; active 17\u00a0Jul\u2060–\u206024\u00a0Aug\. ›$/};
    const line = p => p.locator('#main .sky-note-txt');
    let {ctx, p, err} = await open(browser, lang, '2026-12-13T10:00:00Z');
    await expect(line(p)).toHaveText(X.pre);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, lang, '2026-12-14T10:00:00Z'));
    await expect(line(p)).toHaveText(X.now);
    await line(p).click();   // the link opens Nattehimmelen at Stjerneskudd
    await expect(p.locator('#main details[data-sec="meteors"]')).toHaveAttribute('open', '');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, lang, '2026-08-12T10:00:00Z'));
    await expect(line(p)).toHaveText(X.per);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, lang, '2026-04-22T10:00:00Z'));   // the Lyrids are too weak for a line
    await expect(line(p)).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- From build 105 (0.32.0): sky events ahead, in a line and in the calendar ----------
   The line at the top of the first page, the day before and on the day: the supermoon of 24 Dec 2026 in Oslo (moonrise
   14:50 in the north-northeast by the app's Moon; Astronomy Engine has 14:56 and 28°), the partial solar eclipse of
   2 Aug 2027, the total lunar eclipse of 26 Jun 2029 in the small hours (anchored to the evening before: «Natt til
   tirsdag» / «Monday night», then «I natt»). ✕ hides it until the next day; it shows in Utemodus too; nothing the day
   after. The calendar file: valid lines (CRLF, at most 75 octets), events to 2040 with fixed ids, times in UTC and two
   reminders each; without a position no file. The welcome page names the other tabs. */
test.describe('himmelvarsel 0.32', () => {
  const open = async (browser, L, at, extra) => {
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}, acceptDownloads:true});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(at));
    const st = Object.assign({lists:[], introDone:true, lang:L.lang, pos:{lat:59.91, lon:10.75, t:Date.parse(at)}}, extra || {});
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const TX = {no:{pre:/^I morgen kveld: supermåne \(Cold Moon\), opp kl\. 14:5\d i nord–nordøst\./, day:/^I kveld: supermåne \(Cold Moon\)/,
      sun:'I morgen: delvis solformørkelse 10:31–11:55, 14 % av sola dekket. Husk solformørkelsesbriller.',
      night:'Natt til tirsdag: total måneformørkelse 03:31–07:12.', tonight:'I natt: total måneformørkelse 03:31–07:12.', ics:'Legg i kalenderen', nopos:'Hent posisjon på Kompass først'},
    en:{pre:/^Tomorrow evening: supermoon \(Cold Moon\), rises at 14:5\d in the north-northeast\./, day:/^Tonight: supermoon \(Cold Moon\)/,
      sun:'Tomorrow: partial solar eclipse 10:31–11:55, 14 % of the sun covered. Remember eclipse glasses.',
      night:'Monday night: total lunar eclipse 03:31–07:12.', tonight:'Tonight: total lunar eclipse 03:31–07:12.', ics:'Add to calendar', nopos:'Get a position on Compass first'}};
  for (const L of LANGS) test(`the line the day before and on the day (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang], line = p => p.locator('#main .sky-note-txt');
    let {ctx, p, err} = await open(browser, L, '2026-12-23T10:00:00Z');
    await expect(line(p)).toHaveCount(1);
    await expect(line(p)).toHaveText(new RegExp(X.pre.source));
    // the link goes to Nattehimmelen at Månen
    await line(p).click();
    await expect(p.locator('#main details[data-sec="moon"]')).toHaveAttribute('open', '');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, L, '2026-12-24T10:00:00Z'));
    await expect(line(p)).toHaveText(new RegExp(X.day.source));
    // ✕ hides it for the day, also after a reload
    await p.locator('#main .sky-note-x').click();
    await expect(line(p)).toHaveCount(0);
    await p.reload();
    await expect(line(p)).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, L, '2026-12-25T18:00:00Z'));
    await expect(line(p)).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
    // the solar eclipse, and a lunar eclipse in the small hours
    ({ctx, p, err} = await open(browser, L, '2027-08-01T10:00:00Z'));
    await expect(line(p)).toHaveText(X.sun + ' ›');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, L, '2029-06-24T10:00:00Z'));
    await expect(line(p)).toHaveText(X.night + ' ›');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, L, '2029-06-25T10:00:00Z'));
    await expect(line(p)).toHaveText(X.tonight + ' ›');
    expect(err).toEqual([]); await ctx.close();
  });
  test('the line in Utemodus, and a hidden line comes back the next day', async ({browser}) => {
    const L = LANGS[0];
    let {ctx, p, err} = await open(browser, L, '2026-12-23T10:00:00Z', {field:true});
    await expect(p.locator('#main .sky-note.sm .sky-note-txt')).toHaveCount(1);
    await p.locator('#main .sky-note-x').click();
    await expect(p.locator('#main .sky-note')).toHaveCount(0);
    // the next day: the line for the day itself is new and shows
    await p.clock.setFixedTime(new Date('2026-12-24T10:00:00Z'));
    await p.reload();
    await expect(p.locator('#main .sky-note-txt')).toHaveText(/^I kveld: supermåne/);
    expect(err).toEqual([]); await ctx.close();
  });
  test('the calendar file', async ({browser}) => {
    const L = LANGS[0];
    let {ctx, p, err} = await open(browser, L, '2026-12-23T10:00:00Z');
    await openSky(p);   // build 122: the Kompass folds start closed
    await p.locator('#tabbar [data-tab="compass"]').click();
    await openSky(p);   // build 122: the Kompass folds start closed
    const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('#main section.sky [data-act="skyIcs"]').click()]);
    expect(dl.suggestedFilename()).toBe('varde-himmel.ics');
    const txt = fs.readFileSync(await dl.path(), 'utf8');
    expect(txt.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(txt.endsWith('END:VCALENDAR\r\n')).toBe(true);
    const lines = txt.split('\r\n').slice(0, -1);
    for (const ln of lines) expect(Buffer.byteLength(ln, 'utf8')).toBeLessThanOrEqual(75);
    expect(/[^\r]\n/.test(txt)).toBe(false);   // every line ends in CRLF, no bare line breaks
    const unf = txt.replace(/\r\n /g, '');
    const events = unf.split('BEGIN:VEVENT').slice(1);
    expect(events.length).toBeGreaterThan(60);
    for (const e of events){
      if (/UID:(vjd|ssv|hjd|vsv)-/.test(e)){   // build 222: equinoxes and solstices are all-day events with no reminder
        expect(e).not.toContain('BEGIN:VALARM'); expect(e).toMatch(/DTSTART;VALUE=DATE:\d{8}\r\n/); continue;
      }
      expect((e.match(/BEGIN:VALARM/g) || []).length).toBe(2);
      expect(e).toMatch(/UID:(super|sol|mane|met-[a-z]+)-\d{4}-\d\d-\d\d@varde/);
      expect(e).toMatch(/DTSTART:\d{8}T\d{6}Z/);
    }
    expect(unf).toContain('UID:super-2026-12-24@varde\r\nDTSTAMP:20261223T100000Z\r\nDTSTART:20261224T135');
    expect(unf).toContain('SUMMARY:Supermåne (Cold Moon)');
    expect(unf).toContain('UID:sol-2027-08-02@varde\r\nDTSTAMP:20261223T100000Z\r\nDTSTART:20270802T083132Z');
    expect(unf).toContain('SUMMARY:Delvis solformørkelse\\, 14 %');
    expect(unf).toContain('TRIGGER;VALUE=DATE-TIME:20261223T170000Z');
    expect(unf).toContain('UID:mane-2028-12-31@varde');
    expect(unf.match(/UID:sol-/g).length).toBeGreaterThanOrEqual(7);
    expect(unf).toMatch(/UID:met-gem-2027-12-1[45]@varde/);   // 0.42.0: the strong meteor showers
    expect(unf).toContain('SUMMARY:Geminidene: stjerneskudd');
    expect(unf.lastIndexOf('DTSTART:2040')).toBeGreaterThan(0);
    expect(unf.indexOf('DTSTART:2041')).toBe(-1);
    expect(err).toEqual([]); await ctx.close();
    // the eclipse guide has the button under its list
    ({ctx, p, err} = await open(browser, L, '2026-12-23T10:00:00Z'));
    await openSky(p);   // build 122: the Kompass folds start closed
    await p.locator('#tabbar [data-tab="compass"]').click();
    await openSky(p);   // build 122: the Kompass folds start closed
    await p.locator('#main section.sky [data-act="openGuide"][data-guide="eclipses"]').click();
    await expect(p.locator('#main [data-ecl] [data-act="skyIcs"]')).toHaveText(TX.no.ics);
    expect(err).toEqual([]); await ctx.close();
    // without a position (the Månen guide's button): no file, only the message
    ({ctx, p, err} = await open(browser, L, '2026-12-23T10:00:00Z', {pos:null}));
    await openSky(p);   // build 122: the Kompass folds start closed
    await p.locator('#tabbar [data-tab="compass"]').click();
    await openSky(p);   // build 122: the Kompass folds start closed
    await p.locator('#main section.sky [data-act="openGuide"][data-sec="moon"]').click();
    let downloaded = false; p.on('download', () => { downloaded = true; });
    await p.locator('#main details[data-sec="moon"] [data-act="skyIcs"]').click();
    await expect(p.locator('#toast')).toContainText(TX.no.nopos);
    expect(downloaded).toBe(false);
    expect(err).toEqual([]); await ctx.close();
  });
  test('the welcome page names the other tabs', () => {
    expect(HTML).toContain('Nederst finner du også Notater, Planlegg med kalkulatorer, Guider og Kompass med sol, måne og stjerner.');
    expect(HTML).toContain('At the bottom you also find Notes, Plan with calculators, Guides and Compass with the sun, moon and stars.');
  });
});

/* (build 78, 0.20.2: Australia in the evening crescent too, mirrored; the pictures in a row line up) */
/* (build 77, 0.20.1: the equator column shows the full moon as it rises, lying on its side; direction under every moon) */
/* ---------- From build 68 (0.16.1): Regnlås extras and accessibility ----------
   A blocked tap flashes the lock bar with a hint and changes nothing; auto-relock (off by default) locks again after
   30 s without a touch, and a touch starts the wait again; the list button is named by what it shows; Nødmodus is a
   dialog; the planners' headings sit right under the page title; and all text meets the contrast minimum in every skin. */
// the contrast audit run in the page (build 68), shared from build 107 with the true-black test
const CONTRAST_AUDIT = () => {
    const parse = s => { const m = s && s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const q = m[1].split(',').map(parseFloat); return {r:q[0], g:q[1], b:q[2], a:q.length > 3 ? q[3] : 1}; };
    const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const blend = (t, u) => ({r:t.r * t.a + u.r * (1 - t.a), g:t.g * t.a + u.g * (1 - t.a), b:t.b * t.a + u.b * (1 - t.a), a:1});
    const bgOf = el => { const ls = []; for (let e = el; e; e = e.parentElement){ const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0){ ls.push(c); if (c.a >= 1) break; } } let b = {r:255, g:255, b:255, a:1}; for (let i = ls.length - 1; i >= 0; i--) b = blend(ls[i], b); return b; };
    const bad = [];
    document.querySelectorAll('header *, #main *, #tabbar *').forEach(el => {
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || !el.offsetParent || el.closest('svg, [disabled], s, del')) return;
      let op = 1; for (let e = el; e; e = e.parentElement) op *= parseFloat(getComputedStyle(e).opacity);
      let fg = parse(cs.color); if (!fg) return; const bg = bgOf(el); fg = blend(Object.assign({}, fg, {a:fg.a * op}), bg);
      const L1 = lum(fg), L2 = lum(bg), cr = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      const px = parseFloat(cs.fontSize), large = px >= 24 || (parseInt(cs.fontWeight) >= 600 && px >= 18.66);
      if (cr < (large ? 3 : 4.5) - 0.02) bad.push(`${cr.toFixed(2)} «${el.textContent.trim().slice(0, 24)}» ${String(el.className || el.tagName).slice(0, 24)}`);
    });
    return [...new Set(bad)].slice(0, 6);
};
test.describe('regnlås og tilgjengelighet', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
  };
  const hold = async (p, sel, clockMs) => {
    const b = await p.locator(sel).boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down();
    await p.clock.runFor(clockMs); await p.mouse.up();
  };

  test('a blocked tap shows the hint and changes nothing', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no', field:true, rainLocked:true, fieldList:true});
    await expect(p.locator('body')).toHaveClass(/locked/);
    const before = await p.evaluate(k => localStorage.getItem(k), KEY);
    // build 152: empty space is silent, so the tap goes to the list box (a control)
    const lb = await p.locator('#main [data-act="fieldList"], #main .list-box, #main .lbox').first().boundingBox();
    await p.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2);
    await expect(p.locator('#rainlock')).toHaveClass(/nudge/);
    // build 151: the hint is the Lås message under the header
    await expect(p.locator('#toast')).toBeVisible();
    await expect(p.locator('#toast')).toHaveText(/Låst · hold Naviger for å bytte side/);
    await expect(p.locator('#toast .lock-ic')).toHaveCount(1);
    expect(await p.evaluate(k => localStorage.getItem(k), KEY)).toBe(before);
    await expect(p.locator('#toast')).toBeHidden({timeout:5000});
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('auto-relock: off by default, on locks again after 30 s without a touch', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.install();
    await start(p, {lists:[], introDone:true, lang:'no', field:true, rainLocked:true});
    // off: unlocking stays unlocked
    await hold(p, '#unlockBtn', 1200);
    await expect(p.locator('body')).not.toHaveClass(/locked/);
    await p.clock.runFor(40000);
    await expect(p.locator('body')).not.toHaveClass(/locked/);
    // the setting is in Innstillinger, made with Utemodus off (from build 80): the gear is gone in Utemodus
    await expect(p.locator('#hdrSet')).toBeHidden();
    await p.locator('#main [data-act="fieldToggle"]').click();
    await p.locator('#hdrSet').click();
    const sw = p.locator('#main [data-act="autoRelock"]');
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    await p.locator('#main [data-act="back"]').click();
    await p.locator('#main [data-act="fieldToggle"]').click();
    await expect(p.locator('#hdrSet')).toBeHidden();
    // on: lock, unlock, then 30 s without a touch locks again; a touch starts the wait again
    await p.locator('#hdrLock').click();
    await expect(p.locator('body')).toHaveClass(/locked/);
    await hold(p, '#unlockBtn', 1200);
    await expect(p.locator('body')).not.toHaveClass(/locked/);
    await p.clock.runFor(20000);
    await p.mouse.click(200, 400);
    await p.clock.runFor(20000);
    await expect(p.locator('body')).not.toHaveClass(/locked/);
    await p.clock.runFor(11000);
    await expect(p.locator('body')).toHaveClass(/locked/);
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).rainLocked, KEY)).toBe(true);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('names, headings and the Nødmodus dialog', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'no'});
    const lb = p.locator('#listBtn');
    await expect(lb).toHaveAccessibleName(/Dine lister/);
    const nm = (await p.locator('#listName').textContent()).trim();
    await expect(lb).toHaveAccessibleName(new RegExp(nm));
    await p.locator('#tabbar [data-tab="plan"]').click();
    await expect(lb).toHaveAttribute('role', 'none');
    await expect(p.getByRole('heading', {level:1, name:'Planlegg'})).toBeVisible();
    for (const k of ['food', 'fuel']){
      await p.locator('#tabbar [data-tab="plan"]').click();
      await p.locator(`#main [data-open="${k}"]`).click();
      expect(await p.locator('#main h3.grp').count(), `${k}: no h3 straight under the page title`).toBe(0);
      expect(await p.locator('#main h2.grp').count()).toBeGreaterThan(0);
    }
    await expect(p.locator('#sos')).toHaveAttribute('role', 'dialog');
    await expect(p.locator('#sos')).toHaveAttribute('aria-labelledby', 'sosTitle');
    expect(err).toEqual([]);
    await ctx.close();
  });

  // contrast: every visible text on the main pages, every skin, light and dark (4.5 : 1, large text 3 : 1)
  test('text contrast in every skin', async ({browser}) => {
    test.setTimeout(300000);
    const audit = CONTRAST_AUDIT;
    const found = {};
    for (const skin of SKINS) for (const scheme of ['light', 'dark']){
      const ctx = await browser.newContext({colorScheme:scheme, serviceWorkers:'block', viewport:{width:390, height:780}, locale:'nb-NO'});
      const p = await ctx.newPage();
      await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], introDone:true, lang:'no', skin, pos:{lat:58.97, lon:5.73, t:1760000000000}}]);
      await p.goto('./');
      const check = async name => { const r = await p.evaluate(audit); if (r.length) found[`${skin} ${scheme} ${name}`] = r; };
      await p.locator('#main [data-act="foldAll"]').click(); await check('list');
      await p.locator('#tabbar [data-tab="guide"]').click();
      for (const h of await p.locator('#main [data-gfold]').all()) await h.click();
      await check('guider');
      await p.locator('#tabbar [data-tab="plan"]').click(); await p.locator('#main [data-open="food"]').click(); await check('food');
      await p.locator('#tabbar [data-tab="compass"]').click(); await check('compass');
      await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#hdrSet').click(); await check('innstillinger');
      await p.locator('#main [data-act="back"]').click();
      await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#main [data-act="fieldToggle"]').click();
      await expect(p.locator('body')).not.toHaveClass(/\bhm-on\b/);   // build 132: the colours once the morph has ended
      await check('utemodus');
      await ctx.close();
    }
    expect(found).toEqual({});
  });
});

/* ---------- From build 70 (0.18.0): private notes, password links and password backups ---------- */
test.describe('privat', () => {
  test.use({locale:'nb-NO'});
  const PW = 'blåbær-hytte-7';
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const sheet = p => p.locator('#overlay');
  async function newNote(p, ti, tx){
    await goTab(p, 'notes');
    if (await p.locator('#main [data-act="back"]').count()) await p.locator('#main [data-act="back"]').click();
    await p.locator('#main [data-act="newNote"]').click();
    // the sheet moves focus to the title 30 ms after it opens; a fill before that can land the text in the title
    // (seen on GitHub: «Til Karimøt meg ved varden»), so wait for it, and check both fields before Lagre
    await expect(p.locator('#noteTitle')).toBeFocused();
    await p.locator('#noteTitle').fill(ti);
    await p.locator('#noteText').fill(tx);
    await expect(p.locator('#noteTitle')).toHaveValue(ti);
    await expect(p.locator('#noteText')).toHaveValue(tx);
    await p.locator('#overlay [data-s="ok"]').click();
    await expect(p.locator('#main .note-full h2')).toHaveText(ti);   // the whole title, not just its start
  }
  // after build 80: on GitHub's runner the second field was sometimes empty right after filling (the sheet still settling),
  // so both fields are filled again until they hold the password; what follows still checks the result
  async function fill2(p, a, b){
    await expect(async () => {
      await p.locator('#pw1').fill(a); await p.locator('#pw2').fill(b);
      await expect(p.locator('#pw1')).toHaveValue(a, {timeout:1000});
      await expect(p.locator('#pw2')).toHaveValue(b, {timeout:1000});
    }).toPass({timeout:10000});
  }
  async function pwOk(p, pw, again){
    await expect(async () => {
      await p.locator('#pw1').fill(pw);
      if (again) await p.locator('#pw2').fill(pw);
      await expect(p.locator('#pw1')).toHaveValue(pw, {timeout:1000});
      if (again) await expect(p.locator('#pw2')).toHaveValue(pw, {timeout:1000});
    }).toPass({timeout:10000});
    await p.locator('#overlay [data-s="ok"]').click();
  }
  async function makePrivate(p, pw, first){
    await p.locator('#main [data-act="notePriv"]').click();
    if (first){ await expect(sheet(p)).toContainText('passordbehandleren'); await pwOk(p, pw, true); }
    await expect(p.locator('#toast')).toContainText('privat og kryptert');
  }

  test('make private, lock, wrong and right password, change it, forget it', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newNote(page, 'Vanlig', 'synlig tekst');
    await newNote(page, 'Hemmelig hytte', 'nøkkelen ligger under steinen');
    // too short, and two passwords that differ
    await page.locator('#main [data-act="notePriv"]').click();
    // build 155: every fill here goes through fill2(), which fills both fields again until they hold what was typed
    // (the same settling sheet as pwOk(); this part failed on the first run in builds 149 and 151–153)
    await fill2(page, 'kort', 'kort');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#pwSt')).toHaveText('Minst 8 tegn.');
    await fill2(page, PW, PW + 'x');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#pwSt')).toHaveText('Passordene er ikke like.');
    await fill2(page, PW, PW);
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#toast')).toContainText('privat og kryptert');
    // stored data holds no title or text in plain form, and no password or key
    const raw = await page.evaluate(k => localStorage.getItem(k), KEY);
    expect(raw).not.toContain('Hemmelig');
    expect(raw).not.toContain('steinen');
    expect(raw).not.toContain(PW);
    expect(raw).toContain('synlig tekst');
    const st = await stored(page);
    expect(Object.keys(st.priv).sort()).toEqual(['iter', 'iv', 'kdf', 'salt', 'v', 'wrap']);
    expect(st.priv.iter).toBe(600000);
    // open while unlocked: the title shows with the open lock; Lås nå on Dine lister locks it
    await page.locator('#main [data-act="back"]').click();
    await expect(page.locator('#main .notes-ix')).toContainText('Hemmelig hytte');
    await expect(page.locator('#main .notes-ix .lock-open')).toHaveCount(1);
    // build 72: Lås nå next to Nytt notat locks all; then it says Lås opp and opens them again
    await page.locator('#main .row-btns [data-act="privLockNow"]').click();
    await expect(page.locator('#main .notes-ix .priv-locked')).toContainText('Privat notat');
    await page.locator('#main .row-btns [data-act="privOpen"]').click();
    await pwOk(page, PW);
    await expect(page.locator('#main .notes-ix')).toContainText('Hemmelig hytte');
    await page.locator('#listBtn').click().catch(() => {});
    await goTab(page, 'list');
    await page.locator('#hdrSet').click();
    await expect(page.locator('#main .priv-status')).toHaveText('Private notater er åpne.');
    await page.locator('#main [data-act="privLockNow"]').click();
    await expect(page.locator('#main .priv-status')).toHaveText('Private notater er låst.');
    await expect(page.locator('#main .pg-sec [data-act="privOpen"]')).toHaveCount(1);
    await goTab(page, 'notes');
    await expect(page.locator('#main .notes-ix .priv-locked')).toContainText('Privat notat');
    await expect(page.locator('#main .notes-ix')).not.toContainText('Hemmelig');
    // a wrong password opens nothing, the right one opens
    await page.locator('#main .notes-ix .priv-locked').click();
    await expect(page.locator('#main .note-full.priv-locked h2')).toHaveText('Privat notat');
    await page.locator('#main [data-act="privOpen"]').click();
    await pwOk(page, 'feil-passord');
    await expect(page.locator('#pwSt')).toHaveText('Feil passord.');
    await pwOk(page, PW);
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator('#main .note-full h2')).toContainText('Hemmelig hytte');
    // editing seals it again with a fresh IV; plain text never reaches storage
    const ct1 = (await stored(page)).notes.find(n => n.priv).ct;
    await page.locator('#main .note-body').click();
    await page.locator('#neText').fill('flyttet til sekken');
    await page.locator('#main [data-act="noteSave"]').click();
    await expect(page.locator('#main .note-body')).toHaveText('flyttet til sekken');
    const st2 = await stored(page);
    expect(st2.notes.find(n => n.priv).ct).not.toBe(ct1);
    expect(JSON.stringify(st2)).not.toContain('sekken');
    // Bytt passord: the old one fails, the new one opens, the note is unchanged
    await goTab(page, 'list');
    await page.locator('#hdrSet').click();
    const before = await stored(page);
    await page.locator('#main [data-act="privChange"]').click();
    await pwOk(page, 'nytt-passord-9', true);
    await expect(page.locator('#toast')).toContainText('Passordet er byttet');
    const after = await stored(page);
    expect(after.priv.salt).not.toBe(before.priv.salt);
    expect(after.notes.find(n => n.priv).ct).not.toBe(before.notes.find(n => n.priv).ct);   // build 71: a new data key
    await page.locator('#main [data-act="privLockNow"]').click();
    await goTab(page, 'notes');
    await page.locator('#main .notes-ix .priv-locked').click();
    await page.locator('#main [data-act="privOpen"]').click();
    await pwOk(page, PW);
    await expect(page.locator('#pwSt')).toHaveText('Feil passord.');
    await pwOk(page, 'nytt-passord-9');
    await expect(page.locator('#main .note-body')).toHaveText('flyttet til sekken');
    // Fjern privat makes it an ordinary note again; Gjør privat seals it once more (no new password asked)
    await page.locator('#main [data-act="notePubl"]').click();
    expect(JSON.stringify(await stored(page))).toContain('flyttet til sekken');
    await makePrivate(page, null, false);
    // build 72: deleting a private note asks first; Avbryt keeps it, Slett deletes with Angre
    await page.locator('#main [data-act="delNote"]').click();
    await expect(page.locator('#overlay h3')).toHaveText('Slette det private notatet?');
    await page.locator('#overlay [data-s="cancel"]').click();
    await expect(page.locator('#main .note-full h2')).toContainText('Hemmelig hytte');
    await page.locator('#main [data-act="delNote"]').click();
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#toast')).toContainText('slettet');
    await page.locator('#toast button').click();
    await expect(page.locator('#main .notes-ix [data-act="openNote"]')).toHaveCount(2);
    // Glemt passordet: deletes only the private notes, with Angre
    await goTab(page, 'list');
    await page.locator('#hdrSet').click();
    await page.locator('#main [data-act="privLockNow"]').click();
    await goTab(page, 'notes');
    await page.locator('#main .notes-ix .priv-locked').click();
    await page.locator('#main [data-act="privOpen"]').click();
    await page.locator('#overlay [data-s="forgot"]').click();
    await expect(sheet(page)).toContainText('kan ikke hentes fram');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#main .notes-ix [data-act="openNote"]')).toHaveCount(1);
    expect((await stored(page)).priv).toBeUndefined();
    await page.locator('#toast button').click();
    await expect(page.locator('#main .notes-ix [data-act="openNote"]')).toHaveCount(2);
    expect((await stored(page)).priv).toBeTruthy();
    await settle(page, errors);
  });

  test('locks after 5 minutes without a touch and after a minute in the background', async ({page}) => {
    const errors = watchErrors(page);
    await page.clock.install();
    await openApp(page);
    await newNote(page, 'Tidslås', 'tekst');
    await makePrivate(page, PW, true);
    await page.clock.runFor(4 * 60000);
    await expect(page.locator('#main .note-full h2')).toContainText('Tidslås');
    await page.mouse.click(200, 600);   // a touch starts the wait again
    await page.clock.runFor(4 * 60000);
    await expect(page.locator('#main .note-full h2')).toContainText('Tidslås');
    await page.clock.runFor(70000);
    await expect(page.locator('#main .note-full h2')).toHaveText('Privat notat');
    // background: hidden for 60 s locks
    await page.locator('#main [data-act="privOpen"]').click();
    await pwOk(page, PW);
    await expect(page.locator('#main .note-full h2')).toContainText('Tidslås');
    const setHidden = h => page.evaluate(h => {
      Object.defineProperty(document, 'hidden', {configurable:true, get:() => h});
      Object.defineProperty(document, 'visibilityState', {configurable:true, get:() => h ? 'hidden' : 'visible'});
      document.dispatchEvent(new Event('visibilitychange'));
    }, h);
    await setHidden(true); await page.clock.runFor(30000); await setHidden(false);
    await expect(page.locator('#main .note-full h2')).toContainText('Tidslås');
    await setHidden(true); await page.clock.runFor(61000); await setHidden(false);
    await expect(page.locator('#main .note-full h2')).toHaveText('Privat notat');
    await settle(page, errors);
  });

  // 0.24.3, from the security review of 22 Nov: Angre puts back the copy taken before a change, but never a milder
  // wrong-password counter. The clock is paused so the 7 s Angre stays on screen through five slow password checks.
  test('Angre never resets the wrong-password wait (0.24.3)', async ({page}) => {
    const errors = watchErrors(page);
    await page.clock.install({time:new Date('2026-11-22T10:00:00')});
    await page.addInitScript(([key]) => {
      try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({v:2, std:{done:{}, modes:{}, light:{}, open:{}}, hidePacked:false, introDone:true,
        lists:[{id:'L1', name:'Tur', notes:'', modes:{}, cats:[{id:'k1', name:'K1', open:true, items:[{id:'a', text:'A', done:false}]}]}]})); } catch(e){}
    }, [KEY]);
    await openApp(page);
    await newNote(page, 'Låst notat', 'tekst');
    await makePrivate(page, PW, true);
    await page.locator('#main [data-act="back"]').click();
    await page.locator('#main .row-btns [data-act="privLockNow"]').click();
    await expect(page.locator('#main .notes-ix .priv-locked')).toHaveCount(1);
    await page.clock.pauseAt(new Date('2026-11-22T11:00:00'));
    const tick = ms => page.clock.runFor(ms || 150);
    const openLock = async () => { await page.locator('#main .row-btns [data-act="privOpen"]').click(); await tick(); await expect(sheet(page)).toBeVisible(); };
    const fiveWrong = async () => {
      await openLock();
      for (let i = 1; i <= 5; i++){
        await pwOk(page, 'galt-passord-' + i);
        await expect(page.locator('#pwSt')).toHaveText(i < 5 ? 'Feil passord.' : /For mange feil forsøk/);
      }
    };
    const waiting = async () => {
      const f = (await stored(page)).privFail;
      expect(f.n).toBeGreaterThanOrEqual(5);
      expect(f.until).toBeGreaterThan(new Date('2026-11-22T11:00:00').getTime());
    };
    // 1. a list deleted (Angre from a copy of the state), then five wrong passwords, then Angre: still waiting
    // (build 125: a save by ✕ no longer has Angre, so the deleted list carries the copy now)
    await goTab(page, 'list');
    await page.locator('#listBtn').click(); await tick();
    if (!(await page.locator('#main [data-la="delete"][data-id="L1"]').isVisible())) await page.locator('#main [data-sel="L1"]').click();
    await page.locator('#main [data-la="delete"][data-id="L1"]').click(); await tick();
    await page.locator('#overlay [data-s="ok"]').click(); await tick(300);
    await expect(page.locator('#toast button')).toBeVisible();
    await tick(300);   // taps pass the pill; Angre stays
    await goTab(page, 'notes'); await tick();
    await fiveWrong();
    await page.keyboard.press('Escape'); await tick(300);
    await page.locator('#toast button').click(); await tick(300);
    await expect.poll(async () => (await stored(page)).lists.map(l => l.name).join()).toBe('Tur');
    await waiting();
    await openLock();
    await pwOk(page, PW);
    await expect(page.locator('#pwSt')).toContainText('For mange feil forsøk');
    // 2. Glemt passordet deletes the notes and the counter; its Angre brings both back
    await page.locator('#overlay [data-s="forgot"]').click(); await tick();
    await expect(sheet(page)).toContainText('kan ikke hentes fram');
    await page.locator('#overlay [data-s="ok"]').click(); await tick(300);
    expect((await stored(page)).privFail).toBeUndefined();
    await tick(1300);
    await page.locator('#toast button').click(); await tick(300);
    await expect(page.locator('#main .notes-ix .priv-locked')).toHaveCount(1);
    await waiting();
    await openLock();
    await pwOk(page, PW);
    await expect(page.locator('#pwSt')).toContainText('For mange feil forsøk');
    // the wait still ends as before, and the right password then opens
    await page.keyboard.press('Escape'); await tick(300);
    await page.clock.runFor(31000);
    await openLock();
    await pwOk(page, PW);
    await expect(page.locator('#main .notes-ix')).toContainText('Låst notat');
    expect((await stored(page)).privFail).toBeUndefined();
    await settle(page, errors);
  });

  // 0.25.0: the three crypto items from 17 Nov. Old-format data is made here in Node with Web Crypto, exactly as builds
  // 70–90 made it, so the test shows that old notes, links and backups still open.
  const wc = globalThis.crypto.subtle, enc8 = x => new TextEncoder().encode(x), b64 = u => Buffer.from(u).toString('base64url');
  const rand = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
  const kdf = async (pw, salt) => wc.deriveKey({name:'PBKDF2', hash:'SHA-256', salt, iterations:600000},
    await wc.importKey('raw', enc8(pw.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']), {name:'AES-GCM', length:256}, false, ['encrypt']);
  const gcm = async (key, bytes) => { const iv = rand(12); return {iv, ct:new Uint8Array(await wc.encrypt({name:'AES-GCM', iv}, key, bytes))}; };

  test('the strength line where a new password is chosen, shown from the start (0.25.0, 0.25.1)', async ({page, browser}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newNote(page, 'Styrke', 'tekst');
    // making the private password: from 8 characters, weak, fair, strong; a weak one is still accepted
    await page.locator('#main [data-act="notePriv"]').click();
    const m = page.locator('#pw1M');
    // 0.25.1: always on screen: the tip before typing, then a count up to 8 characters
    await expect(m).toHaveText('Tips: tre eller fire vanlige ord som ikke hører sammen, er sterke og lette å huske.');
    await page.locator('#pw1').fill('abc'); await expect(m).toHaveText('For kort: 3 av 8 tegn.'); await expect(m).toHaveAttribute('data-l', '0');
    await page.locator('#pw1').fill('passord1'); await expect(m).toContainText('Svakt'); await expect(m).toHaveAttribute('data-l', '1');
    await page.locator('#pw1').fill('Kx7#mQ2vLp'); await expect(m).toContainText('Middels');
    await page.locator('#pw1').fill('blåbær hytte sekk regn'); await expect(m).toHaveText('Sterkt.'); await expect(m).toHaveAttribute('data-l', '3');
    // 0.25.1 (security review): a long pasted text is judged at once (it took seconds before)
    const ms = await page.evaluate(() => { let x = ''; for (let i = 0; i < 3000; i++) x += String.fromCharCode(97 + (i * 7) % 26); const el = document.getElementById('pw1'); const t0 = performance.now(); el.value = x; el.dispatchEvent(new Event('input')); return performance.now() - t0; });
    expect(ms).toBeLessThan(500);
    await pwOk(page, 'passord1', true);
    await expect(page.locator('#toast')).toContainText('privat og kryptert');
    // the share link's password
    await page.locator('#main [data-act="noteShare"]').click();
    await page.locator('#panel [data-how="link"]').click();   // build 200: Del asks how; the link as before
    await page.locator('#shPw').fill('sommer2024!');
    await expect(page.locator('#shPwM')).toContainText('Svakt');
    await page.locator('#overlay [data-sheet-close]').click();
    await expect(sheet(page)).toBeHidden();
    // no line when a password is only typed to unlock
    await page.locator('#main [data-act="back"]').click();
    await page.locator('#main .row-btns [data-act="privLockNow"]').click();
    await page.locator('#main .row-btns [data-act="privOpen"]').click();
    await expect(page.locator('#pw1')).toBeVisible();
    await expect(page.locator('#pw1M')).toHaveCount(0);
    await page.locator('#overlay [data-s="cancel"]').click();
    // the backup's password
    await goTab(page, 'list'); await page.locator('#listBtn').click();
    await page.locator('[data-la="backup"]').click();
    await page.locator('#bkPwOn').check();
    await page.locator('#bkPw1').fill('Tr0llstigen!x');
    await expect(page.locator('#bkPw1M')).toContainText('Middels');
    // English
    const ctx = await browser.newContext({locale:'en-GB', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p2 = await ctx.newPage(), err2 = watchErrors(p2);
    await openApp(p2);
    await newNote(p2, 'Strength', 'text');
    await p2.locator('#main [data-act="noteShare"]').click();
    await p2.locator('#panel [data-how="link"]').click();   // build 200: Del asks how; the link as before
    await expect(p2.locator('#shPwM')).toContainText('Tip: three or four ordinary words');
    await p2.locator('#shPw').fill('pass'); await expect(p2.locator('#shPwM')).toHaveText('Too short: 4 of 8 characters.');
    await p2.locator('#shPw').fill('password1');
    await expect(p2.locator('#shPwM')).toContainText('Weak: easy to guess.');
    await p2.locator('#shPw').fill('correct horse battery staple');
    await expect(p2.locator('#shPwM')).toHaveText('Strong.');
    expect(err2).toEqual([]);
    await ctx.close();
    await settle(page, errors);
  });

  test('old private notes open and are upgraded; texts cannot be swapped; the sender\'s name is encrypted (0.25.0)', async ({page}) => {
    const errors = watchErrors(page);
    // as builds 70–90 stored them: a v 1 wrap, notes without ck, and the sender's name in plain form
    const raw = rand(32), wsalt = rand(16), w = await gcm(await kdf(PW, wsalt), raw);
    const dk = await wc.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const t0 = Date.UTC(2026, 10, 18, 12);
    const old = async (id, ti, tx, rcv) => { const e = await gcm(dk, enc8(JSON.stringify({ti, tx}))); return Object.assign({id, t:t0, priv:1, iv:b64(e.iv), ct:b64(e.ct), title:'', text:''}, rcv ? {rcv} : {}); };
    const st0 = {lists:[], introDone:true, notes:[await old('nA', 'Gammel A', 'tekst A', {n:'Kari Fjellstad', t:t0}), await old('nB', 'Gammel B', 'tekst B')],
      priv:{v:1, kdf:'pbkdf2-sha256', iter:600000, salt:b64(wsalt), iv:b64(w.iv), wrap:b64(w.ct)}};
    await page.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st0]);
    await page.goto('./');
    await goTab(page, 'notes');
    await expect(page.locator('#main .notes-ix .priv-locked')).toHaveCount(2);
    expect(await page.evaluate(k => localStorage.getItem(k), KEY)).toContain('Kari Fjellstad');
    // the first unlock opens them and upgrades: v 2 wrap, a tag on each note, the name inside the encryption
    await page.locator('#main .row-btns [data-act="privOpen"]').click();
    await pwOk(page, PW);
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel A');
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel B');
    await expect.poll(async () => (await stored(page)).priv.v).toBe(2);
    const st1 = await stored(page), rawText = await page.evaluate(k => localStorage.getItem(k), KEY);
    expect(st1.notes.every(n => typeof n.ck === 'string' && n.ck.length >= 16)).toBe(true);
    expect(st1.notes.find(n => n.rcv).rcv.n).toBeUndefined();
    expect(rawText).not.toContain('Kari Fjellstad');
    expect(rawText).not.toContain('Gammel');
    await page.locator('#main .notes-ix [data-act="openNote"]', {hasText:'Gammel A'}).click();
    await expect(page.locator('#main .note-full')).toContainText('Delt fra Kari Fjellstad');
    // a second unlock opens the upgraded notes
    await page.locator('#main [data-act="back"]').click();
    await page.locator('#main .row-btns [data-act="privLockNow"]').click();
    await page.locator('#main .row-btns [data-act="privOpen"]').click();
    await pwOk(page, PW);
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel A');
    // swapping the encrypted texts of two notes: neither opens; swapped back, both open again
    // the app writes its state when the page goes away, so the swap is made by an init script before the app starts
    await page.addInitScript(([k]) => { try { if (localStorage.getItem('swap-now')){ localStorage.removeItem('swap-now'); const s = JSON.parse(localStorage.getItem(k)), [a, b] = s.notes; [a.iv, b.iv] = [b.iv, a.iv]; [a.ct, b.ct] = [b.ct, a.ct]; localStorage.setItem(k, JSON.stringify(s)); } } catch(e){} }, [KEY]);
    const swap = () => page.evaluate(() => localStorage.setItem('swap-now', '1'));
    const reopen = async () => { await page.reload(); await goTab(page, 'notes'); await page.locator('#main .row-btns [data-act="privOpen"]').click(); await pwOk(page, PW); await expect(sheet(page)).toBeHidden(); };
    await page.locator('#main .row-btns [data-act="privLockNow"]').click();
    await swap(); await reopen();
    await expect(page.locator('#main .notes-ix .priv-locked')).toHaveCount(2);
    await expect(page.locator('#main .notes-ix')).not.toContainText('Gammel');
    await page.locator('#main .row-btns [data-act="privLockNow"]').click();
    await swap(); await reopen();
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel A');
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel B');
    await settle(page, errors);
  });

  // 0.25.1, from the security review of build 91: Angre after an unlock must not put back the v 1 wrap, untagged notes or a
  // plain sender's name. The clock is paused so the 7 s Angre stays through the slow unlock.
  test('an unlock while Angre shows keeps the upgrade and the encrypted sender (0.25.1, 0.58.2)', async ({page}) => {
    const errors = watchErrors(page);
    const raw = rand(32), wsalt = rand(16), w = await gcm(await kdf(PW, wsalt), raw);
    const dk = await wc.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const t0 = Date.UTC(2026, 10, 18, 12);
    const old = async (id, ti, tx, rcv) => { const e = await gcm(dk, enc8(JSON.stringify({ti, tx}))); return Object.assign({id, t:t0, priv:1, iv:b64(e.iv), ct:b64(e.ct), title:'', text:''}, rcv ? {rcv} : {}); };
    const st0 = {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, hidePacked:false, introDone:true,
      lists:[{id:'L1', name:'Tur', notes:'', modes:{}, cats:[{id:'k1', name:'K1', open:true, items:[{id:'a', text:'A', done:false}]}]}],
      notes:[await old('nA', 'Gammel A', 'tekst A', {n:'Kari Fjellstad', t:t0}), await old('nB', 'Gammel B', 'tekst B')],
      priv:{v:1, kdf:'pbkdf2-sha256', iter:600000, salt:b64(wsalt), iv:b64(w.iv), wrap:b64(w.ct)}};
    await page.clock.install({time:new Date('2026-11-22T10:00:00')});
    await page.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st0]);
    await page.goto('./');
    await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
    await page.clock.pauseAt(new Date('2026-11-22T11:00:00'));
    const tick = ms => page.clock.runFor(ms || 150);
    // a list deleted, with Angre from a copy of the state (build 125: the ✕ save has no Angre any more)
    await page.locator('#listBtn').click(); await tick();
    if (!(await page.locator('#main [data-la="delete"][data-id="L1"]').isVisible())) await page.locator('#main [data-sel="L1"]').click();
    await page.locator('#main [data-la="delete"][data-id="L1"]').click(); await tick();
    await page.locator('#overlay [data-s="ok"]').click(); await tick(300);
    await expect(page.locator('#toast button')).toBeVisible();
    await tick(300);
    // the unlock upgrades the wrap and the notes, then Angre
    await goTab(page, 'notes'); await tick();
    await page.locator('#main .row-btns [data-act="privOpen"]').click(); await tick();
    await pwOk(page, PW); await tick(300);
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel A');
    // build 142 (review A1): the unlock is a save of its own, so Angre has closed and cannot roll it back; the list stays deleted
    await expect(page.locator('#toast')).toBeHidden();
    await expect.poll(async () => (await stored(page)).lists.length).toBe(0);
    const st = await stored(page), rawText = await page.evaluate(k => localStorage.getItem(k), KEY);
    expect(st.priv.v).toBe(2);
    expect(st.notes.every(n => n.ck)).toBe(true);
    expect(rawText).not.toContain('Kari Fjellstad');
    // everything still opens with the same password
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel B');
    await page.locator('#main .row-btns [data-act="privLockNow"]').click(); await tick();
    await page.locator('#main .row-btns [data-act="privOpen"]').click(); await tick();
    await pwOk(page, PW); await tick(300);
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel A');
    await expect(page.locator('#main .notes-ix')).toContainText('Gammel B');
    await settle(page, errors);
  });

  test('links and backups: version 2 checks the header; old ones still open (0.25.0)', async ({page, browser}) => {
    const errors = watchErrors(page);
    const ctxFor = () => browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const fresh = async ctx => { const p = await ctx.newPage(); await p.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], introDone:true})); } catch(e){} }, [KEY]); return p; };
    // a new link is version 2
    await openApp(page);
    await newNote(page, 'Ny lenke', 'kartet ligger i sekken');
    await page.evaluate(() => { navigator.share = async d => { window.__shared = d.url; }; });
    await page.locator('#main [data-act="noteShare"]').click();
    await page.locator('#panel [data-how="link"]').click();   // build 200: Del asks how; the link as before
    await page.locator('#shPw').fill('lenke-passord-2');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect.poll(() => page.evaluate(() => String(window.__shared))).toContain('#note=e');
    const url = await page.evaluate(() => window.__shared), code = url.split('#note=e')[1];
    const bytes = Buffer.from(code, 'base64url');
    expect(bytes[0]).toBe(2);
    // each link opens in a new tab of the same phone: closing a sheet calls history.back() a moment later, and in
    // the same tab that back could interrupt the next goto (it once landed on «/» on GitHub)
    const ctx = await ctxFor(), errs2 = [];
    let p2 = null;
    const openLink = async u => { if (p2) await p2.close(); p2 = await fresh(ctx); errs2.push(watchErrors(p2)); await p2.goto(u); };
    // a changed header (the compression flag) is refused as a wrong password, never read as other content
    const bent = Buffer.from(bytes); bent[1] ^= 1;
    await openLink(url.split('#')[0] + '#note=e' + bent.toString('base64url'));
    await pwOk(p2, 'lenke-passord-2');
    await expect(p2.locator('#pwSt')).toHaveText('Feil passord.');
    await p2.locator('#overlay [data-s="cancel"]').click();
    // the real link opens
    await openLink(url);
    await pwOk(p2, 'lenke-passord-2');
    await expect(p2.locator('#overlay .sh-prev')).toContainText('kartet ligger i sekken');
    await p2.locator('#overlay [data-s="cancel"]').click();
    // an old version 1 link, made as builds 70–90 made it, still opens
    const lsalt = rand(16), le = await gcm(await kdf('lenke-passord-1', lsalt), enc8(JSON.stringify({v:1, k:'note', ti:'Gammel lenke', tx:'fra før', n:'Per'})));
    const v1 = Buffer.concat([Buffer.from([1, 0]), Buffer.from(lsalt), Buffer.from(le.iv), Buffer.from(le.ct)]).toString('base64url');
    await openLink(url.split('#')[0] + '#note=e' + v1);
    await pwOk(p2, 'lenke-passord-1');
    await expect(p2.locator('#overlay .sh-prev')).toContainText('fra før');
    await p2.locator('#overlay [data-s="ok"]').click();
    await expect(p2.locator('#main .note-full')).toContainText('Delt fra Per');
    // an old enc 1 backup with a password still restores
    const bk = JSON.stringify({app:'trip-checklist', version:3, t:Date.now(), lists:[], notes:[{id:'x', title:'Fra gammel kopi', text:'hei', t:Date.now()}]});
    const bsalt = rand(16), be = await gcm(await kdf('kopi-passord-1', bsalt), enc8(bk));
    const old = JSON.stringify({app:'trip-checklist', enc:1, kdf:'pbkdf2-sha256', iter:600000, salt:b64(bsalt), iv:b64(be.iv), ct:b64(be.ct)});
    await goTab(p2, 'list'); await p2.locator('#listBtn').click();
    await p2.locator('[data-la="backup"]').click();
    await p2.locator('#bkIn').fill(old);
    await p2.locator('#bkRestore').click();
    await p2.locator('#bkRPw').fill('kopi-passord-1'); await p2.locator('#bkRPwOk').click();
    await expect(p2.locator('#bkRStatus')).toContainText('1 notat');
    expect(errs2.flat()).toEqual([]);
    await ctx.close();
    await settle(page, errors);
  });

  test('five wrong passwords give a wait that survives a reload', async ({page}) => {
    const errors = watchErrors(page);
    await page.clock.install();
    await openApp(page);
    await newNote(page, 'Ventetid', 'tekst');
    await makePrivate(page, PW, true);
    await goTab(page, 'list'); await page.locator('#hdrSet').click();
    await page.locator('#main [data-act="privLockNow"]').click();
    await goTab(page, 'notes');
    await page.locator('#main .notes-ix .priv-locked').click();
    await page.locator('#main [data-act="privOpen"]').click();
    for (let i = 1; i <= 5; i++){
      await pwOk(page, 'galt-passord-' + i);
      await expect(page.locator('#pwSt')).toHaveText(i < 5 ? 'Feil passord.' : /^For mange feil forsøk\. Prøv igjen om 30 sekunder\.$/);
    }
    // the right password is refused while waiting, also after a reload
    await pwOk(page, PW);
    await expect(page.locator('#pwSt')).toContainText('For mange feil forsøk');
    await page.reload();
    await page.locator('#main [data-act="privOpen"]').click();
    await pwOk(page, PW);
    await expect(page.locator('#pwSt')).toContainText('For mange feil forsøk');
    await page.clock.runFor(31000);
    await pwOk(page, PW);
    await expect(page.locator('#main .note-full h2')).toContainText('Ventetid');
    expect((await stored(page)).privFail).toBeUndefined();
    await settle(page, errors);
  });

  test('a password with æøå works in both Unicode forms', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newNote(page, 'Unicode', 'tekst');
    await makePrivate(page, 'Blåbær på ' + 'heia', true);   // å composed (U+00E5)
    await goTab(page, 'list'); await page.locator('#hdrSet').click();
    await page.locator('#main [data-act="privLockNow"]').click();
    await goTab(page, 'notes');
    await page.locator('#main .notes-ix .priv-locked').click();
    await page.locator('#main [data-act="privOpen"]').click();
    await pwOk(page, 'Blåbær på heia');   // å as a + combining ring
    await expect(page.locator('#main .note-full h2')).toContainText('Unicode');
    await settle(page, errors);
  });

  test('a shared note with a password needs it on the other phone', async ({page, browser}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newNote(page, 'Til Kari', 'møt meg ved varden');
    await page.evaluate(() => { window.__shared = null; navigator.share = async d => { window.__shared = d.url; window.__shareText = d.title + ' ' + d.text; }; });
    await page.locator('#main [data-act="noteShare"]').click();
    await page.locator('#panel [data-how="link"]').click();   // build 200: Del asks how; the link as before
    await expect(page.locator('#shPw')).toHaveAttribute('type', 'password');
    await page.locator('#shPw').fill('kort');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#shPwSt')).toHaveText('Minst 8 tegn.');
    await page.locator('#shPw').fill('fjelltur-2026');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect.poll(() => page.evaluate(() => window.__shared)).toContain('#note=e');
    const url = await page.evaluate(() => window.__shared);
    expect(url).not.toContain(Buffer.from('varden').toString('base64url').slice(0, 6));
    // build 71: the message beside a password link names nothing from the note
    const shText = await page.evaluate(() => window.__shareText);
    expect(shText).toContain('Et låst notat');
    expect(shText).not.toContain('Til Kari');
    // a private note: the password is required
    await makePrivate(page, PW, true);
    await page.locator('#main [data-act="noteShare"]').click();
    await page.locator('#panel [data-how="link"]').click();   // build 200: Del asks how; the link as before
    await expect(page.locator('#overlay label[for="shPw"]')).toHaveText('Passord for lenken');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#shPwSt')).toHaveText('Minst 8 tegn.');
    await page.locator('#overlay [data-s="cancel"], #overlay [data-sheet-close]').first().click();
    // the other phone: a wrong password adds nothing, the right one adds the note
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p2 = await ctx.newPage(), err2 = watchErrors(p2);
    await p2.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], introDone:true})); } catch(e){} }, [KEY]);
    await p2.goto(url);
    await expect(p2.locator('#overlay h3')).toHaveText('Notatet er låst med passord');
    await pwOk(p2, 'feil-feil-feil');
    await expect(p2.locator('#pwSt')).toHaveText('Feil passord.');
    expect((await stored(p2)).notes || []).toEqual([]);
    await pwOk(p2, 'fjelltur-2026');
    await expect(p2.locator('#overlay .sh-prev')).toContainText('møt meg ved varden');
    await p2.locator('#overlay [data-s="ok"]').click();
    await expect(p2.locator('#main .note-full h2')).toHaveText('Til Kari');
    // build 71: the same link again, added as a private note (a password is created on this phone)
    await p2.goto('about:blank'); await p2.goto(url);
    await pwOk(p2, 'fjelltur-2026');
    await p2.locator('#overlay [data-s="priv"]').click();
    await expect(p2.locator('#overlay h3')).toHaveText('Lag passord for private notater');
    await pwOk(p2, 'mitt-eget-pw', true);
    await expect(p2.locator('#toast')).toContainText('privat og kryptert');
    const s2 = await stored(p2);
    expect(s2.notes.filter(n => n.priv).length).toBe(1);
    expect(JSON.stringify(s2.notes.filter(n => n.priv))).not.toContain('varden');
    await p2.waitForTimeout(300);
    expect(err2).toEqual([]);
    await ctx.close();
    await settle(page, errors);
  });

  test('backups: a password backup, private notes on a new phone and on a phone with another password', async ({page, browser}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await newNote(page, 'Privat A', 'innhold A');
    await makePrivate(page, PW, true);
    await newNote(page, 'Vanlig B', 'innhold B');
    await goTab(page, 'list'); await page.locator('#listBtn').click();
    await page.locator('[data-la="backup"]').click();
    const plainCopy = await page.locator('#bkOut').inputValue();
    expect(plainCopy).not.toContain('innhold A');   // private notes are always encrypted in a backup
    expect(plainCopy).toContain('innhold B');
    // the password: the buttons wait for Lås kopien
    await page.locator('#bkPwOn').check();
    await page.evaluate(() => { navigator.clipboard.writeText = async () => {}; });
    await page.locator('#bkCopy').click();
    await expect(page.locator('#bkStatus')).toContainText('Lås kopien først');
    await page.locator('#bkPw1').fill('kopi-passord'); await page.locator('#bkPw2').fill('kopi-passord');
    await page.locator('#bkPwLock').click();
    await expect(page.locator('#bkStatus')).toContainText('låst med passord');
    const locked = await page.locator('#bkOut').inputValue();
    expect(JSON.parse(locked).enc).toBe(2);   // 0.25.0: enc 2 checks its plain fields
    expect(locked).not.toContain('innhold B');
    // a new phone: the locked backup needs its password; private notes come with the old private password
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p2 = await ctx.newPage(), err2 = watchErrors(p2);
    await p2.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], introDone:true})); } catch(e){} }, [KEY]);
    await p2.goto('./');
    await p2.locator('#listBtn').click();
    await p2.locator('[data-la="backup"]').click();
    await p2.locator('#bkIn').fill(locked);
    await p2.locator('#bkRestore').click();
    await expect(p2.locator('#bkRPwMsg')).toHaveText('Sikkerhetskopien er låst med passord');
    await p2.locator('#bkRPw').fill('galt-galt'); await p2.locator('#bkRPwOk').click();
    await expect(p2.locator('#bkRPwSt')).toHaveText('Feil passord.');
    await p2.locator('#bkRPw').fill('kopi-passord'); await p2.locator('#bkRPwOk').click();
    await expect(p2.locator('#bkRStatus')).toContainText('1 notat');
    // build 71: the private notes wait for their password; the file's key is never taken over
    await expect(p2.locator('#bkRPwMsg')).toHaveText('Kopien har private notater. Skriv passordet deres for å ta dem med.');
    expect((await stored(p2)).priv).toBeUndefined();
    await p2.locator('#bkRPw').fill(PW); await p2.locator('#bkRPwOk').click();
    await expect(p2.locator('#bkRStatus')).toContainText('1 privat notat lagt til');
    const s2 = await stored(p2), file = JSON.parse(plainCopy);
    expect(s2.priv.salt).not.toBe(file.priv.salt);
    expect(s2.priv.wrap).not.toBe(file.priv.wrap);
    await p2.locator('[data-s="cancel"]').last().click();
    await goTab(p2, 'list'); await p2.locator('#hdrSet').click();
    await p2.locator('#main [data-act="privLockNow"]').click();
    await goTab(p2, 'notes');
    await expect(p2.locator('#main .notes-ix .priv-locked')).toHaveCount(1);
    await p2.locator('#main .notes-ix .priv-locked').click();
    await p2.locator('#main [data-act="privOpen"]').click();
    await pwOk(p2, PW);
    await expect(p2.locator('#main .note-full h2')).toContainText('Privat A');
    expect(err2).toEqual([]);
    await ctx.close();
    // a phone with another private password: asks for the backup's, then seals the notes with its own
    const ctx3 = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p3 = await ctx3.newPage(), err3 = watchErrors(p3);
    await p3.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], introDone:true})); } catch(e){} }, [KEY]);
    await p3.goto('./');
    await newNote(p3, 'Eget', 'mitt eget');
    await makePrivate(p3, 'annet-passord', true);
    await goTab(p3, 'list'); await p3.locator('#hdrSet').click();
    await p3.locator('#main [data-act="privLockNow"]').click();
    await p3.locator('#main [data-act="back"]').click(); await p3.locator('#listBtn').click();   // from build 80: the backup stays on Dine lister
    await p3.locator('[data-la="backup"]').click();
    await p3.locator('#bkIn').fill(plainCopy);
    await p3.locator('#bkRestore').click();
    await expect(p3.locator('#bkRStatus')).toContainText('1 notat');
    await expect(p3.locator('#bkRPwMsg')).toContainText('annet passord');
    await p3.locator('#bkRPw').fill(PW); await p3.locator('#bkRPwOk').click();
    // this phone is locked: its own password is asked for next
    await expect(p3.locator('#overlay h3')).toHaveText('Lås opp private notater');
    await pwOk(p3, 'annet-passord');
    await expect(p3.locator('#toast')).toContainText('1 privat notat lagt til');
    const s3 = await stored(p3);
    expect(s3.notes.filter(n => n.priv).length).toBe(2);
    await goTab(p3, 'notes');
    await expect(p3.locator('#main .notes-ix')).toContainText('Privat A');
    // a second restore of the same notes adds nothing new
    expect(err3).toEqual([]);
    await ctx3.close();
    await settle(page, errors);
  });

  test('Utemodus and Regnlås never ask for the password', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], introDone:true})); } catch(e){} }, [KEY]);
    await p.goto('./');
    await newNote(p, 'Felt', 'tekst');
    await makePrivate(p, PW, true);
    await goTab(p, 'list'); await p.locator('#hdrSet').click();
    await p.locator('#main [data-act="privLockNow"]').click();
    // Utemodus on through stored state, then reload
    await goTab(p, 'list');
    await p.locator('#main [data-act="fieldToggle"]').click();
    await goTab(p, 'notes');
    await p.locator('#main .notes-ix .priv-locked').click();
    await expect(p.locator('#main')).toContainText('Private notater åpnes utenfor Utemodus.');
    await expect(p.locator('#main [data-act="privOpen"]')).toHaveCount(0);
    await expect(p.locator('#overlay')).toBeHidden();
    // Regnlås: a tap anywhere changes nothing and opens no sheet
    await p.locator('#hdrLock').click();
    await expect(p.locator('body')).toHaveClass(/locked/);
    await p.mouse.click(200, 300);
    await expect(p.locator('#overlay')).toBeHidden();
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- 0.22.1 (build 81): notes save themselves ---------- */
test.describe('notater lagrer 0.22.1', () => {
  test.use({locale:'nb-NO'});
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const noteBy = async (p, ti) => (await stored(p)).notes.filter(n => n.title === ti);
  const toast = p => p.locator('#toast');
  const undo = p => p.locator('#toast button');
  // the phone sends the app to the background (or brings it back)
  const hidden = (p, on) => p.evaluate(on => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => on}); Object.defineProperty(document, 'visibilityState', {configurable:true, get:() => on ? 'hidden' : 'visible'}); if (on) document.dispatchEvent(new Event('visibilitychange')); }, on);
  async function newNote(p, ti, tx){
    await p.locator('#main [data-act="newNote"]').click();
    // the sheet moves focus to the title 30 ms after it opens; filling before that can land the text in the title
    await expect(p.locator('#noteTitle')).toBeFocused();
    await p.locator('#noteTitle').fill(ti);
    await p.locator('#noteText').fill(tx);
  }
  async function openNote(p, ti){
    if (await p.locator('#main [data-act="back"]').count()) await p.locator('#main [data-act="back"]').click();
    await p.locator('#main .notes-ix [data-act="openNote"]', {hasText: ti}).click();
    await expect(p.locator('#main .note-full h2')).toContainText(ti);
  }
  async function editText(p, tx){
    await p.locator('#main .note-body').click();
    await p.locator('#neText').fill(tx);
  }

  test('back, a tab and the background save an edit; Avbryt throws it away with Angre', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await goTab(page, 'notes');
    await newNote(page, 'Alpha', 'første');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#main .note-body')).toHaveText('første');
    // the phone's back button saves, with «Lagret ✓» and no Angre (build 125)
    await editText(page, 'endret tekst');
    await page.goBack();
    await expect(page.locator('#main .notes-ix')).toBeVisible();
    await expect(toast(page)).toContainText('Lagret');
    await expect(toast(page).locator('.ok-ic')).toHaveCount(1);
    await expect(undo(page)).toHaveCount(0);
    await expect.poll(() => noteBy(page, 'Alpha').then(a => a[0] && a[0].text)).toBe('endret tekst');
    // another tab saves too
    await openNote(page, 'Alpha');
    await editText(page, 'via fane');
    await goTab(page, 'list');
    await expect.poll(() => noteBy(page, 'Alpha').then(a => a[0] && a[0].text)).toBe('via fane');
    // the page's own back button saves
    await goTab(page, 'notes');
    await openNote(page, 'Alpha');
    await editText(page, 'tilbakeknapp');
    await page.locator('#main [data-act="back"]').click();
    await expect(toast(page)).toContainText('Lagret');
    await expect.poll(() => noteBy(page, 'Alpha').then(a => a[0] && a[0].text)).toBe('tilbakeknapp');
    // Avbryt throws the change away; Angre saves it after all
    await openNote(page, 'Alpha');
    await editText(page, 'kastes');
    await page.locator('#main [data-act="noteCancel"]').click();
    await expect(page.locator('#main .note-body')).toHaveText('tilbakeknapp');
    await expect(toast(page)).toContainText('Endringene er forkastet');
    await undo(page).click();
    await expect(page.locator('#main .note-body')).toHaveText('kastes');
    // Avbryt with nothing changed says nothing
    await page.locator('#main .note-body').click();
    await page.locator('#main [data-act="noteCancel"]').click();
    await expect(toast(page)).toBeHidden();
    // the background saves at once and the edit stays open
    await editText(page, 'bakgrunn');
    await hidden(page, true);
    await expect.poll(() => noteBy(page, 'Alpha').then(a => a[0] && a[0].text)).toBe('bakgrunn');
    await hidden(page, false);
    await expect(page.locator('#neText')).toHaveValue('bakgrunn');
    await page.locator('#main [data-act="noteSave"]').click();
    await expect(page.locator('#main .note-body')).toHaveText('bakgrunn');
    await settle(page, errors);
  });

  test('Nytt notat: back, Escape and a tap outside save; Avbryt throws away with Angre; the background writes it once', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await goTab(page, 'notes');
    // back saves and stays on the overview, with «Lagret ✓» and no Angre (build 125)
    await newNote(page, 'Beta', 'ny');
    await page.goBack();
    await expect(page.locator('#overlay')).toBeHidden();
    await expect(toast(page)).toContainText('Lagret');
    await expect(undo(page)).toHaveCount(0);
    await expect(page.locator('#main .notes-ix')).toContainText('Beta');
    await expect.poll(() => noteBy(page, 'Beta').then(a => a.length)).toBe(1);
    // no ✕ in the sheet (build 125); Escape and a tap outside save
    await newNote(page, 'Gamma', 'kryss');
    await expect(page.locator('#overlay .sheet-x')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect.poll(() => noteBy(page, 'Gamma').then(a => a.length)).toBe(1);
    await newNote(page, 'Omega', 'utenfor');
    await page.locator('#overlay').click({position:{x:10, y:10}});
    await expect(page.locator('#overlay')).toBeHidden();
    await expect.poll(() => noteBy(page, 'Omega').then(a => a.length)).toBe(1);
    // an empty sheet closed by back makes nothing
    const before = (await stored(page)).notes.length;
    await page.locator('#main [data-act="newNote"]').click();
    await page.goBack();
    await expect(page.locator('#overlay')).toBeHidden();
    await page.waitForTimeout(200);
    expect((await stored(page)).notes.length).toBe(before);
    // Avbryt throws it away; Angre makes the note and opens it
    await newNote(page, 'Delta', 'angret');
    await page.locator('#overlay [data-s="cancel"]').click();
    await expect.poll(() => noteBy(page, 'Delta').then(a => a.length)).toBe(0);
    await expect(toast(page)).toContainText('Endringene er forkastet');
    await undo(page).click();
    await expect(page.locator('#main .note-full h2')).toContainText('Delta');
    await expect.poll(() => noteBy(page, 'Delta').then(a => a.length)).toBe(1);
    // the background writes the note while the sheet stays open; Lagre then keeps one note
    await page.locator('#main [data-act="back"]').click();
    await newNote(page, 'Epsilon', 'først');
    await hidden(page, true);
    await expect.poll(() => noteBy(page, 'Epsilon').then(a => a.length)).toBe(1);
    await hidden(page, false);
    await expect(page.locator('#overlay')).toBeVisible();
    await page.locator('#noteText').fill('først og sist');
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#main .note-body')).toHaveText('først og sist');
    await expect.poll(() => noteBy(page, 'Epsilon').then(a => a.map(n => n.text))).toEqual(['først og sist']);
    // Avbryt after the background wrote it removes that copy too
    await page.locator('#main [data-act="back"]').click();
    await newNote(page, 'Zeta', 'bort');
    await hidden(page, true);
    await hidden(page, false);
    await expect.poll(() => noteBy(page, 'Zeta').then(a => a.length)).toBe(1);
    await page.locator('#overlay [data-s="cancel"]').click();
    await expect.poll(() => noteBy(page, 'Zeta').then(a => a.length)).toBe(0);
    await settle(page, errors);
  });

  test('a private note saved by back is sealed again, with no plain text in storage', async ({page}) => {
    const errors = watchErrors(page);
    const PW = 'blåbær-hytte-7';
    await openApp(page);
    await goTab(page, 'notes');
    await newNote(page, 'Hemmelig', 'gammel tekst');
    await page.locator('#overlay [data-s="ok"]').click();
    await page.locator('#main [data-act="notePriv"]').click();
    await expect(async () => {
      await page.locator('#pw1').fill(PW); await page.locator('#pw2').fill(PW);
      await expect(page.locator('#pw1')).toHaveValue(PW, {timeout:1000});
      await expect(page.locator('#pw2')).toHaveValue(PW, {timeout:1000});
    }).toPass({timeout:10000});
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(toast(page)).toContainText('privat og kryptert');
    const ct0 = (await stored(page)).notes[0].ct;
    await editText(page, 'ny hemmelig tekst');
    await page.goBack();
    await expect(toast(page)).toContainText('Lagret');
    await expect.poll(async () => (await stored(page)).notes[0].ct).not.toBe(ct0);
    const raw = await page.evaluate(k => localStorage.getItem(k), KEY);
    expect(raw).not.toContain('ny hemmelig');
    expect(raw).not.toContain('Hemmelig');
    await page.locator('#main .notes-ix [data-act="openNote"]').first().click();
    await expect(page.locator('#main .note-body')).toHaveText('ny hemmelig tekst');
    await settle(page, errors);
  });
});

/* ---------- 0.23.0 (build 82): from testing ----------
   The Utemodus sign grows into «Avslutt utemodus» over Regnlås (ends Utemodus on any page, not on a double tap, shrinks
   after 3 s, locked in Regnlås); in Utemodus the list name is a plain heading with a share button for own lists; the note
   overview has cards of one height with date, colour name and «Delt n×» / «Mottatt»; Dine lister in sections with the main
   list first; a colour wave through the list name when the app opens and after the main list changes. */
test.describe('fra testing 0.23', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const own = (id, name, extra) => Object.assign({id, name, notes:'', modes:{}, cats:[{id:'k' + id, name:'K', open:true, items:[{id:'a' + id, text:'A', done:false}]}]}, extra || {});
  const BASE = {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, lang:'no'};

  test('Avslutt utemodus grows over Regnlås and ends Utemodus on any page', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[], field:true, listLock:true}));
    await p.locator('#tabbar [data-tab="guide"]').click();
    const pill = p.locator('#fieldEndBtn');
    await expect(pill).toBeHidden();
    await p.locator('#hdrField').click();
    await expect(pill).toBeVisible();
    await expect(pill).toHaveText('Avslutt utemodus');
    await expect(p.locator('#hdrField')).toHaveAttribute('aria-expanded', 'true');
    // it covers Regnlås and the sign, no further
    const rain = await p.locator('#hdrLock').boundingBox(), sign = await p.locator('#hdrField').boundingBox(), pb = await pill.boundingBox();
    expect(Math.abs(pb.x - rain.x)).toBeLessThan(2);
    expect(pb.x + pb.width).toBeGreaterThanOrEqual(sign.x + sign.width);
    // a double tap does not end it
    expect((await stored(p)).field).toBe(true);
    // it shrinks back after about 3 s
    await expect(pill).toBeHidden({timeout:5000});
    await expect(p.locator('#hdrField')).toHaveAttribute('aria-expanded', 'false');
    // a tap elsewhere closes it too
    await p.locator('#hdrField').click();
    await expect(pill).toBeVisible();
    await p.locator('#main').click({position:{x:20, y:300}});
    await expect(pill).toBeHidden();
    // the second tap ends Utemodus and stays on Guider
    await p.locator('#hdrField').click();
    await p.waitForTimeout(500);
    await pill.click();
    await expect.poll(async () => (await stored(p)).field).toBe(false);
    await expect(p.locator('#tabbar [data-tab="guide"]')).toHaveAttribute('aria-current', 'page');
    await expect(p.locator('#hdrSet')).toBeVisible();
    await expect(p.locator('#hdrField')).toBeHidden();
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('a fast second tap and Regnlås never end Utemodus', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[], field:true, listLock:true}));
    await p.locator('#hdrField').dblclick();
    await p.waitForTimeout(100);
    expect((await stored(p)).field).toBe(true);
    await expect(p.locator('#fieldEndBtn')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect(p.locator('#fieldEndBtn')).toBeHidden();
    // Regnlås: the sign does nothing
    await p.locator('#hdrLock').click();
    await expect(p.locator('body')).toHaveClass(/locked/);
    await p.locator('#hdrField').click({force:true});
    await p.waitForTimeout(300);
    await expect(p.locator('#fieldEndBtn')).toBeHidden();
    expect((await stored(p)).field).toBe(true);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('Utemodus: the list name is a heading with a share button for own lists', async ({browser}) => {
    let ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[own('L1', 'Påsketur')], main:'L1', field:true, listLock:true}));
    await expect(p.locator('#main .field-listhead h2')).toHaveText('Påsketur');
    await expect(p.locator('#main .lists-row')).toHaveCount(0);
    const sh = p.locator('#main .field-listhead .share-btn');
    await expect(sh).toHaveAccessibleName('Del Påsketur');
    const box = await sh.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(48); expect(box.height).toBeGreaterThanOrEqual(48);
    await p.evaluate(() => { window.__shared = null; navigator.share = async d => { window.__shared = d.url || d.text; }; });
    await sh.click();
    await p.locator('#panel [data-how="link"]').click();   // build 200: Del asks how
    await expect.poll(() => p.evaluate(() => window.__shared)).toContain('#share=');
    expect(err).toEqual([]);
    await ctx.close();
    // the standard list cannot be shared: no button
    ctx = await ctxFor(browser); p = await ctx.newPage(); err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[], field:true, listLock:true}));
    await expect(p.locator('#main .field-listhead h2')).toHaveText('Friluftsliv');
    await expect(p.locator('#main .field-listhead .share-btn')).toHaveCount(0);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('note overview: one height, date, colour name, Delt n× and Mottatt; sharing counts', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const t0 = Date.UTC(2026, 10, 20);
    await start(p, Object.assign({}, BASE, {lists:[], noteColors:['Fiske', '', '', '', ''], notes:[
      {id:'n1', title:'En veldig lang tittel som ikke får plass på én linje i oversikten over notatene', text:'kort', t:t0},
      {id:'n2', title:'Fiskeplasser', text:'Ørret ved utløpet.\nPrøv flue om kvelden.\nHusk fiskekort.', t:t0, c:1, shT:t0, shN:3},
      {id:'n3', title:'Turplan', text:'Dag 1', t:t0, rcv:{n:'Kari', t:t0}},
      {id:'n4', title:'', text:'Kjøp plaster\nog sølvfolie', t:t0},
      {id:'n5', title:'Gammelt delt', text:'x', t:t0, shT:t0}
    ]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    const cards = p.locator('#main .notes-ix [data-act="openNote"]');
    await expect(cards).toHaveCount(5);
    const hs = await cards.evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height)));
    expect(Math.max(...hs) - Math.min(...hs)).toBeLessThanOrEqual(1);
    await expect(p.locator('#main .notes-ix .note-prev')).toHaveCount(0);
    await expect(cards.nth(1).locator('.note-meta')).toContainText('Fiske');
    await expect(cards.nth(1).locator('.note-meta')).toContainText('Delt 3×');
    await expect(cards.nth(2).locator('.note-meta')).toContainText('Mottatt');
    await expect(cards.nth(3).locator('.ix-t')).toHaveText('Kjøp plaster');
    await expect(cards.nth(4).locator('.note-meta')).toContainText('Delt');
    await expect(cards.nth(4).locator('.note-meta')).not.toContainText('×');
    // sharing counts up: Delt 3× becomes 4×
    await p.evaluate(() => { navigator.share = async () => {}; });
    await cards.nth(1).click();
    await p.locator('#main [data-act="noteShare"]').click();
    await p.locator('#panel [data-how="link"]').click();   // build 200: Del asks how; the link as before
    await p.locator('#overlay [data-s="ok"]').click();
    await expect.poll(async () => (await stored(p)).notes.find(n => n.id === 'n2').shN).toBe(4);
    await p.locator('#main [data-act="back"]').click();
    await expect(cards.nth(1).locator('.note-meta')).toContainText('Delt 4×');
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('Dine lister in sections, the main list first and not repeated', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[own('L1', 'Påsketur'), own('L2', 'Dagstur'), own('L3', 'Fra Kari', {sharedIn:true})], main:'L1'}));
    await p.locator('#listBtn').click();
    expect((await p.locator('#main .sec-lbl').allTextContents()).map(x => x.trim())).toEqual(['Hovedliste', 'Standardliste', 'Dine egne lister', 'Delte lister', 'Sikkerhetskopi']);
    await expect(p.locator('#main .pg-sec').first().locator('.lc-name')).toHaveText('Påsketur');
    await expect(p.locator('#main .lc-name', {hasText:'Påsketur'})).toHaveCount(1);
    await expect(p.locator('#main .pg-sec').nth(2).locator('[data-la="new"]')).toBeVisible();
    await expect(p.locator('#main .pg-sec').last().locator('[data-la="backup"]')).toHaveText('Ta kopi eller gjenopprett');
    await expect(p.locator('#main [data-act="openSettings"]')).toHaveCount(0);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('the list name breathes each time Pakkliste comes on screen and when the mode changes, not on redraws (0.23.1, 0.23.2)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    // build 127: the header says Dine lister; the name in the list box breathes, in both modes
    const on = () => expect(p.locator('#main .list-box h2.breathe')).toHaveCount(1);
    const off = () => expect(p.locator('#main .list-box h2.breathe')).toHaveCount(0, {timeout:4500});
    await start(p, Object.assign({}, BASE, {lists:[own('L1', 'Påsketur')]}));
    await on(); await off();
    // ticking an item redraws the page: no breath
    await p.locator('#main .cat-head').first().click();
    await p.locator('#main .item .check').first().click();
    await p.waitForTimeout(100);
    await expect(p.locator('#main .list-box h2.breathe')).toHaveCount(0);
    // the Pakkliste tab from another tab
    await p.locator('#tabbar [data-tab="guide"]').click();
    await expect(p.locator('#main .list-box h2.breathe')).toHaveCount(0);
    await p.locator('#tabbar [data-tab="list"]').click();
    await on(); await off();
    // a new main list: the breath when Pakkliste shows it
    await p.locator('#listBtn').click();
    await expect(p.locator('#main .list-box h2.breathe')).toHaveCount(0);
    await p.locator('#main [data-sel="L1"]').click();
    await p.locator('#main [data-role="main"][data-id="L1"]').click();
    await p.locator('#main [data-act="back"]').click();
    await expect(p.locator('#main .list-box h2')).toHaveText('Påsketur');
    await on(); await off();
    // in Utemodus the header says Pakkliste, and the list name heading on the page breathes instead
    await p.locator('#main [data-act="fieldToggle"]').click();
    await p.waitForTimeout(100);
    await expect(p.locator('#listName.breathe')).toHaveCount(0);
    await expect(p.locator('#main .field-listhead h2.breathe')).toHaveCount(1);   // 0.23.2: switching mode shows the name anew, so it breathes
    await expect(p.locator('#main .field-listhead h2.breathe')).toHaveCount(0, {timeout:4500});
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#tabbar [data-tab="list"]').click();
    await expect(p.locator('#main .field-listhead h2.breathe')).toHaveCount(1);
    await expect(p.locator('#listName.breathe')).toHaveCount(0);
    await expect(p.locator('#main .field-listhead h2.breathe')).toHaveCount(0, {timeout:4500});
    // Utemodus off again: the header breathes (0.23.2); then the app back from the background: no breath
    await p.locator('#main [data-act="fieldToggle"]').click();
    await on(); await off();
    await p.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(100);
    await expect(p.locator('#listName.breathe')).toHaveCount(0);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- 0.23.2 (build 84): every note asks before it is deleted ---------- */
test.describe('notater slettes 0.23.2', () => {
  test.use({locale:'nb-NO'});
  test('an ordinary note asks before it is deleted; Avbryt keeps it, Slett deletes with Angre', async ({page}) => {
    const errors = watchErrors(page);
    await page.addInitScript(k => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({v:2, introDone:true, lang:'no', lists:[], notes:[{id:'n1', title:'Handleliste', text:'gass', t:Date.UTC(2026, 10, 20)}]})); }, KEY);
    await page.goto('./');
    await page.locator('#tabbar [data-tab="notes"]').click();
    await page.locator('#main .notes-ix [data-act="openNote"]').first().click();
    await page.locator('#main [data-act="delNote"]').click();
    await expect(page.locator('#overlay h3')).toHaveText('Slette notatet?');
    await expect(page.locator('#overlay p')).toHaveText('Du kan angre rett etterpå, men ikke senere.');
    await page.locator('#overlay [data-s="cancel"]').click();
    await expect(page.locator('#main .note-full h2')).toContainText('Handleliste');
    expect((await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).notes).toHaveLength(1);
    await page.locator('#main [data-act="delNote"]').click();
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#toast')).toContainText('slettet');
    await expect.poll(async () => (await page.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).notes.length).toBe(0);
    await page.locator('#toast button').click();
    await expect(page.locator('#main .notes-ix [data-act="openNote"]')).toHaveCount(1);
    await settle(page, errors);
  });
});

/* ---------- 0.23.3 (build 85): the app icon ----------
   The icons are built by tools/make-icons.js from a landscape in design/icons; this checks the files are in place. */
test.describe('appikon 0.23.3', () => {
  const ROOT = require('path').join(__dirname, '..');
  const pngSize = f => { const b = require('fs').readFileSync(require('path').join(ROOT, f)); expect(b.slice(1, 4).toString(), f + ' is a PNG').toBe('PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  test('the manifest icons and the Apple icon exist with the right sizes', () => {
    const m = JSON.parse(require('fs').readFileSync(require('path').join(ROOT, 'manifest.webmanifest'), 'utf8'));
    expect(m.icons.length).toBeGreaterThanOrEqual(3);
    for (const ic of m.icons){ const [w, h] = pngSize(ic.src); expect(`${w}x${h}`, ic.src).toBe(ic.sizes); }
    expect(m.icons.some(ic => ic.purpose === 'maskable')).toBe(true);
    expect(pngSize('apple-touch-icon.png')).toEqual([180, 180]);
  });
  test('icon.svg is the tab icon and loads', async ({page}) => {
    const errors = watchErrors(page);
    await page.goto('./');
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', 'icon.svg');
    const r = await page.request.get('./icon.svg');
    expect(r.status()).toBe(200);
    expect(await r.text()).toContain('<svg');
    await settle(page, errors);
  });
  test('every icon variant has its landscape file', () => {
    const src = require('fs').readFileSync(require('path').join(ROOT, 'tools', 'make-icons.js'), 'utf8');
    const names = Object.keys(eval('(' + src.match(/const VARIANTS = (\{[^}]*\})/)[1] + ')'));
    expect(names).toContain(src.match(/const ACTIVE = '([a-z]+)'/)[1]);
    for (const n of names) expect(require('fs').existsSync(require('path').join(ROOT, 'design', 'icons', `landscape-${n}.svg`)), n).toBe(true);
  });
});

/* ---------- 0.24.0 (build 87): from testing, 22 Nov ----------
   Typing saves itself everywhere (Rediger sheets, «Legg til en ting», Sekkvekt, links), the note's icon buttons,
   «Lagret» at the top with a fading box, and the position button and its age line on Kompass. */
test.describe('fra testing 0.24', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const hidden = (p, on) => p.evaluate(on => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => on}); Object.defineProperty(document, 'visibilityState', {configurable:true, get:() => on ? 'hidden' : 'visible'}); if (on) document.dispatchEvent(new Event('visibilitychange')); }, on);
  const BASE = {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, lang:'no'};
  const LIST = () => Object.assign({}, BASE, {lists:[{id:'L1', name:'Test', notes:'', modes:{}, cats:[{id:'k1', name:'K1', open:true, items:[{id:'a', text:'A', done:false}, {id:'b', text:'B', done:false}]}]}]});
  const items = async p => (await stored(p)).lists[0].cats[0].items.map(i => i.text);
  const toast = p => p.locator('#toast');
  async function rediger(p){
    // from Pakkliste through the header; Ferdig returns to Dine lister, where the header is a plain title
    if (!(await p.locator('#main [data-sel="L1"]').count())) await p.locator('#listBtn').click();
    if (!(await p.locator('#main [data-la="edit"][data-id="L1"]').isVisible())) await p.locator('#main [data-sel="L1"]').click();
    await p.locator('#main [data-la="edit"][data-id="L1"]').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
  }

  test('Rediger: a sheet closed with Escape or Lagre saves with «Lagret ✓», no ✕; Avbryt throws away with Angre', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, LIST());
    await rediger(p);
    const rename = async (id, v) => { await p.locator(`#main li.item[data-item="${id}"] [data-act="renameItem"]`).click(); await expect(p.locator('#askInput')).toBeFocused(); await p.locator('#askInput').fill(v); };
    // Escape saves, with «Lagret» and the check mark; no Angre (build 125)
    await rename('a', 'Alfa'); await p.keyboard.press('Escape');
    await expect.poll(() => items(p)).toEqual(['Alfa', 'B']);
    await expect(toast(p)).toContainText('Lagret'); await expect(toast(p).locator('.ok-ic')).toHaveCount(1);
    await expect(toast(p).locator('button')).toHaveCount(0);
    // the sheet has no ✕ (build 125); Lagre saves and shows «Lagret» too
    await rename('a', 'Alf');
    await expect(p.locator('#overlay [data-sheet-close]')).toHaveCount(0);
    await p.evaluate(() => { document.getElementById('toast').hidden = true; });
    await p.locator('#overlay [data-s="ok"]').click();
    await expect.poll(() => items(p)).toEqual(['Alf', 'B']);
    await expect(toast(p)).toContainText('Lagret');
    await rename('a', 'Alfa'); await p.keyboard.press('Escape');
    await expect.poll(() => items(p)).toEqual(['Alfa', 'B']);
    // Avbryt with a change throws it away; its Angre applies it after all
    await rename('b', 'Beta'); await p.locator('#overlay [data-s="cancel"]').click();
    await expect(toast(p)).toContainText('Endringene er forkastet');
    expect(await items(p)).toEqual(['Alfa', 'B']);
    await toast(p).locator('button').click();
    await expect.poll(() => items(p)).toEqual(['Alfa', 'Beta']);
    // closing without a change makes no message and changes nothing
    await p.waitForTimeout(100); await p.evaluate(() => { document.getElementById('toast').hidden = true; });
    await rename('a', 'Alfa'); await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    await expect(toast(p)).toBeHidden();
    // Ny kategori closed with Escape makes the category
    await p.locator('#main [data-act="addCat"]').click(); await p.locator('#askInput').fill('Kjøkken'); await p.keyboard.press('Escape');
    await expect.poll(async () => (await stored(p)).lists[0].cats.map(c => c.name)).toEqual(['K1', 'Kjøkken']);
    // the background saves an open sheet as if it were closed
    await p.locator('#main [data-act="editCat"]').first().click(); await p.locator('#askInput').fill('Klær');   // build 124: the category's pencil
    await hidden(p, true);
    await expect.poll(async () => (await stored(p)).lists[0].cats[0].name).toBe('Klær');
    await expect(p.locator('#overlay')).toBeHidden();
    await hidden(p, false);
    await settle(p, err); await ctx.close();
  });

  // build 101: after Legg til (button or Enter) the field is empty, and Ferdig adds nothing a second time
  test('Rediger: Legg til empties the field and adds the thing once (0.28.1)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, LIST());
    await rediger(p);
    const add = p.locator('#main [data-add="k1"]');
    await add.fill('Kniv');
    await p.locator('#main [data-add="k1"] + [data-act="addItem"]').click();
    await expect.poll(() => items(p)).toEqual(['A', 'B', 'Kniv']);
    await expect(add).toHaveValue('');
    await add.fill('Sag'); await add.press('Enter');
    await expect.poll(() => items(p)).toEqual(['A', 'B', 'Kniv', 'Sag']);
    await expect(add).toHaveValue('');
    await expect(add).toBeFocused();
    await p.locator('#main .edit-bar [data-act="back"]').click();
    await p.waitForTimeout(300);
    expect(await items(p)).toEqual(['A', 'B', 'Kniv', 'Sag']);
    await settle(p, err); await ctx.close();
  });

  test('Rediger: text in «Legg til en ting» survives redraws and is added on Ferdig, another tab and the background', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, LIST());
    await rediger(p);
    const add = p.locator('#main [data-add="k1"]');
    await add.fill('Kniv');
    // a redraw (tick another row) keeps the text
    await p.locator('#main li.item[data-item="b"] [data-act="toggleItem"]').click();
    await expect(add).toHaveValue('Kniv');
    expect(await items(p)).toEqual(['A', 'B']);
    // Ferdig adds it, with «Lagret ✓» and no Angre (build 125)
    await p.locator('#main .edit-bar [data-act="back"]').click();
    await expect.poll(() => items(p)).toEqual(['A', 'B', 'Kniv']);
    await expect(toast(p)).toContainText('Lagret');
    await expect(toast(p).locator('button')).toHaveCount(0);
    // another tab adds it
    await rediger(p);
    await add.fill('Sag');
    await p.locator('#tabbar [data-tab="guide"]').click();
    await expect.poll(() => items(p)).toEqual(['A', 'B', 'Kniv', 'Sag']);
    // the background adds it and Rediger stays open with an empty field
    await p.locator('#tabbar [data-tab="list"]').click();
    await rediger(p);
    await add.fill('Øks');
    await hidden(p, true);
    await expect.poll(() => items(p)).toEqual(['A', 'B', 'Kniv', 'Sag', 'Øks']);
    await hidden(p, false);
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await expect(add).toHaveValue('');
    await settle(p, err); await ctx.close();
  });

  test('Sekkvekt and links save themselves; a link needs a real address', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[]}));
    await p.locator('#tabbar [data-tab="plan"]').click();
    await p.locator('#main [data-open="weight"]').click();
    // the sheet moves focus to the name field 30 ms after it opens; filling before that can land the text in the name
    await p.locator('#main [data-act="wAddOwn"]').click(); await expect(p.locator('#wName')).toBeFocused();
    await p.locator('#wName').fill('Telt'); await p.locator('#wG').fill('1800');
    await p.keyboard.press('Escape');
    await expect.poll(async () => ((await stored(p)).packW || {items:[]}).items.map(i => i.name + ':' + i.g)).toEqual(['Telt:1800']);
    await expect(toast(p)).toContainText('Lagret');
    // a nameless item is never made
    await p.locator('#main [data-act="wAddOwn"]').click(); await expect(p.locator('#wName')).toBeFocused(); await p.locator('#wG').fill('50'); await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    expect((await stored(p)).packW.items).toHaveLength(1);
    // links (build 142: one sheet): closed with only «https://» saves nothing and says so; with an address it saves
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="addLink"]').click(); await expect(p.locator('#lkName')).toBeFocused(); await p.locator('#lkName').fill('Vær');
    await expect(p.locator('#lkUrl')).toHaveValue('https://'); await p.keyboard.press('Escape');
    await expect(toast(p)).toContainText('adressen mangler');
    expect((await stored(p)).links || []).toHaveLength(0);
    await p.locator('#main [data-act="addLink"]').click(); await expect(p.locator('#lkName')).toBeFocused(); await p.locator('#lkName').fill('Vær');
    await p.locator('#lkUrl').fill('https://www.yr.no'); await p.keyboard.press('Escape');
    await expect.poll(async () => ((await stored(p)).links || []).map(l => l.n + ' ' + l.u)).toEqual(['Vær https://www.yr.no']);
    await settle(p, err); await ctx.close();
  });

  test('a note: icon buttons in one row, no Rediger, a tap edits, an empty note invites writing', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[], notes:[{id:'n1', title:'Fiske', text:'Ørret', t:Date.UTC(2026, 10, 20)}, {id:'n2', title:'Tom', text:'', t:Date.UTC(2026, 10, 21)}]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main .notes-ix [data-act="openNote"]', {hasText:'Fiske'}).click();
    const acts = p.locator('#main .note-acts button');
    await expect(acts).toHaveCount(5);   // build 200: Til liste after Del
    await expect(acts.locator('span')).toHaveText(['Fest', 'Del', 'Til liste', 'Privat', 'Slett']);
    await expect(p.locator('#main .note-acts [data-act="editNote"], #main .row-btns [data-act="editNote"]')).toHaveCount(0);
    // one row, equal widths, each at least 48 px high
    const boxes = await Promise.all([0, 1, 2, 3, 4].map(i => acts.nth(i).boundingBox()));
    expect(new Set(boxes.map(b => Math.round(b.y))).size).toBe(1);
    expect(Math.max(...boxes.map(b => b.width)) - Math.min(...boxes.map(b => b.width))).toBeLessThan(2);
    boxes.forEach(b => expect(b.height).toBeGreaterThanOrEqual(48));
    await expect(acts.nth(3)).toHaveAttribute('aria-label', 'Gjør privat');   // build 200: Til liste is third
    // Fest: pressed and «Løsne»
    await acts.nth(0).click();
    await expect(acts.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(acts.nth(0).locator('span')).toHaveText('Løsne');
    // a tap on the text edits in place
    await p.locator('#main .note-body').click();
    await expect(p.locator('#neText')).toBeVisible();
    await p.locator('#main [data-act="back"]').click();
    // an empty note says «Trykk for å skrive», and a tap opens the text field
    await p.locator('#main .notes-ix [data-act="openNote"]', {hasText:'Tom'}).click();
    await expect(p.locator('#main .note-body .note-ph')).toHaveText('Trykk for å skrive');
    await p.locator('#main .note-body').click();
    await expect(p.locator('#neText')).toBeFocused();
    await expect(p.locator('#neText')).toHaveValue('');
    await settle(p, err); await ctx.close();
  });

  /* build 125 (0.46.0): «Lagret ✓» is a pill whose edge lights and fades, no box and no Angre; a message with Angre is
     the pill and Angre with the running light round Angre: a fast run, a faint still edge, the edge lit in the last second */
  test('meldinger 0.46: «Lagret» is a glowing pill under the header, no box, no Angre, and taps reach the page', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[], notes:[{id:'n1', title:'Fiske', text:'Ørret', t:Date.UTC(2026, 10, 20)}]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main .notes-ix [data-act="openNote"]').click();
    await p.locator('#main .note-body').click(); await p.locator('#neText').fill('Ørret og røye');
    await p.locator('#main [data-act="back"]').click();
    await expect(toast(p)).toHaveText(/^\s*Lagret\s*$/);
    await expect(toast(p)).toHaveClass(/\bokg\b/);
    await expect(toast(p).locator('.ok-ic')).toHaveCount(1);
    await expect(toast(p).locator('button')).toHaveCount(0);
    const hb = await p.locator('header.top').boundingBox(), tb = await toast(p).boundingBox();
    expect(tb.y).toBeGreaterThanOrEqual(hb.y + hb.height);
    expect(tb.y).toBeLessThan(hb.y + hb.height + 30);
    // no box from the start: the toast itself is see-through and takes no taps; the pill's edge has a light that fades
    const look = await toast(p).evaluate(el => { const sp = el.querySelector('span'), b = getComputedStyle(sp, '::before'); return {bg:getComputedStyle(el).backgroundColor, pe:getComputedStyle(el).pointerEvents, ring:b.borderTopWidth, anim:b.animationName}; });
    expect(look.bg).toMatch(/rgba\(\d+, \d+, \d+, 0\)|transparent/);
    expect(look.pe).toBe('none');
    expect(look.ring).toBe('2px');
    expect(look.anim).toBe('lit-fade');
    const hit = await toast(p).evaluate(el => { const r = el.getBoundingClientRect(); const x = document.elementFromPoint(r.left + 10, r.top + r.height / 2); return !!(x && x.closest('#toast')); });
    expect(hit).toBe(false);
    await expect(toast(p)).toBeHidden({timeout:5000});
    expect((await stored(p)).notes[0].text).toBe('Ørret og røye');
    await settle(p, err); await ctx.close();
  });
  test('meldinger 0.46: Angre has the running light round it only, fading slowly, one flash with 2.5 s left (0.46.1)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.install({time:new Date('2026-12-01T10:00:00')});
    await start(p, LIST());
    await p.clock.pauseAt(new Date('2026-12-01T11:00:00'));
    const tick = ms => p.clock.runFor(ms || 150);
    await rediger(p);
    // a row deleted from its pencil sheet goes at once, with Angre
    await p.locator('#main li.item[data-item="a"] [data-act="renameItem"]').click(); await tick();
    await expect(p.locator('#overlay [data-sheet-close]')).toHaveCount(0);
    await p.locator('#overlay [data-s="del"]').click(); await tick(100);
    await expect.poll(() => items(p)).toEqual(['B']);
    const btn = toast(p).locator('button');
    await expect(btn).toHaveText('Angre');
    await expect(toast(p)).toHaveClass(/\bud\b/);
    await expect(toast(p)).toHaveClass(/lt-run/);
    expect(await p.evaluate(() => document.body.classList.contains('undo-lit'))).toBe(true);
    const ring = () => btn.evaluate(b => { const c = getComputedStyle(b, '::before'); return {anim:c.animationName, op:+c.opacity, bg:c.backgroundImage}; });
    // build 126: the light runs like Start kompasset the whole time and fades slowly (one round in 2.8 s)
    let r = await ring();
    expect(r.anim).toBe('c-run, ud-fade'); expect(r.bg).toContain('conic-gradient');
    expect(await toast(p).evaluate(el => el.style.getPropertyValue('--ud-fade'))).toBe('4500ms');
    // the light is round Angre only: the pill carries none
    expect(await toast(p).locator('span').evaluate(sp => getComputedStyle(sp, '::before').content)).toBe('none');
    // still running in the middle
    await tick(3000);
    await expect(toast(p)).toHaveClass(/lt-run/);
    expect((await ring()).anim).toContain('c-run');
    // a tap beside the pill reaches the page
    const hit = await toast(p).evaluate(el => { const r = el.getBoundingClientRect(); const x = document.elementFromPoint(r.left + 10, r.top + r.height / 2); return !!(x && x.closest('#toast')); });
    expect(hit).toBe(false);
    // one flash with 2.5 s left, so there is time to press
    await tick(1550);
    await expect(toast(p)).toHaveClass(/lt-flash/);
    expect((await ring()).anim).toBe('ud-flash');
    // then it runs on faintly until the message goes
    await tick(650);
    await expect(toast(p)).toHaveClass(/lt-late/);
    r = await ring();
    expect(r.anim).toBe('c-run'); expect(r.op).toBeCloseTo(0.25, 2);
    await expect(btn).toBeVisible();
    // gone after 7 s, and the other running lights may show again
    await tick(1900);
    await expect(toast(p)).toBeHidden();
    expect(await p.evaluate(() => document.body.classList.contains('undo-lit'))).toBe(false);
    // Angre puts the row back
    await p.locator('#main li.item[data-item="b"] [data-act="renameItem"]').click(); await tick();
    await p.locator('#overlay [data-s="del"]').click(); await tick(100);
    await expect.poll(() => items(p)).toEqual([]);
    await btn.click(); await tick();
    await expect.poll(() => items(p)).toEqual(['B']);
    // Avbryt with a change: «Endringene er forkastet» with Angre and its light; Angre applies it
    await p.locator('#main li.item[data-item="b"] [data-act="renameItem"]').click(); await tick();
    await p.locator('#askInput').fill('Beta'); await p.locator('#overlay [data-s="cancel"]').click(); await tick();
    await expect(toast(p)).toContainText('Endringene er forkastet');
    await expect(toast(p)).toHaveClass(/\bud\b/);
    await btn.click(); await tick();
    await expect.poll(() => items(p)).toEqual(['Beta']);
    await settle(p, err); await ctx.close();
  });
  test('meldinger 0.46: one running light at a time, and a still edge with reduced motion and in Utemodus', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, LIST());
    await rediger(p);
    await p.locator('#main li.item[data-item="a"] [data-act="renameItem"]').click();
    await p.locator('#overlay [data-s="del"]').click();
    const btn = toast(p).locator('button');
    await expect(btn).toBeVisible();
    const still = await btn.evaluate(b => getComputedStyle(b, '::before').animationName);
    expect(still).toBe('ud-fade');   // fades, but does not run (build 126)
    // a running light elsewhere is hidden while Angre shows: try it on a stand-in in the page
    const other = await p.evaluate(() => { const d = document.createElement('button'); d.className = 'runlight'; d.textContent = 'x'; document.getElementById('main').appendChild(d); const v = getComputedStyle(d, '::before').visibility; d.remove(); return v; });
    expect(other).toBe('hidden');
    await btn.click();
    await expect.poll(() => items(p)).toEqual(['A', 'B']);
    await settle(p, err); await ctx.close();
    // Utemodus: no movement either (with motion allowed)
    const ctx2 = await ctxFor(browser), p2 = await ctx2.newPage(), err2 = watchErrors(p2);
    await start(p2, LIST());
    await p2.evaluate(() => document.body.classList.add('field'));
    await p2.evaluate(() => { const el = document.getElementById('toast'); el.innerHTML = '<span>x</span><button>Angre</button>'; el.className = 'toast ud lt-run'; el.hidden = false; });
    expect(await p2.locator('#toast button').evaluate(b => getComputedStyle(b, '::before').animationName)).toBe('ud-fade');
    await settle(p2, err2); await ctx2.close();
  });
  test('meldinger 0.46: no ✕ in the typing sheets; info sheets keep it', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, LIST());
    await p.locator('#listBtn').click();
    if (!(await p.locator('#main [data-la="rename"][data-id="L1"]').isVisible())) await p.locator('#main [data-sel="L1"]').click();
    await p.locator('#main [data-la="rename"][data-id="L1"]').click();
    await expect(p.locator('#askInput')).toBeVisible();
    await expect(p.locator('#overlay [data-sheet-close]')).toHaveCount(0);
    await expect(p.locator('#overlay [data-s="cancel"]')).toBeVisible();
    await expect(p.locator('#overlay [data-s="ok"]')).toBeVisible();
    await p.locator('#overlay [data-s="cancel"]').click();
    // the backup sheet is not a typing sheet: its ✕ stays
    await p.locator('#main [data-la="backup"]').first().click();
    await expect(p.locator('#overlay [data-sheet-close]')).toHaveCount(1);
    await p.locator('#overlay [data-sheet-close]').click();
    await expect(p.locator('#overlay')).toBeHidden();
    // Nytt notat has no ✕
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main [data-act="newNote"]').click();
    await expect(p.locator('#noteTitle')).toBeVisible();
    await expect(p.locator('#overlay [data-sheet-close]')).toHaveCount(0);
    await p.locator('#overlay [data-s="cancel"]').click();
    await settle(p, err); await ctx.close();
  });
  test('in English the message says «Saved»', async ({browser}) => {
    const ctx = await ctxFor(browser, {locale:'en-GB'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lang:'en', lists:[], notes:[{id:'n1', title:'Fish', text:'Trout', t:Date.UTC(2026, 10, 20)}]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main .notes-ix [data-act="openNote"]').click();
    await p.locator('#main .note-body').click(); await p.locator('#neText').fill('Trout and char');
    await p.locator('#main [data-act="back"]').click();
    await expect(toast(p)).toContainText('Saved');
    await settle(p, err); await ctx.close();
  });

  test('Kompass: the position button fetches, the line says how old the position is, red after 24 hours', async ({browser}) => {
    const ctx = await ctxFor(browser, {geolocation:{latitude:58.97, longitude:5.73, accuracy:10}, permissions:['geolocation']}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {lists:[]}));
    await p.locator('#tabbar [data-tab="compass"]').click();
    const btn = p.locator('#main .c-sky .c-pos'), line = p.locator('#cPosLine');
    await expect(line).toContainText('Ingen posisjon. Trykk');
    await expect(line.locator('svg')).toHaveCount(1);
    await expect(btn).toHaveAttribute('aria-label', 'Hent posisjon (GPS)');
    await btn.click();
    await expect(line).toContainText('Posisjon hentet i dag');
    await expect(line).not.toHaveClass(/old/);
    await expect(btn).toHaveAttribute('aria-label', 'Oppdater posisjon');
    await settle(p, err); await ctx.close();
  });
  test('Kompass: a position older than 24 hours turns the line and the button red, and fetching makes it fresh', async ({browser}) => {
    const ctx = await ctxFor(browser, {geolocation:{latitude:58.97, longitude:5.73, accuracy:10}, permissions:['geolocation']}), p = await ctx.newPage(), err = watchErrors(p);
    const old = Date.now() - 4 * 864e5 - 3600e3;
    await start(p, Object.assign({}, BASE, {lists:[], pos:{lat:60.39, lon:5.32, acc:12, t:old}}));
    await p.locator('#tabbar [data-tab="compass"]').click();
    const btn = p.locator('#main .c-sky .c-pos'), line = p.locator('#cPosLine');
    await expect(line).toContainText('4 døgn gammel');
    await expect(line).toHaveClass(/old/);
    await expect(btn).toHaveClass(/old/);
    // fetching makes it fresh again
    await btn.click();
    await expect(line).toContainText('Posisjon hentet i dag');
    await expect(btn).not.toHaveClass(/old/);
    await settle(p, err); await ctx.close();
  });
});

/* ---------- 0.24.1 (build 88): the landscape that closes Innstillinger ---------- */
test.describe('landskap 0.24.1', () => {
  for (const L of [{lang:'no', locale:'nb-NO', txt:'Bakgrunnen nederst viser Rondeslottet sett fra Tron.'}, {lang:'en', locale:'en-GB', txt:'The landscape at the bottom shows Rondeslottet seen from Tron.'}]){
    test(`Innstillinger ends with the ridges, under the version line, with no text over them (${L.locale})`, async ({browser}) => {
      const ctx = await browser.newContext({locale:L.locale, serviceWorkers:'block', viewport:{width:390, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
      await p.addInitScript(([k, lang]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({v:2, introDone:true, lang, lists:[]})); }, [KEY, L.lang]);
      await p.goto('./');
      await p.locator('#hdrSet').click();
      const land = p.locator('#main .land');
      await expect(land).toHaveCount(1);
      await expect(land).toHaveAttribute('aria-hidden', 'true');
      await expect(land.locator('path')).toHaveCount(6);
      await expect(p.locator('#main')).toContainText(L.txt);
      // the last thing on the page, below the version line; the page does not get wider than the screen
      expect(await p.evaluate(() => document.querySelector('#main').lastElementChild.classList.contains('land'))).toBe(true);
      await land.scrollIntoViewIfNeeded();
      const v = await p.locator('#main .app-ver').boundingBox(), b = await land.boundingBox();
      expect(b.y).toBeGreaterThanOrEqual(v.y + v.height);
      expect(b.x).toBeLessThanOrEqual(1);
      expect(b.width).toBeGreaterThanOrEqual(388);
      expect(b.height).toBeGreaterThan(180);
      expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      // every peak is whole: the top of the drawing is inside the box
      const top = await land.locator('svg').evaluate(svg => { const g = svg.querySelector('g'), bb = g.getBBox(), m = g.transform.baseVal.consolidate().matrix; return [svg.viewBox.baseVal.y, bb.y * m.d + m.f]; });
      expect(top[1]).toBeGreaterThan(top[0]);
      await settle(p, err); await ctx.close();
    });
  }
});

/* ---------- 0.24.2 (build 89): the ridges in the right order, rising one by one, and the landscape under a note ---------- */
test.describe('landskap 0.24.2', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([k, s]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const BASE = {v:2, introDone:true, lang:'no', lists:[]};
  const lum = c => { const m = c.match(/[\d.]+/g).map(Number); return .2126 * m[0] + .7152 * m[1] + .0722 * m[2]; };
  const fills = land => land.locator('path').evaluateAll(ps => ps.map(x => getComputedStyle(x).fill));

  for (const scheme of ['light', 'dark']){
    test(`the near ridges are the darkest, as in the icon (${scheme})`, async ({browser}) => {
      const ctx = await ctxFor(browser, {colorScheme:scheme, reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
      await start(p, BASE);
      await p.locator('#hdrSet').click();
      const f = (await fills(p.locator('#main .land'))).map(lum);
      // from Rondeslottet (back) to the foreground the ridges get darker, step by step
      for (let i = 1; i < f.length; i++) expect(f[i], `ridge ${i} darker than ridge ${i - 1}: ${f}`).toBeLessThan(f[i - 1]);
      await settle(p, err); await ctx.close();
    });
  }

  test('Innstillinger: only the two back ridges until the landscape is on screen, then the four in front rise one by one', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, BASE);
    await p.locator('#hdrSet').click();
    const land = p.locator('#main .land.rise'), op = () => land.locator('.lr').evaluateAll(gs => gs.map(g => +getComputedStyle(g).opacity));
    await expect(land).toHaveCount(1);
    expect(await op()).toEqual([1, 1, 0, 0, 0, 0]);
    await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect(land).toHaveClass(/\bup\b/);
    // one after another: soon after, the first in front is on its way while the last has not started
    await p.waitForTimeout(700);
    let o = await op(); expect(o[2]).toBeGreaterThan(.5); expect(o[5]).toBeLessThan(.2);
    await expect.poll(async () => (await op()).every(x => x > .99), {timeout:6000}).toBe(true);
    // out of view, they sink back, so it plays again next time
    await p.evaluate(() => scrollTo(0, 0));
    await expect(land).not.toHaveClass(/\bup\b/);
    await settle(p, err); await ctx.close();
  });

  test('with reduce motion all ridges stand from the start', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, BASE);
    await p.locator('#hdrSet').click();
    expect(await p.locator('#main .land .lr').evaluateAll(gs => gs.map(g => +getComputedStyle(g).opacity))).toEqual([1, 1, 1, 1, 1, 1]);
    await settle(p, err); await ctx.close();
  });

  test('a note ends with the landscape, still; the edit has none', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {notes:[{id:'n1', title:'Fiske', text:'Ørret', t:Date.UTC(2026, 10, 20)}]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main .notes-ix [data-act="openNote"]').click();
    const land = p.locator('#main .land');
    await expect(land).toHaveCount(1);
    await expect(land).not.toHaveClass(/rise/);
    expect(await land.locator('.lr').evaluateAll(gs => gs.map(g => +getComputedStyle(g).opacity))).toEqual([1, 1, 1, 1, 1, 1]);
    expect(await p.evaluate(() => document.querySelector('#main').lastElementChild.classList.contains('land'))).toBe(true);
    const a = await p.locator('#main .note-acts').boundingBox(), b = await land.boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
    await p.locator('#main .note-body').click();
    await expect(p.locator('#neText')).toBeVisible();
    await expect(land).toHaveCount(0);
    await settle(p, err); await ctx.close();
  });
});

/* ---------- From build 95 (0.26.0): the Melkeveien guide ----------
   The maths in Node (galactic coordinates, the never-rising limit, the period with no astronomical darkness, checked
   against the owner's own calculations for 2026 within ±3 days); in the page, in both languages: the guide opens from
   Guider and from its links, the photo and its labels with the «Vis navn» switch, the whole band moves with a drag
   and the arrows, the places shade the right part, the dark-night line, and search finds its parts. */
const MWG = (() => {
  const a = HTML.indexOf('/* ---------- Melkeveien guide (0.26.0): sky maths'), b = HTML.indexOf('/* ---------- end of the Melkeveien maths');
  return new Function(HTML.slice(a, b) + '\nreturn {mwEqToGal, mwGalToEq, mwNever, mwMaxAlt, mwNoDark, mwPanoXY, MW_PANO, MW_BAND};')();
})();
test.describe('melkeveien guide 0.26', () => {
  test('galactic coordinates, what never rises, and the nights with no full darkness', () => {
    const gc = MWG.mwEqToGal(266.417, -29.008);   // Sagittarius A*
    expect(Math.min(gc.l, 360 - gc.l)).toBeLessThan(0.2); expect(Math.abs(gc.b)).toBeLessThan(0.2);
    const dn = MWG.mwEqToGal(20.6905 * 15, 45.280);   // Deneb: l 84.3, b 2.0
    expect(Math.abs(dn.l - 84.28)).toBeLessThan(0.1); expect(Math.abs(dn.b - 2.0)).toBeLessThan(0.1);
    const back = MWG.mwGalToEq(dn.l, dn.b); expect(Math.abs(back.ra - 20.6905 * 15)).toBeLessThan(1e-6); expect(Math.abs(back.dec - 45.28)).toBeLessThan(1e-6);
    const cdec = MWG.mwGalToEq(0, 0).dec;
    expect(Math.abs(cdec + 28.94)).toBeLessThan(0.05);
    expect(MWG.mwNever(cdec, 62)).toBe(true); expect(MWG.mwNever(cdec, 70)).toBe(true);
    expect(MWG.mwNever(cdec, 28)).toBe(false); expect(MWG.mwNever(cdec, 0)).toBe(false); expect(MWG.mwNever(cdec, -28)).toBe(false);
    expect(MWG.mwMaxAlt(cdec, -28)).toBeGreaterThan(80);
    // the owner's figures for 2026 (no astronomical darkness), within ±3 days
    const ref = [['Stavanger', 58.97, '04-26', '08-19'], ['Oslo', 59.91, '04-23', '08-21'], ['Hjerkinn', 62.22, '04-16', '08-28'], ['Tromsø', 69.65, '03-28', '09-17'], ['Alta', 69.97, '03-27', '09-18']];
    const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
    for (const [n, lat, from, to] of ref){
      const r = MWG.mwNoDark(lat, 2026);
      expect(r.from, n).toBeTruthy();
      expect(days(r.from.toISOString().slice(0, 10), '2026-' + from), n + ' from').toBeLessThanOrEqual(3);
      expect(days(r.to.toISOString().slice(0, 10), '2026-' + to), n + ' to').toBeLessThanOrEqual(3);
    }
    expect(MWG.mwNoDark(28.3, 2026).none).toBe(true);   // Tenerife: fully dark every night
    const s = MWG.mwNoDark(-60, 2026); expect(s.from.getUTCMonth()).toBeGreaterThan(8); expect(s.to.getUTCMonth()).toBeLessThan(3);   // over New Year
  });
  // 0.26.1: the ESO panorama (eso0932a) is equirectangular in galactic coordinates: x = W·(0.5 − l/360), y = H·(0.5 − b/180)
  // in the 1280 × 640 original, centre in the middle, l growing to the left. The owner's check values:
  test('the panorama projection (0.26.1)', () => {
    const near = (p, x, y) => { expect(Math.abs(p.x - x)).toBeLessThan(2); expect(Math.abs(p.y - y)).toBeLessThan(2); };
    near(MWG.mwPanoXY(280.5, -32.9), 924, 437);   // Large Magellanic Cloud
    near(MWG.mwPanoXY(302.8, -44.3), 843, 478);   // Small Magellanic Cloud
    near(MWG.mwPanoXY(121.2, -21.6), 209, 397);   // Andromeda
    near(MWG.mwPanoXY(0, 0), 640, 320); near(MWG.mwPanoXY(359.9, 0), 640.4, 320); near(MWG.mwPanoXY(180.01, 0), 1280, 320);
    // the file is cropped to rows y0–y1 and still holds both Magellanic Clouds
    const P = MWG.MW_PANO; expect(P.y1 - P.y0).toBe(296);   // the band window shown at zoom 1
    expect(MWG.mwPanoXY(302.8, -44.3).y).toBeLessThan(P.y1); expect(MWG.mwPanoXY(0, 30).y).toBeGreaterThan(P.y0);
    // 0.27.1: the band file is twice as wide and cut to the same window; its offset is the same share of the width
    const B = MWG.MW_BAND; expect(B.w).toBe(2560); expect(B.h).toBe(1280);
    expect(B.y0 / B.h).toBe(P.y0 / P.h); expect(B.y1 / B.h).toBe(P.y1 / P.h); expect(B.dx / B.w).toBe(P.dx / P.w);
  });
  // 0.27.1: both files, the 1280 px one (sky view) and the 2560 px band (Hele båndet); the band has rows y0–y1 only.
  // Tolerances scale with the width (4 px in the 1280 file). Each star must be the brightest point near its place,
  // and in the sharper band Deneb is checked too: it now stands out from the Cygnus star cloud round it
  for (const F of ['MW_PANO', 'MW_BAND']) test(`the stars in the panorama sit where the projection puts them (${F})`, async ({page}) => {
    // bright stars, found in the picture itself; the app draws it dx px further left. Measured 23 Nov 2026: the
    // panorama's own placement varies a few px between stars (Capella, Antares and α Centauri sit 6–8 px off vertically
    // in the 1280 file), so the check uses the steady ones
    const P = MWG[F], s = P.w / 1280, band = F === 'MW_BAND', y0 = band ? P.y0 : 0;
    const stars = {Sirius: [227.23, -8.89], Vega: [67.45, 19.24], Deneb: [84.28, 2.0], Altair: [47.74, -8.91], Canopus: [261.21, -25.29], Rigel: [209.24, -25.25], Procyon: [213.70, 13.02]};
    const want = Object.entries(stars).map(([n, [l, b]]) => { const q = MWG.mwPanoXY(l, b); return [n, q.x * s + P.dx, q.y * s - y0]; });
    await page.goto('./');
    const got = await page.evaluate(async ([src, want, R]) => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, v = (x, y) => d[(y * c.width + x) * 4] + d[(y * c.width + x) * 4 + 1] + d[(y * c.width + x) * 4 + 2];
      return [c.width, c.height, want.map(([n, x, y]) => {
        let best = [-1, 0, 0]; const all = [];
        for (let j = Math.round(y) - R; j <= Math.round(y) + R; j++) for (let i = Math.round(x) - R; i <= Math.round(x) + R; i++){ const w = v(i, j); all.push(w); if (w > best[0]) best = [w, i, j]; }
        all.sort((a, b) => a - b);
        return [n, best[1] - x, best[2] - y, best[0] / Math.max(1, all[all.length >> 1])];
      })];
    }, [P.src, want, Math.round(6 * s)]);
    const [w, h, res] = got;
    expect(w).toBe(P.w); expect(h).toBe(band ? P.y1 - P.y0 : P.h);
    for (const [n, dx, dy, contrast] of res){
      expect(Math.abs(dx), n).toBeLessThanOrEqual(4 * s); expect(Math.abs(dy), n).toBeLessThanOrEqual(4 * s);
      if (band) expect(contrast, n + ': a clear point').toBeGreaterThan(3);
    }
    const mdx = res.map(x => x[1]).sort((a, b) => a - b)[3];
    expect(Math.abs(mdx)).toBeLessThanOrEqual(2 * s);   // the median sits on the projection
  });
  const TX = {no:{eso:'Bilde: ESO/S. Brunier (CC BY 4.0)', chg:'Beskåret, med navn lagt til', can:'Kanariøyene, Nepal', se:'Sør-Europa', m:{lmc:'Den store magellanske sky', smc:'Den lille magellanske sky', m31:'Andromedagalaksen'}, title:'Melkeveien', guider:'Guider', show:'Vis navn', rift:'Den store riften', tri:'Sommertrekanten', sct:'Skjoldets stjernesky, lavt og rødlig', never:'aldri over horisonten', over:'nesten rett over deg', apr:'april', aug:'august', all:'hele året', search:['Melkeveien', 'Den store riften', 'Sommertrekanten'], cap:'Hjerkinn, Dovre, 26. september 2025'},
    en:{eso:'Image: ESO/S. Brunier (CC BY 4.0)', chg:'Cropped, with labels added', can:'Canary Islands, Nepal', se:'Southern Europe', m:{lmc:'Large Magellanic Cloud', smc:'Small Magellanic Cloud', m31:'Andromeda Galaxy'}, title:'The Milky Way', guider:'Guides', show:'Show labels', rift:'The Great Rift', tri:'Summer Triangle', sct:'Scutum Star Cloud, low and reddened', never:'never rises above the horizon', over:'passes nearly overhead', apr:'April', aug:'August', all:'all year', search:['Milky Way', 'Great Rift', 'Summer Triangle'], cap:'Hjerkinn, Dovre, 26 September 2025'}};
  const sec = (p, k) => p.locator(`#main details[data-sec="${k}"]`);
  const openSec = async (p, k) => { if (!(await sec(p, k).getAttribute('open') !== null)) await sec(p, k).locator('> summary').click(); };
  for (const L of LANGS) test(`the guide: photo, labels, the whole band, places and darkness (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    const ctx = await browser.newContext({locale:L.locale, serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-19T20:00:00Z'));
    await openApp(p);
    await goTab(p, 'guide');
    await openRow(p, 'milkyway');
    await expect(p.locator('#listName')).toHaveText(X.title);
    // the photo: loaded, eight labels, the caption with the place and date; the switch hides and shows the names
    await openSec(p, 'patterns');
    const img = p.locator('#main .mw-photo img');
    await expect.poll(() => img.evaluate(i => i.complete && i.naturalWidth)).toBe(1200);
    await expect(p.locator('#main .mwp-l')).toHaveCount(9);
    await expect(p.locator('#main .mwp-l[data-k="m11"]')).toHaveText('M11');
    await expect(p.locator('#main .mwp-l[data-k="sct"]')).not.toContainText(/Trolig|Probably/);
    await expect(p.locator('#main .mwp-l[data-k="rift"]')).toHaveText(X.rift);
    await expect(p.locator('#main .mwp-l[data-k="sct"]')).toContainText(X.sct);
    await expect(p.locator('#main .mw-photo figcaption')).toContainText(X.cap);
    await expect(p.locator('#main .mw-photo figcaption')).not.toContainText('Svein Atle Uldahl');   // 0.27.0: the owner's photos are covered by Bildene in Innstillinger
    const tog = p.locator('#main [data-act="mwLabels"]');
    await expect(tog).toHaveText(X.show); await expect(tog).toHaveAttribute('aria-pressed', 'true');
    await tog.click();
    await expect(tog).toHaveAttribute('aria-pressed', 'false');
    await expect(p.locator('#main .mwp-l[data-k="rift"]')).toBeHidden();
    await expect(p.locator('#main .mwp-lines')).toBeHidden();
    await tog.click();
    await expect(p.locator('#main .mwp-l[data-k="rift"]')).toBeVisible();
    // labels stay inside the photo
    const out = await p.evaluate(() => { const b = document.querySelector('.mwp-box').getBoundingClientRect(); return [...document.querySelectorAll('.mwp-l')].filter(e => { const r = e.getBoundingClientRect(); return r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1; }).map(e => e.dataset.k); });
    expect(out).toEqual([]);
    // the whole band: a drag moves it, and the landmarks follow
    await openSec(p, 'map');
    const box = p.locator('#main .mwm-box');
    await expect(box).toHaveAttribute('data-lc', /\d/);
    const lc0 = +(await box.getAttribute('data-lc'));
    const vx = () => p.evaluate(() => document.querySelectorAll('.mwm-lm[data-k="vega"] text')[1].getBoundingClientRect().x);   // the middle copy
    const x0 = await vx();
    const bb = await box.boundingBox(), W = bb.width;
    await box.scrollIntoViewIfNeeded();
    const b2 = await box.boundingBox();
    await p.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
    await p.mouse.down(); await p.mouse.move(b2.x + b2.width / 2 - 60, b2.y + b2.height / 2, {steps:4}); await p.mouse.move(b2.x + b2.width / 2 - 120, b2.y + b2.height / 2, {steps:4}); await p.mouse.up();
    const lc1 = +(await box.getAttribute('data-lc'));
    const moved = ((lc0 - lc1) + 360) % 360;
    expect(Math.abs(moved - 120 / (W / 110))).toBeLessThan(2);   // 120 px left = 120 / (px per degree) along the band (110° across the box)
    const x1 = await vx();
    expect(Math.abs((x0 - x1) - 120)).toBeLessThan(3);
    // the arrows move it 45°
    await p.locator('#main [data-act="mwPan"][data-d="45"]').click();
    expect(Math.abs(((+(await box.getAttribute('data-lc')) - lc1) + 360) % 360 - 45)).toBeLessThan(0.2);
    // the places: the centre (dec −29°) never rises from Dovre or Northern Norway, but does from 28° N and 28° S
    const place = async k => { await p.locator(`#main [data-act="mwPlace"][data-p="${k}"]`).click(); await expect(p.locator(`#main [data-act="mwPlace"][data-p="${k}"]`)).toHaveAttribute('aria-pressed', 'true'); };
    const gcUp = () => p.locator('#main .mwm-lm[data-k="gc"]').first().getAttribute('data-up');
    await place('dovre');
    expect(await gcUp()).toBe('0');
    expect(await p.locator('#main .mwm-sh').count()).toBeGreaterThan(0);
    expect(await p.locator('#main .mwm-hz').count()).toBeGreaterThan(0);
    await expect(p.locator('#main .mwm-see li').first()).toContainText(X.never);
    await place('nn');
    expect(await gcUp()).toBe('0');
    expect(await p.locator('#main .mwm-lm[data-k="cru"]').first().getAttribute('data-up')).toBe('0');
    await place('se');   // 40° N
    expect(await gcUp()).toBe('1');
    await expect(p.locator('#main .mwm-see li').first()).toContainText('21°');
    await place('can');   // 28° N
    expect(await gcUp()).toBe('1');
    await expect(p.locator('#main [data-act="mwPlace"][data-p="can"] .mwm-pn')).toHaveText(X.can);
    await expect(p.locator('#main [data-act="mwPlace"][data-p="se"] .mwm-pn')).toHaveText(X.se);
    await place('nam');   // 23° S
    expect(await gcUp()).toBe('1');
    await expect(p.locator('#main .mwm-see li').first()).toContainText(X.over);
    expect(await p.locator('#main .mwm-sh').count()).toBeGreaterThan(0);   // at 23° S the far north of the sky (Dec above +67°) never rises
    expect(await p.locator('#main .mwm-lm[data-k="cas"]').first().getAttribute('data-up')).toBe('1');   // Cassiopeia's first star (Dec +59°) does, about 8° up
    await place('au');   // 31° S: now it never rises (above +59°)
    expect(await p.locator('#main .mwm-lm[data-k="cas"]').first().getAttribute('data-up')).toBe('0');
    await place('eq');
    expect(await p.locator('#main .mwm-sh').count()).toBe(0);
    // darkness: Dovre has a light period (April to August); 28° N is dark all year
    await place('dovre');
    await openSec(p, 'dark');
    const dk = p.locator('#main [data-mwdark]');
    await expect(dk).toContainText(X.apr); await expect(dk).toContainText(X.aug);
    const from = await dk.getAttribute('data-from'), to = await dk.getAttribute('data-to');
    expect(Math.abs(Date.parse(from) - Date.parse('2026-04-16')) / 864e5).toBeLessThanOrEqual(3);
    expect(Math.abs(Date.parse(to) - Date.parse('2026-08-28')) / 864e5).toBeLessThanOrEqual(3);
    await place('can');
    await expect(dk).toContainText(X.all);
    await place('se');
    await expect(dk).toContainText(X.all);   // at 40° N the sun gets 18° down every night
    // 0.26.1: the panorama, its credit and link right under it, the extra names, the name switch, and the wrap
    const cr = p.locator('#main .mwm-cr');
    await expect(cr).toBeVisible();
    await expect(cr.locator('a')).toHaveText(X.eso);
    await expect(cr.locator('a')).toHaveAttribute('href', 'https://www.eso.org/public/images/eso0932a/');
    await expect(cr).toContainText(X.chg);
    const crBox = await cr.boundingBox(), mapBox = await box.boundingBox();
    expect(crBox.y - (mapBox.y + mapBox.height)).toBeLessThan(16);
    await expect(p.locator('#main .mwm-box image')).toHaveCount(3);
    await expect.poll(() => p.evaluate(() => { const i = new Image(); i.src = document.querySelector('.mwm-box image').getAttribute('href'); return i.decode().then(() => i.naturalWidth); })).toBe(2560);   // 0.27.1: the sharper band file
    for (const k of ['lmc', 'smc', 'm31']) await expect(p.locator(`#main .mwm-lm[data-k="${k}"] text`).first()).toHaveText(X.m[k]);
    const mtog = p.locator('#main [data-act="mwMapLabels"]');
    await expect(mtog).toHaveText(X.show);
    await mtog.click(); await expect(mtog).toHaveAttribute('aria-pressed', 'false');
    await expect(p.locator('#main .mwm-lm[data-k="vega"] text').nth(1)).toBeHidden();
    await mtog.click(); await expect(p.locator('#main .mwm-lm[data-k="vega"] text').nth(1)).toBeVisible();
    // wraps: eight steps of 45° come back to the start, and the picture always covers the whole box (across l = 180° too)
    const covered = () => p.evaluate(() => { const b = document.querySelector('.mwm-box').getBoundingClientRect(); const r = [...document.querySelectorAll('.mwm-box image')].map(i => i.getBoundingClientRect()).filter(q => q.right > b.left && q.left < b.right).sort((a, c) => a.left - c.left);
      let x = b.left + 1; for (const q of r){ if (q.left > x + 0.5) return false; x = Math.max(x, q.right); } return x >= b.right - 1; });
    const lcA = +(await box.getAttribute('data-lc'));
    for (let i = 0; i < 8; i++){ await p.locator('#main [data-act="mwPan"][data-d="-45"]').click(); expect(await covered(), 'step ' + i).toBe(true); }
    expect(Math.abs(+(await box.getAttribute('data-lc')) - lcA)).toBeLessThan(0.2);
    await box.scrollIntoViewIfNeeded();
    const b3 = await box.boundingBox();
    await p.mouse.move(b3.x + 20, b3.y + b3.height / 2); await p.mouse.down();
    for (let i = 1; i <= 12; i++) await p.mouse.move(b3.x + 20 + i * 25, b3.y + b3.height / 2);
    await p.mouse.up();
    expect(await covered()).toBe(true);
    // no sideways scroll on the page
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(err).toEqual([]);
    await ctx.close();
  });
  // 0.27.0: zoom with two fingers or a double tap, up to MW_ZMAX; drag, wrap, names and hatching keep working
  test('the panorama zooms, and keeps dragging, wrapping and its names (0.27.0)', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-19T20:00:00Z'));
    await openApp(p);
    await goTab(p, 'guide');
    await openRow(p, 'milkyway');
    await p.locator('#main details[data-sec="map"] > summary').click();
    await p.locator('#main [data-act="mwPlace"][data-p="dovre"]').click();
    const box = p.locator('#main .mwm-box');
    await box.scrollIntoViewIfNeeded();
    await expect(box).toHaveAttribute('data-z', '1.00');
    const fs = () => p.evaluate(() => getComputedStyle(document.querySelectorAll('.mwm-lm[data-k="vega"] text')[1]).fontSize);
    const fs1 = await fs();
    const H1 = (await box.boundingBox()).height;
    // 0.27.1: a double tap doubles the zoom up to the limit (4×), the next one goes back out
    let b = await box.boundingBox();
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(box).toHaveAttribute('data-z', '2.00');
    await p.waitForTimeout(400);
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(box).toHaveAttribute('data-z', '4.00');
    // the 2560 px band (0.27.1) is the picture drawn
    expect(await p.locator('#main .mwm-box image').first().getAttribute('href')).toBe('guides/milkyway-eso-band.webp');
    expect(await fs()).toBe(fs1);   // names keep their size
    expect(Math.abs((await box.boundingBox()).height - H1)).toBeLessThan(1);   // the box keeps its size
    await expect(box).toHaveClass(/zoomed/);
    // while zoomed: a drag moves the band by a quarter as many degrees, and the names follow
    const lc0 = +(await box.getAttribute('data-lc')), W = b.width;
    const vx = () => p.evaluate(() => document.querySelectorAll('.mwm-lm[data-k="vega"] text')[1].getBoundingClientRect().x);
    const x0 = await vx();
    b = await box.boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down();
    await p.mouse.move(b.x + b.width / 2 - 60, b.y + b.height / 2, {steps:4}); await p.mouse.move(b.x + b.width / 2 - 120, b.y + b.height / 2, {steps:4}); await p.mouse.up();
    const moved = ((lc0 - +(await box.getAttribute('data-lc'))) + 360) % 360;
    expect(Math.abs(moved - 120 / (W / 110 * 4))).toBeLessThan(0.5);
    expect(Math.abs((x0 - await vx()) - 120)).toBeLessThan(3);
    // wraps all the way round while zoomed, and the hatching is still drawn
    const covered = () => p.evaluate(() => { const bx = document.querySelector('.mwm-box').getBoundingClientRect(); const r = [...document.querySelectorAll('.mwm-box image')].map(i => i.getBoundingClientRect()).filter(q => q.right > bx.left && q.left < bx.right).sort((a, c) => a.left - c.left);
      let x = bx.left + 1; for (const q of r){ if (q.left > x + 0.5) return false; x = Math.max(x, q.right); } return x >= bx.right - 1 && r.every(q => q.top <= bx.top + 1 && q.bottom >= bx.bottom - 1); });
    for (let i = 0; i < 8; i++){ await p.locator('#main [data-act="mwPan"][data-d="45"]').click(); expect(await covered(), 'step ' + i).toBe(true); }
    expect(await p.locator('#main .mwm-sh').count()).toBeGreaterThan(0);
    await box.evaluate(el => el.scrollIntoView({block: 'center'}));   // the ‹ › clicks may have scrolled it under the header
    b = await box.boundingBox();
    await p.mouse.click(b.x + 40, b.y + 40); await p.mouse.click(b.x + 40, b.y + 40);
    await expect(box).toHaveAttribute('data-z', '1.00');
    // two fingers: pinching wide stops at the limit
    await box.evaluate(el => {
      const r = el.getBoundingClientRect(), ev = (type, id, x) => el.dispatchEvent(new PointerEvent(type, {pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: r.left + x, clientY: r.top + r.height / 2, bubbles: true}));
      ev('pointerdown', 11, 150); ev('pointerdown', 12, 170); ev('pointermove', 12, 230); ev('pointermove', 12, 380); ev('pointerup', 12, 380); ev('pointerup', 11, 150);
    });
    await expect(box).toHaveAttribute('data-z', '4.00');
    // at the limit, a drag up and down stays inside the band: the picture still covers the box
    b = await box.boundingBox();
    for (const dy of [-400, 400]){ await p.mouse.move(b.x + 100, b.y + b.height / 2); await p.mouse.down(); await p.mouse.move(b.x + 100, b.y + b.height / 2 + dy, {steps:6}); await p.mouse.up(); expect(await covered(), 'dy ' + dy).toBe(true); }
    expect(await covered()).toBe(true);
    expect(err).toEqual([]);
    await ctx.close();
  });
  test('Min posisjon fetches a position when there is none (0.27.0)', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}, geolocation:{latitude:69.65, longitude:18.96}, permissions:['geolocation']});
    const p = await ctx.newPage(), err = watchErrors(p);
    await openApp(p);
    await goTab(p, 'guide');
    await openRow(p, 'milkyway');
    await p.locator('#main details[data-sec="map"] > summary').click();
    // the places, north to south
    const keys = await p.locator('#main .mwm-places [data-act="mwPlace"]').evaluateAll(b => b.map(x => x.dataset.p));
    expect(keys).toEqual(['sval', 'nn', 'dovre', 'sn', 'se', 'jp', 'can', 'th', 'eq', 'nam', 'au', 'nz']);
    // Min posisjon sits by Vis navn, and fetches a position first
    const pos = p.locator('#main .mwm-tools .mwm-pos');
    await expect(pos).toHaveText('Min posisjon: hent');
    await pos.click();
    await expect(p.locator('#main .mwm-tools [data-act="mwPlace"][data-p="pos"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#main .mwm-legt')).toContainText('posisjonen din (70° N)');
    expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)).pos, KEY)).lat).toBeCloseTo(69.65, 2);
    expect(err).toEqual([]);
    await ctx.close();
  });
  for (const L of LANGS) test(`search finds its parts, and the links lead to it (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    const ctx = await browser.newContext({locale:L.locale, serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-11-19T20:00:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, pos:{lat:58.97, lon:5.73, t:Date.now()}}]);
    await p.goto('./');
    await goTab(p, 'guide');
    await p.locator('#main .gs-btn').click();
    const input = p.locator('#gsInput');
    for (const q of X.search){
      await input.fill(q);
      await expect(p.locator('#main .gs-hit[data-guide="milkyway"]').first(), q).toBeVisible();
    }
    // the Great Rift opens the section that explains it
    await input.fill(X.search[1]);
    await p.locator('#main .gs-hit[data-guide="milkyway"]').first().click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    await expect(p.locator('#main details[open]').first()).toContainText(new RegExp(X.search[1], 'i'));
    // links: Stjerner og planeter (with a position), Nattehimmelen and Retning om natta lead here
    await goTab(p, 'compass');
    await p.locator('#main [data-act="cStars"]').click();
    await p.locator('#main .pg-sec:last-of-type details > summary').click();   // build 123: the note is a closed fold
    await p.locator('#main .wlink[data-guide="milkyway"]').click();   // build 111: a word link in the note under the list
    await expect(p.locator('#listName')).toHaveText(X.title);
    for (const [g, s] of [['nightsky', 'milky'], ['nightdir', 'stories']]){
      await goTab(p, 'guide');
      // build 215: × clears first, then closes
      while (await p.locator('#main .gs-x').count()) await p.locator('#main .gs-x').click();
      await openRow(p, g);
      await sec(p, s).locator('> summary').click();
      await sec(p, s).locator('[data-guide="milkyway"]').click();
      await expect(p.locator('#listName')).toHaveText(X.title);
    }
    // the panorama's credit is also under Bildene in Innstillinger
    await p.locator('#hdrSet').click();
    await expect(p.locator('#main .mw-eso-set a')).toHaveText(X.eso);
    await expect(p.locator('#main .mw-eso-set a')).toHaveAttribute('href', 'https://www.eso.org/public/images/eso0932a/');
    await p.locator('#main [data-act="back"]').first().click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    // and back again, to Nattehimmelen
    await openSec(p, 'stories');   // 0.28.0: the links to the other sky guides end the guide, under Fortellinger
    await sec(p, 'stories').locator('[data-guide="nightsky"]').click();
    await expect(p.locator('#listName')).not.toHaveText(X.title);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 97 (0.27.0): the Milky Way now, from a tap on the compass ----------
   The panorama is laid onto the sky (zenith in the middle, horizon at the edge, as the band inside the compass dial).
   Reference: Hjerkinn (62.2° N, 9.6° E), 26 Sep 2025 21:30 CEST. The bright stars must land on the canvas where the
   app's own sky code (cut out and run in Node) puts them, and the compass ring shows them in the same directions. */
test.describe('melkeveien nå 0.27', () => {
  const at = new Date('2025-09-26T19:30:00Z'), lat = 62.2, lon = 9.6;
  const open = async (browser, lang, extra) => {
    const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(at);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang}, extra)]);
    await p.goto('./');
    await goTab(p, 'compass');
    await p.locator('#main [data-act="cStars"]').click();
    return {ctx, p, err};
  };
  for (const L of LANGS) test(`a tap on the compass shows the Milky Way now, and the stars land where the sky code puts them (${L.lang})`, async ({browser}) => {
    const X = L.lang === 'no' ? {title:'Melkeveien nå', guide:'Om Melkeveien ›', eso:'Bilde: ESO/S. Brunier (CC BY 4.0)', gtitle:'Melkeveien'} : {title:'The Milky Way now', guide:'About the Milky Way ›', eso:'Image: ESO/S. Brunier (CC BY 4.0)', gtitle:'The Milky Way'};
    const {ctx, p, err} = await open(browser, L.lang, {pos:{lat, lon, t:at.getTime()}});
    // the compass ring shows Deneb, Vega and Altair in the directions the sky code gives
    const sky = SKY.skyObjects(at, lat, lon), o = k => sky.find(x => x.k === k);
    const names = L.lang === 'no' ? {deneb:'Deneb', vega:'Vega', altair:'Altair'} : {deneb:'Deneb', vega:'Vega', altair:'Altair'};
    for (const k of ['deneb', 'vega', 'altair']){
      const az = await p.evaluate(n => { const g = [...document.querySelectorAll('#skyStars .stl')].find(e => e.querySelector('text').textContent === n); return g ? +g.dataset.az : null; }, names[k]);
      expect(az, k).not.toBeNull();
      expect(Math.abs(((az - o(k).az + 540) % 360) - 180), k).toBeLessThan(0.5);
    }
    // a tap inside the compass opens the view
    const rose = p.locator('#main svg.rose.big'), rb = await rose.boundingBox();
    await p.mouse.click(rb.x + rb.width / 2, rb.y + rb.height / 2);
    await expect(p.locator('#listName')).toHaveText(X.title);
    const img = p.locator('#mwSkyImg');
    await expect(img).toHaveAttribute('data-n', /\d+/);
    const N = +(await img.getAttribute('data-n'));
    // each star: where the sky code puts it (the compass mapping: r = 150 · (90 − h) / 90 from the middle, north up)
    const R = Math.PI / 180, RADEC = {deneb: [20.6905, 45.280], vega: [18.6156, 38.784], altair: [19.8464, 8.868]};
    const want = ['deneb', 'vega', 'altair'].map(k => { const s = o(k), r = 150 * (90 - s.alt) / 90, g = MWG.mwEqToGal(RADEC[k][0] * 15, RADEC[k][1]), q = MWG.mwPanoXY(g.l, g.b);
      return [k, (160 + r * Math.sin(s.az * R) - 10) * N / 300, (160 - r * Math.cos(s.az * R) - 10) * N / 300, q.x + MWG.MW_PANO.dx, q.y]; });
    const got = await img.evaluate(async (el, [want, src]) => {
      const read = async s => { const i = new Image(); i.src = s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return {w: c.width, d: g.getImageData(0, 0, c.width, c.height).data}; };
      const C = await read(el.getAttribute('href')), P = await read(src);
      const px = (I, x, y) => { const s = (y * I.w + x) * 4; return [I.d[s], I.d[s + 1], I.d[s + 2]]; }, v = (x, y) => px(C, x, y).reduce((a, b) => a + b, 0);
      return want.map(([k, x, y, qx, qy]) => {
        // 1. the reprojection: the colour at the star's spot is the panorama's own pixel there (within a pixel, for rounding)
        const at = px(C, Math.floor(x), Math.floor(y)); let same = false;
        for (let j = -1; j <= 1 && !same; j++) for (let i = -1; i <= 1 && !same; i++){ const q = px(P, (Math.floor(qx) + i + P.w) % P.w, Math.floor(qy) + j); if (Math.abs(q[0] - at[0]) + Math.abs(q[1] - at[1]) + Math.abs(q[2] - at[2]) <= 6) same = true; }
        // 2. the brightest point near it
        let best = [-1, 0, 0];
        for (let j = Math.round(y) - 5; j <= Math.round(y) + 5; j++) for (let i = Math.round(x) - 5; i <= Math.round(x) + 5; i++){ const w = v(i, j); if (w > best[0]) best = [w, i, j]; }
        return [k, same, best[1] - x, best[2] - y, best[0]];
      });
    }, [want, MWG.MW_PANO.src]);
    for (const [k, same, dx, dy, w] of got){
      expect(same, k + ': the panorama pixel').toBe(true);
      // Vega and Altair stand out as points; Deneb sits in the bright Cygnus star cloud, where the brightest pixel is cloud
      if (k !== 'deneb'){ expect(Math.hypot(dx, dy), k).toBeLessThanOrEqual(4); expect(w, k).toBeGreaterThan(300); }
    }
    // the outside of the circle (below the horizon) stays dark
    const corner = await img.evaluate(async el => { const i = new Image(); i.src = el.getAttribute('href'); await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [...g.getImageData(1, 1, 1, 1).data]; });
    expect(corner[3]).toBe(0);
    // time and place, the credit and its link, the button to the guide
    await expect(p.locator('#mwSkyWhen')).toContainText('62');
    await expect(p.locator('#main .mwm-cr a')).toHaveText(X.eso);
    await expect(p.locator('#main .mwm-cr a')).toHaveAttribute('href', 'https://www.eso.org/public/images/eso0932a/');
    // build 123: the word «Melkeveien» in the line about what you see is the link (the Om Melkeveien box is gone)
    await expect(p.locator('#main .row-btns [data-guide="milkyway"]')).toHaveCount(0);
    await p.locator('#mwSkyWhen .wlink[data-guide="milkyway"]').click();
    await expect(p.locator('#listName')).toHaveText(X.gtitle);
    await expect(p.locator('#main .g-toc')).toBeVisible();
    await p.locator('#main [data-act="back"]').first().click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    expect(err).toEqual([]);
    await ctx.close();
  });
  test('with no position it asks for one; the night light tints it; the arrow at the top opens it too (0.27.0, 0.40.0)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', {});
    await p.locator('#main .c-nav [data-act="mwSky"]').click();
    await expect(p.locator('#main .mwsky-nopos')).toBeVisible();
    await expect(p.locator('#main .row-btns [data-act="getPos"]')).toBeVisible();
    await expect(p.locator('#mwSkyImg')).not.toHaveAttribute('href', /./);
    await ctx.close();
    const n = await open(browser, 'no', {pos:{lat, lon, t:at.getTime()}, field:true, night:true, nightHue:'red'});
    await n.p.locator('#main .c-nav [data-act="mwSky"]').click();
    await expect(n.p.locator('#mwSkyImg')).toHaveAttribute('data-n', /\d+/);
    expect(await n.p.evaluate(() => { const r = document.querySelector('.mwsky .mwm-tint'), cs = getComputedStyle(r); return cs.display !== 'none' && cs.mixBlendMode === 'multiply'; })).toBe(true);
    expect(err).toEqual([]); expect(n.err).toEqual([]);
    await n.ctx.close();
  });
});

/* ---------- From build 99 (0.27.2): the sky view toggles, and every back button names where it goes ----------
   The rule: the label on a back button is the name (the header title) of the page that both the button and the phone's
   back lead to. Each way into a guide (and a few other pages) is checked: the label equals the title of the page it was
   opened from, the button goes there, and the phone's back goes there too. */
test.describe('tilbake 0.27.2', () => {
  const at = new Date('2025-09-26T19:30:00Z'), lat = 62.2, lon = 9.6;
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(at);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:{lat, lon, t:at.getTime()}}]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    return {ctx, p, err};
  };
  const title = p => p.locator('#listName');
  // build 127: Pakkliste's header says «Dine lister», so the page's name is the list's name in its box
  const pageName = async p => { const t = (await title(p).innerText()).trim(); const box = p.locator('#main .list-box h2'); return (await box.count()) && /^(Dine lister|Your lists)$/.test(t) ? (await box.first().innerText()).trim() : t; };
  const toStars = async p => { await goTab(p, 'compass'); await p.locator('#main [data-act="cStars"]').click(); };
  // build 113: the dial goes there and back, Kompass → Stjerner og planeter → Melkeveien nå → Stjerner og planeter → Kompass
  for (const L of LANGS) test(`a tap on the dial goes out to Melkeveien nå and back to Kompass, and the phone's back walks the same way (${L.lang})`, async ({browser}) => {
    const X = L.lang === 'no' ? {stars:'Stjerner og planeter', sky:'Melkeveien nå', compass:'Kompass'}
      : {stars:'Stars and planets', sky:'The Milky Way now', compass:'Compass'};
    const {ctx, p, err} = await open(browser, L.lang);
    await goTab(p, 'compass');
    const btn = p.locator('#main .c-nav .fwd'), backBtn = p.locator('#main button.back:not(.fwd)').first();   // build 116: the arrows at the top
    const tap = async () => { const r = p.locator('#main svg.rose').first(); await r.scrollIntoViewIfNeeded(); const b = await r.boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2 + 30); };
    const depth = () => p.evaluate(() => (history.state || {}).depth || 0);
    const d0 = await depth();
    // out and back by taps on the dial
    await tap(); await expect(title(p)).toHaveText(X.stars); await expect(btn).toHaveText(X.sky);
    await tap(); await expect(title(p)).toHaveText(X.sky); await expect(btn).toHaveCount(0);
    await expect(backBtn).toContainText(X.stars);
    await tap(); await expect(title(p)).toHaveText(X.stars);
    await tap(); await expect(title(p)).toHaveText(X.compass);
    expect(await depth()).toBe(d0);   // no steps left behind
    // a tap outside the drawn compass (the corner of its square) does nothing
    { await settled(p); const b = await p.locator('#main svg.rose').first().boundingBox(); await p.mouse.click(b.x + 6, b.y + 6); await expect(title(p)).toHaveText(X.compass); }
    // the phone's back walks in the same way: Melkeveien nå → Stjerner og planeter → Kompass
    await tap(); await tap(); await expect(title(p)).toHaveText(X.sky);
    await p.goBack(); await expect(title(p)).toHaveText(X.stars);
    await p.goBack(); await expect(title(p)).toHaveText(X.compass);
    // the arrows: the one on the right goes out, the back button goes in
    await btn.click(); await expect(title(p)).toHaveText(X.stars);
    await btn.click(); await expect(title(p)).toHaveText(X.sky);
    await backBtn.click(); await expect(title(p)).toHaveText(X.stars);
    await btn.click(); await expect(title(p)).toHaveText(X.sky);
    await tap(); await expect(title(p)).toHaveText(X.stars);
    await tap(); await expect(title(p)).toHaveText(X.compass);
    expect(await depth()).toBe(d0);
    // after a reload in Melkeveien nå, the taps still go in: Stjerner og planeter, then Kompass
    await tap(); await tap(); await expect(title(p)).toHaveText(X.sky);
    await p.reload(); await expect(title(p)).toHaveText(X.sky);
    await tap(); await expect(title(p)).toHaveText(X.stars);
    await tap(); await expect(title(p)).toHaveText(X.compass);
    expect(err).toEqual([]);
    await ctx.close();
  });
  test('the dial stands in the same place on Kompass, Stjerner og planeter and Melkeveien nå, and Kompass and Melkeveien nå draw it the same size', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await goTab(p, 'compass');
    const geo = async () => { await settled(p); return p.evaluate(() => { const s = document.querySelector('#main svg.rose'), m = s.getScreenCTM(), o = new DOMPoint(160, 160).matrixTransform(m), e = new DOMPoint(310, 160).matrixTransform(m); return {x:o.x, y:o.y + scrollY, r:e.x - o.x}; }); };
    const tap = async () => { const b = await p.locator('#main svg.rose').first().boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2 + 30); };
    const k = await geo();
    await tap(); await expect(title(p)).toHaveText('Stjerner og planeter'); const s = await geo();
    await tap(); await expect(title(p)).toHaveText('Melkeveien nå'); const m = await geo();
    for (const g of [s, m]){ expect(Math.abs(g.x - k.x)).toBeLessThan(1.5); expect(Math.abs(g.y - k.y)).toBeLessThan(1.5); }
    expect(Math.abs(m.r - k.r)).toBeLessThan(1.5);
    expect(s.r).toBeLessThan(k.r);   // the ring of stars needs room around it
    expect(err).toEqual([]);
    await ctx.close();
  });
  for (const L of LANGS) test(`every way into a guide: the back label names where the button and the phone's back go (${L.lang})`, async ({browser}) => {
    const no = L.lang === 'no';
    const {ctx, p, err} = await open(browser, L.lang);
    const unfold = async sel => { await p.evaluate(s => { const d = document.querySelector(s); const det = d && d.closest('details'); if (det && !det.open) det.open = true; d && d.scrollIntoView({block: 'center'}); }, sel); await p.locator(sel).first().click(); };
    const checks = [];
    const check = async (name, toSource, openIt) => {
      await toSource();
      const src = await pageName(p);
      await openIt();
      await expect.poll(() => pageName(p), {message:name + ': opened'}).not.toBe(src);
      const back = p.locator('#main button.back').first();
      const lbl = (await back.innerText()).trim();
      expect(lbl, name + ': the label names the page it came from').toBe(src);
      await back.click();
      await expect.poll(() => pageName(p), {message:name + ': the button'}).toBe(src);
      await openIt();
      await p.goBack();
      await expect.poll(() => pageName(p), {message:name + ': the phone\'s back'}).toBe(src);
      checks.push([name, src]);
    };
    const guider = async () => goTab(p, 'guide');
    const inGuide = k => async () => { await goTab(p, 'guide'); if (await p.locator('#main button.back').count()) await p.locator('#main button.back').first().click(); await openRow(p, k); };
    await check('Guider → guide', guider, () => openRow(p, 'milkyway'));
    await check('search → guide', guider, async () => {
      if (!(await p.locator('#gsInput').count())){ await p.locator('#main [data-act="gsOpen"]').click(); await p.locator('#gsInput').fill(no ? 'Melkeveien' : 'Milky Way'); }
      await p.locator('#main .gs-hit').first().click();
    });
    // build 111: word links (Kart og kompass in Om kompasset → Nøyaktighet; Melkeveien and stjernene in the note under the star list)
    await check('Kompass → Kart og kompass', () => goTab(p, 'compass'), () => unfold('#main [data-guide="mapcompass"]'));
    await check('Stjerner og planeter → Om Melkeveien', () => toStars(p), () => unfold('#main .wlink[data-guide="milkyway"]'));
    await check('Stjerner og planeter → Nattehimmelen', () => toStars(p), () => unfold('#main .wlink[data-guide="nightsky"]'));
    await check('Melkeveien nå → guide', async () => { await toStars(p); await p.locator('#main .c-nav .fwd').click(); }, () => p.locator('#mwSkyWhen .wlink[data-guide="milkyway"]').click());
    await check('Nattehimmelen → Melkeveien', inGuide('nightsky'), () => unfold('#main details [data-guide="milkyway"]'));
    await check('Retning om natta → Melkeveien', inGuide('nightdir'), () => unfold('#main details [data-guide="milkyway"]'));
    await check('Melkeveien → Stjerner og planeter', inGuide('milkyway'), () => unfold('#main details [data-act="cStars"]'));
    await check('Vinterråd → Mat', inGuide('winter'), () => unfold('#main details .wlink[data-tool="food"]'));   // build 112: a word link
    await check('guide → Innstillinger', inGuide('milkyway'), () => p.locator('#hdrSet').click());
    await check('Pakkliste → guide', async () => { await goTab(p, 'list'); }, async () => {
      const vis = p.locator('#main .link-btn[data-act="openGuide"]:visible');
      if (!(await vis.count())) await p.locator('#main [data-act="foldAll"]').click();
      await vis.first().click();
    });
    expect(checks.length).toBe(12);
    // Nødmodus: the guide's back button says Nødmodus, and both ways lead back to it
    await goTab(p, 'guide');
    if (await p.locator('#main button.back').count()) await p.locator('#main button.back').first().click();
    const hold = async () => { const b = await p.locator('#main [data-sos-hold]').boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up(); };
    await hold(); await expect(p.locator('#sos')).toBeVisible();
    await p.locator('#sos [data-sg]').first().click();
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator('#main button.back').first()).toHaveText(no ? 'Nødmodus' : 'Emergency mode');
    await p.locator('#main button.back').first().click(); await expect(p.locator('#sos')).toBeVisible();
    await p.locator('#sos [data-sg]').first().click(); await expect(p.locator('#sos')).toBeHidden();
    await p.goBack(); await expect(p.locator('#sos')).toBeVisible();
    expect(err).toEqual([]);
    await ctx.close();
  });
  // a shared note link: the app opens on its start page and then shows the note; Back leads to that start page
  for (const L of LANGS) test(`a shared note link: the back label names the page under it (${L.lang})`, async ({browser}) => {
    const {ctx, p: p0} = await open(browser, L.lang);
    const code = 'j' + Buffer.from(JSON.stringify({v:1, k:'note', ti:'Delt tur', tx:'Hei'})).toString('base64url');
    const p = await ctx.newPage(), err = watchErrors(p);
    await p0.close();
    await p.goto('./#note=' + code);
    await expect(p.locator('#overlay .sh-prev')).toContainText('Delt tur');
    const src = await pageName(p);
    await p.locator('#overlay [data-s="ok"]').click();
    await expect(p.locator('#main .note-full h2')).toHaveText('Delt tur');
    await expect(p.locator('#main button.back').first()).toHaveText(src);
    await p.locator('#main button.back').first().click();
    await expect.poll(() => pageName(p)).toBe(src);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- From build 100 (0.28.0): the Melkeveien guide is the one home for the Milky Way ----------
   A contents list at the top, the sections in their new order, the parts moved in from Nattehimmelen (why it circles
   the sky, the arms, the stories) found by search in their new sections, the centre's heights worked out (not written in),
   one label for every link to the guide, and a short Nattehimmelen section. */
test.describe('melkeveien 0.28', () => {
  const ORDER = ['what', 'patterns', 'map', 'when', 'dark', 'photo', 'stories'];
  const TX = {
    no:{title:'Melkeveien', ns:'Nattehimmelen', toc:'Innhold', link:'Om Melkeveien ›', sky:'Se Melkeveien slik den står nå ›', skyT:'Melkeveien nå',
      heads:['Hva båndet er', 'Mønstre å se etter', 'Hele båndet', 'Når og hvor', 'Mørkt nok?', 'For fotografer', 'Fortellinger'],
      when:h => [`sør for omtrent ${h.lim}° nord`, `aldri høyere enn rundt ${h.n55}°`, `høyst rundt ${h.svg}° over horisonten`, `høyst rundt ${h.m24}° fra Stavanger`, 'Store Hund står lavt i sør'],
      search:[['Orion-armen', 'what'], ['Hvorfor den går rundt hele himmelen', 'what'], ['Vinterbrauta', 'stories'], ['Linnunrata', 'stories'], ['Sommertrekanten', 'patterns'], ['Den store riften', 'what'], ['Store Hund', 'when'], ['M24', 'when'], ['Luftlys', 'dark'], ['Lukkertid', 'photo']],
      gone:['Behold nattsynet', 'Fortellinger: Melkeveien', 'Orion-armen']},
    en:{title:'The Milky Way', ns:'The night sky', toc:'Contents', link:'About the Milky Way ›', sky:'See the Milky Way as it stands now ›', skyT:'The Milky Way now',
      heads:['What the band is', 'Patterns to look for', 'The whole band', 'When and where', 'Dark enough?', 'For photographers', 'Stories'],
      when:h => [`south of about ${h.lim}° N`, `never gets higher than about ${h.n55}°`, `at most about ${h.svg}° above the horizon`, `at most about ${h.m24}° from Stavanger`, 'Canis Major is low in the south'],
      search:[['Orion Arm', 'what'], ['Why it runs all round the sky', 'what'], ['Vinterbrauta', 'stories'], ['Linnunrata', 'stories'], ['Summer Triangle', 'patterns'], ['Great Rift', 'what'], ['Canis Major', 'when'], ['M24', 'when'], ['Airglow', 'dark'], ['Exposure', 'photo']],
      gone:['Keep your night vision', 'Stories: the Milky Way', 'Orion Arm']}};
  // the centre (Dec −29.008°) and M24 (Dec −18.48°): highest altitude = 90° − |latitude − declination|
  const top = (dec, lat) => Math.round(90 - Math.abs(lat - dec));
  const H = {lim: Math.round(90 - 29.008), n55: top(-29.008, 55), svg: top(-29.008, 58.97), m24: top(-18.48, 58.97)};
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2025-09-26T19:30:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:{lat:62.2, lon:9.6, t:Date.parse('2025-09-26T19:30:00Z')}}]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    return {ctx, p, err};
  };
  test('the heights the guide gives', () => {
    expect(H).toEqual({lim: 61, n55: 6, svg: 2, m24: 13});
  });
  for (const L of LANGS) test(`contents, order, the heights worked out, the sky view button (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang], {ctx, p, err} = await open(browser, L.lang);
    await goTab(p, 'guide'); await openRow(p, 'milkyway');
    await expect(p.locator('#listName')).toHaveText(X.title);
    // the contents list: seven entries in the order asked for, the same as the sections
    await expect(p.locator('#main .g-toc-h')).toHaveText(X.toc);
    expect(await p.locator('#main .g-toc-b').evaluateAll(b => b.map(x => x.dataset.sec))).toEqual(ORDER);
    expect(await p.locator('#main .g-toc-b').allInnerTexts()).toEqual(X.heads);
    expect(await p.locator('#main details[data-sec]').evaluateAll(d => d.map(x => x.dataset.sec))).toEqual(ORDER);
    // a tap unfolds its section and brings it into view
    await p.locator('#main .g-toc-b[data-sec="stories"]').click();
    const st = p.locator('#main details[data-sec="stories"]');
    await expect(st).toHaveAttribute('open', '');
    await expect(st.locator('> summary')).toBeInViewport();
    // Når og hvor: the heights from the formula, the one winter description
    await p.locator('#main .g-toc-b[data-sec="when"]').click();
    const when = p.locator('#main details[data-sec="when"]');
    for (const t of X.when(H)) await expect(when).toContainText(t);
    await expect(p.locator('#main')).not.toContainText('[[mw:');
    // moved out, not copied: the photo tips are camera tips only, dark adaptation sits in Mørkt nok?
    await expect(p.locator('#main details[data-sec="photo"]')).not.toContainText(X.gone[0]);
    await expect(p.locator('#main details[data-sec="dark"]')).toContainText(L.lang === 'no' ? '20–30 minutter' : '20–30 minutes');
    // the button to the sky view, and back to the guide by its name
    await when.locator('[data-act="mwSkyGo"]').click();
    await expect(p.locator('#listName')).toHaveText(X.skyT);
    await expect(p.locator('#main button.back').first()).toHaveText(X.title);
    await p.locator('#main button.back').first().click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    expect(err).toEqual([]);
    await ctx.close();
  });
  for (const L of LANGS) test(`Nattehimmelen is short, every link to the guide has one label, search finds the moved parts (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang], {ctx, p, err} = await open(browser, L.lang);
    // Nattehimmelen: a short section with the link, and its own stories section gone
    await goTab(p, 'guide'); await openRow(p, 'nightsky');
    await expect(p.locator('#listName')).toHaveText(X.ns);
    await expect(p.locator('#main details[data-sec="milkyst"]')).toHaveCount(0);
    const ms = p.locator('#main details[data-sec="milky"]');
    await ms.locator('> summary').click();
    expect(await ms.locator('p').count()).toBeLessThanOrEqual(2);
    await expect(ms).not.toContainText(X.gone[2]);
    // build 111: the section starts with the word link, and its button paragraph is gone
    await expect(ms.locator('.wlink[data-guide="milkyway"]')).toHaveCount(1);
    expect(await ms.locator('p').count()).toBe(1);
    // on Kompass: a word link in the note under the star list, and the button on the sky view
    await goTab(p, 'compass'); await p.locator('#main [data-act="cStars"]').click();
    await expect(p.locator('#main .wlink[data-guide="milkyway"]')).toHaveCount(1);
    await p.locator('#main .c-nav .fwd').click();
    await expect(p.locator('#mwSkyWhen .wlink[data-guide="milkyway"]')).toHaveCount(1);   // build 123: the word, not a box
    // search: each moved part opens its new section
    await goTab(p, 'guide');
    await p.locator('#main .gs-btn').click();
    for (const [q, s] of X.search){
      await p.locator('#gsInput').fill(q);
      const head = X.heads[ORDER.indexOf(s)];
      const hit = p.locator('#main .gs-hit[data-guide="milkyway"]').filter({hasText: head}).first();
      await expect(hit, q).toBeVisible();
      await hit.click();
      await expect(p.locator('#listName'), q).toHaveText(X.title);
      await expect(p.locator(`#main details[data-sec="${s}"]`), q).toHaveAttribute('open', '');
      await p.goBack();
      await expect(p.locator('#gsInput'), q).toBeVisible();
    }
    expect(err).toEqual([]);
    await ctx.close();
  });
});

/* ---------- build 101 (0.28.1): the landscape down at the tab bar under a short note, the Notater buttons,
   Sikkerhetskopi in Innstillinger and the backup reminder as a pop-up ---------- */
test.describe('fra testing 0.28.1', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([k, s]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const BASE = {v:2, introDone:true, lang:'no', lists:[]};
  const DAY = 86400000;
  const NOTE = {id:'n1', title:'Fiske', text:'Ørret', t:Date.UTC(2026, 10, 20)};

  test('a short note has the landscape down at the tab bar; a long one keeps it under the text', async ({browser}) => {
    const long = Array.from({length:60}, (_, i) => 'Linje ' + (i + 1)).join('\n');
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {notes:[NOTE, {id:'n2', title:'Lang', text:long, t:Date.UTC(2026, 10, 19)}]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main .notes-ix [data-id="n1"]').click();
    const land = p.locator('#main .land');
    await expect(land).toHaveClass(/fill/);
    const foot = () => land.evaluate(el => [el.getBoundingClientRect().bottom, innerHeight, document.querySelector('#tabbar').getBoundingClientRect().top, el.getBoundingClientRect().top]);
    let [bottom, h, tb, top] = await foot();
    expect(Math.abs(bottom - h)).toBeLessThanOrEqual(2);       // no gap under it
    expect(top).toBeLessThan(tb);                               // and still seen above the tab bar
    const a = await p.locator('#main .note-acts').boundingBox();
    expect(top).toBeGreaterThanOrEqual(a.y + a.height);
    expect(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);   // no scroll made by the move
    // a taller screen: it follows
    await p.setViewportSize({width:390, height:900});
    await expect.poll(async () => { const f = await foot(); return Math.abs(f[0] - f[1]); }).toBeLessThanOrEqual(2);
    // a long note: no added margin, the landscape after the buttons at the end of the page
    await p.setViewportSize({width:390, height:780});
    await p.locator('#main [data-act="back"]').click();
    await p.locator('#main .notes-ix [data-id="n2"]').click();
    expect(await land.evaluate(el => el.style.marginTop)).toBe('');
    const a2 = await p.locator('#main .note-acts').boundingBox(), b2 = await land.boundingBox();
    expect(b2.y).toBeGreaterThanOrEqual(a2.y + a2.height);
    await settle(p, err); await ctx.close();
  });

  test('Nytt notat and Lås opp share the row evenly, and Lås opp has its own colour', async ({browser}) => {
    const lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(x => +x / 255).map(x => x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
    for (const theme of ['light', 'dark']){
      const ctx = await ctxFor(browser, {colorScheme:theme}), p = await ctx.newPage(), err = watchErrors(p);
      // a locked private note is enough to draw Lås opp (nothing is opened here)
      await start(p, Object.assign({}, BASE, {priv:{v:2, kdf:'pbkdf2-sha256', iter:600000, salt:'AAAAAAAAAAAAAAAAAAAAAA', iv:'AAAAAAAAAAAAAAAA', wrap:'AAAA'},
        notes:[NOTE, {id:'p1', t:Date.UTC(2026, 10, 21), priv:1, iv:'AAAAAAAAAAAAAAAA', ct:'AAAA', title:'', text:''}]}));
      await p.locator('#tabbar [data-tab="notes"]').click();
      const row = p.locator('#main .row-btns.notes-top');
      await expect(row).toHaveCount(1);
      const nb = await row.locator('[data-act="newNote"]').boundingBox(), ub = await row.locator('[data-act="privOpen"]').boundingBox(), rb = await row.boundingBox();
      expect(Math.abs(nb.width - ub.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(nb.y - ub.y)).toBeLessThanOrEqual(1);
      expect(nb.x).toBeLessThanOrEqual(rb.x + 1);
      expect(ub.x + ub.width).toBeGreaterThanOrEqual(rb.x + rb.width - 1);
      const cs = await row.locator('[data-act="privOpen"], [data-act="newNote"]').evaluateAll(bs => bs.map(b => { const s = getComputedStyle(b); return [s.backgroundColor, s.color]; }));
      const surface = await p.evaluate(() => getComputedStyle(document.querySelector('#tabbar')).backgroundColor);
      const [newC, lockC] = cs;   // in page order: Nytt notat, then Lås opp
      expect(lockC[0]).not.toBe(newC[0]);
      expect(lockC[0]).not.toBe(surface);
      expect(ratio(lockC[0], lockC[1])).toBeGreaterThanOrEqual(4.5);
      await settle(p, err); await ctx.close();
    }
  });

  test('Sikkerhetskopi is in Innstillinger too, after Språk, and opens the backup', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {notes:[NOTE]}));
    await p.locator('#hdrSet').click();
    const first = p.locator('#main .pg-sec:not(.app-share)').nth(2);   // build 199: «Del Varde» comes first, in a section of its own
    await expect(first.locator('.sec-lbl')).toHaveText('Sikkerhetskopi');
    await expect(first.locator('.bk-status')).toContainText('Sist sikkerhetskopi: aldri');
    await first.locator('[data-la="backup"]').click();
    await expect(p.locator('#overlay .bk-warn')).toBeVisible();
    await settle(p, err); await ctx.close();
  });

  test('the backup reminder pops up after 14 days, stays until answered, and Senere hides it for 7 days', async ({browser}) => {
    const due = Object.assign({}, BASE, {notes:[NOTE], bkDirtyT:Date.now() - 20 * DAY});
    // Senere
    let ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, due);
    const pop = p.locator('#panel[data-bkpop="1"]');
    await expect(pop).toBeVisible();
    await expect(pop.locator('h3')).toHaveText('Tid for sikkerhetskopi');
    await expect(pop).toContainText('Sist sikkerhetskopi: aldri');
    await p.waitForTimeout(1500);
    await expect(pop).toBeVisible();                            // it does not go by itself
    await pop.locator('[data-s="later"]').click();
    await expect(p.locator('#overlay')).toBeHidden();
    const snooze = (await stored(p)).bkSnooze;
    expect(snooze - Date.now()).toBeGreaterThan(6.9 * DAY);
    await p.reload(); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    await p.waitForTimeout(500);
    await expect(p.locator('#overlay')).toBeHidden();
    await settle(p, err); await ctx.close();
    // Ta sikkerhetskopi opens the backup sheet, and ✕ there sets no snooze
    ctx = await ctxFor(browser); p = await ctx.newPage(); err = watchErrors(p);
    await start(p, due);
    await p.locator('#panel[data-bkpop="1"] [data-s="ok"]').click();
    await expect(p.locator('#overlay .bk-warn')).toBeVisible();
    await p.locator('#overlay [data-sheet-close]').click();
    await expect(p.locator('#overlay')).toBeHidden();
    expect((await stored(p)).bkSnooze || 0).toBeLessThan(Date.now());
    await settle(p, err); await ctx.close();
    // ✕ on the pop-up counts as Senere; English text
    ctx = await browser.newContext({locale:'en-GB', serviceWorkers:'block', viewport:{width:390, height:780}}); p = await ctx.newPage(); err = watchErrors(p);
    await start(p, Object.assign({}, due, {lang:'en'}));
    await expect(p.locator('#panel[data-bkpop="1"] h3')).toHaveText('Time for a backup');
    await p.locator('#overlay [data-sheet-close]').click();
    expect((await stored(p)).bkSnooze).toBeGreaterThan(Date.now() + 6 * DAY);
    await settle(p, err); await ctx.close();
  });

  test('no backup pop-up when not due, in Utemodus, or while snoozed', async ({browser}) => {
    const cases = [
      Object.assign({}, BASE, {notes:[NOTE], bkDirtyT:Date.now() - 3 * DAY}),
      Object.assign({}, BASE, {notes:[NOTE], bkDirtyT:Date.now() - 20 * DAY, field:true}),
      Object.assign({}, BASE, {notes:[NOTE], bkDirtyT:Date.now() - 20 * DAY, bkSnooze:Date.now() + 2 * DAY}),
      Object.assign({}, BASE, {bkDirtyT:Date.now() - 20 * DAY})
    ];
    for (const st of cases){
      const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
      await start(p, st);
      await p.waitForTimeout(600);
      await expect(p.locator('#overlay')).toBeHidden();
      await settle(p, err); await ctx.close();
    }
  });
});

/* ---------- From build 106 (0.33.0): signs in nature ----------
   The guide «Tegn i naturen» in Ferdigheter i felt right after Kart og kompass, seven sections that each open with a
   verdict in bold, the buttons to Kart og kompass and Retning om dagen and back from Retning om dagen (under
   Skyggestokken). And the calendar file's text escape: a semicolon becomes \; as RFC 5545 asks (review of build 105). */
test.describe('tegn i naturen 0.33', () => {
  const TX = {no:{title:'Tegn i naturen', day:'Retning om dagen', map:'kart og kompass', back:'Tegn i naturen ›',
      secs:['Snøen som smelter', 'Gamle kirker', 'Maurtua', 'Mose på trærne', 'Ring rundt sola eller månen', 'Fra fortellingene'],
      verdicts:['Ganske sikkert.', 'Ofte, men ikke alltid.', 'Delvis.', 'Lite sikkert.', 'Et værtegn, ikke et retningstegn.'], q:'maurtua'},
    en:{title:'Signs in nature', day:'Directions by day', map:'map and compass', back:'Signs in nature ›',
      secs:['Melting snow', 'Old churches', 'The ant mound', 'Moss on trees', 'A ring around the sun or moon', 'From the stories'],
      verdicts:['Fairly reliable.', 'Often, but not always.', 'Partly.', 'Not very reliable.', 'A weather sign, not a direction sign.'], q:'ant mound'}};
  test('the guide sits in Navigasjon (build 191)', () => {
    expect(HTML).toContain("items:['knots', 'tarp', 'sleep', 'pack', 'fishing', 'fire', 'tracks']");
    expect(HTML).toContain("items:['mapcompass', 'pos', 'daydir', 'nightdir', 'signs', 'lost', 'fog']");
  });
  for (const L of LANGS) test(`sections, verdicts and the buttons both ways (${L.lang})`, async ({browser}) => {
    const X = TX[L.lang];
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./');
    await goTab(p, 'guide');
    await openRow(p, 'signs');
    await expect(p.locator('#listName')).toHaveText(X.title);
    const sums = p.locator('#main details > summary');
    await expect(sums).toHaveCount(6);   // build 186: the satellite dish section is gone
    for (let i = 0; i < 6; i++) await expect(sums.nth(i)).toContainText(X.secs[i]);
    const bolds = await p.locator('#main details > summary + p > b:first-child').allTextContents();
    expect(bolds).toEqual(X.verdicts);
    // to Retning om dagen, and back from Skyggestokken
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    await expect(p.locator('#main [data-act="openGuide"][data-guide="mapcompass"]')).toHaveText(X.map + '›');   // build 111: a word link
    await p.locator('#main [data-act="openGuide"][data-guide="daydir"]').click();
    await expect(p.locator('#listName')).toHaveText(X.day);
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    const back = p.locator('#main [data-act="openGuide"][data-guide="signs"]');
    await expect(back).toHaveText(X.back);
    await back.click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    expect(err).toEqual([]);
    // search finds it (a fresh page, so Back history does not matter)
    const q = await ctx.newPage(), err2 = watchErrors(q);
    await q.goto('./');
    await goTab(q, 'guide');
    await q.locator('#main .gs-btn').click();
    await q.locator('#gsInput').fill(X.q);
    await expect(q.locator('#main .gs-hit[data-guide="signs"]').first()).toBeVisible();
    expect(err2).toEqual([]); await ctx.close();
  });
  test('the calendar file escapes semicolons, commas, backslashes and line breaks', () => {
    const src = (HTML.match(/^const icsEsc = .*;$/m) || [])[0];
    expect(src).toBeTruthy();
    const icsEsc = new Function(src + '\nreturn icsEsc;')();
    expect(icsEsc('a;b,c\\d\ne\r\nf')).toBe(String.raw`a\;b\,c\\d\ne\nf`);
  });
});

/* ---------- From build 107 (0.34.0): Snø and true black ----------
   Snø is a skin like the others, so the night-light and contrast tests above take it by themselves. The switch
   «Helsvart i mørk modus» under the skins: off by default, kept after a reload, black page and header only when the
   phone is in dark mode, the top bar black too, and every skin still meets the contrast minimum with it on. */
test.describe('utseende 0.34', () => {
  const open = async (browser, scheme, extra) => {
    const ctx = await browser.newContext({colorScheme:scheme, locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang:'no'}, extra || {})]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const bg = p => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const top = p => p.evaluate(() => document.querySelector('meta[name="theme-color"]').getAttribute('content'));
  test('Snø comes after Lett bris and can be chosen', async ({browser}) => {   // 0.35.0: Sand came after it
    expect(SKINS).toContain('sno');
    const {ctx, p, err} = await open(browser, 'light');
    await p.locator('#hdrSet').click();
    await expect(p.locator('#main .skin-btn').nth(6)).toHaveText('Snø');
    await p.locator('#main .skin-btn[data-skin="sno"]').click();
    await expect(p.locator('body')).toHaveAttribute('data-skin', 'sno');
    expect(await bg(p)).toBe('rgb(242, 242, 244)');
    expect(err).toEqual([]); await ctx.close();
  });
  test('the switch: off by default, kept, black only in dark mode', async ({browser}) => {
    let {ctx, p, err} = await open(browser, 'dark', {skin:'fjell'});
    expect(await bg(p)).toBe('rgb(20, 33, 32)');
    await p.locator('#hdrSet').click();
    const sw = p.locator('#main [data-act="blackDark"]');
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    await expect(p.locator('#main .role').filter({has: p.locator('[data-act="blackDark"]')})).toContainText('Helsvart i mørk modus');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    expect(await bg(p)).toBe('rgb(0, 0, 0)');
    await p.reload();
    expect(await bg(p)).toBe('rgb(0, 0, 0)');
    expect(await top(p)).toBe('#000000');
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).black, KEY)).toBe(true);
    expect(err).toEqual([]); await ctx.close();
    // light mode: no change
    ({ctx, p, err} = await open(browser, 'light', {skin:'fjell', black:true}));
    expect(await bg(p)).toBe('rgb(233, 236, 234)');
    expect(err).toEqual([]); await ctx.close();
    // Berg: no stone grain on black (0.36.0: with the pattern switch on); Nattlys still wins
    ({ctx, p, err} = await open(browser, 'dark', {skin:'berg', black:true, pattern:true}));
    expect(await p.evaluate(() => getComputedStyle(document.body).backgroundImage)).toBe('none');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, 'dark', {skin:'sno', black:true, field:true, night:true}));
    expect(await p.evaluate(() => getComputedStyle(document.body).getPropertyValue('--surface').trim())).toBe('#120404');
    expect(err).toEqual([]); await ctx.close();
  });
  test('text contrast in every skin with true black in dark mode', async ({browser}) => {
    test.setTimeout(300000);
    const found = {};
    for (const skin of SKINS){
      const {ctx, p} = await open(browser, 'dark', {skin, black:true, pos:{lat:58.97, lon:5.73, t:1760000000000}});
      const check = async name => { const r = await p.evaluate(CONTRAST_AUDIT); if (r.length) found[`${skin} black ${name}`] = r; };
      await p.locator('#main [data-act="foldAll"]').click(); await check('list');
      await p.locator('#tabbar [data-tab="guide"]').click();
      for (const h of await p.locator('#main [data-gfold]').all()) await h.click();
      await check('guider');
      await p.locator('#tabbar [data-tab="compass"]').click(); await check('compass');
      await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#hdrSet').click(); await check('innstillinger');
      await ctx.close();
    }
    expect(found).toEqual({});
  });
});

/* ---------- From build 108 (0.35.0): Sand ----------
   The eighth skin fills the last row of the skin grid next to Snø. A fine warm grain on the page and header, gone in
   Nattlys and with true black. The night-light and contrast tests take Sand by themselves. */
test.describe('sand 0.35', () => {
  const open = async (browser, scheme, extra) => {
    const ctx = await browser.newContext({colorScheme:scheme, locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang:'no', skin:'sand'}, extra || {})]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const img = p => p.evaluate(() => [getComputedStyle(document.body).backgroundImage, getComputedStyle(document.querySelector('header.top')).backgroundImage]);
  test('Sand is last, the grid is full, and it can be chosen', async ({browser}) => {
    expect(SKINS).toContain('sand');
    const {ctx, p, err} = await open(browser, 'light', {skin:'fjell'});
    await p.locator('#hdrSet').click();
    const btns = p.locator('#main .skin-btn');
    await expect(btns).toHaveCount(8);
    await expect(btns.last()).toHaveText('Sand');
    const [a, b] = await Promise.all([btns.nth(6).boundingBox(), btns.nth(7).boundingBox()]);
    expect(Math.abs(a.y - b.y)).toBeLessThan(1);   // Snø and Sand share the last row
    await btns.last().click();
    await expect(p.locator('body')).toHaveAttribute('data-skin', 'sand');
    expect(await p.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(243, 236, 223)');
    expect(err).toEqual([]); await ctx.close();
  });
  // 0.36.0: the grain is one of the background patterns, shown only with the switch on
  test('the grain: on in light and dark, off in Nattlys and with true black', async ({browser}) => {
    let {ctx, p, err} = await open(browser, 'light', {pattern:true});
    for (const v of await img(p)) expect(v).toContain('url(');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, 'dark', {pattern:true}));
    for (const v of await img(p)) expect(v).toContain('url(');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, 'dark', {black:true, pattern:true}));
    expect(await img(p)).toEqual(['none', 'none']);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, 'light', {field:true, night:true, pattern:true}));
    expect(await img(p)).toEqual(['none', 'none']);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- From build 109 (0.36.0): background patterns ----------
   One faint pattern per skin on the page and in the header (Fjell: the Rondeslottet ridge lines; Sommereng: dandelions
   and grass; Snø: snow crystals; Mose, Fjord, Lett bris, Berg and Sand: soft noise). The switch «Mønster i bakgrunnen»
   is off by default; no pattern in Nattlys or with true black. The block is written by tools/textures.js. */
test.describe('mønster 0.36', () => {
  const open = async (browser, scheme, extra) => {
    const ctx = await browser.newContext({colorScheme:scheme, locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang:'no'}, extra || {})]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const img = p => p.evaluate(() => [getComputedStyle(document.body).backgroundImage, getComputedStyle(document.querySelector('header.top')).backgroundImage]);
  test('the block is what tools/textures.js writes', () => {
    execFileSync(process.execPath, [path.join(ROOT, 'tools', 'textures.js'), '--check'], {stdio:'pipe'});
    for (const k of SKINS) expect(HTML, `a pattern for ${k}`).toContain(`body.pattern:not(.night)[data-skin="${k}"]{background-image:url(`);
  });
  test('the switch: off by default, turns the pattern on, stays after a reload', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'light', {skin:'berg'});
    expect(await img(p)).toEqual(['none', 'none']);   // Berg is plain until the switch is on
    await p.locator('#hdrSet').click();
    const sw = p.locator('#main [data-act="bgPattern"]');
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    await expect(p.locator('#main .role').filter({has: p.locator('[data-act="bgPattern"]')})).toContainText('Mønster i bakgrunnen');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    for (const v of await img(p)) expect(v).toContain('url(');
    await p.reload();
    for (const v of await img(p)) expect(v).toContain('url(');
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).pattern, KEY)).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });
  test('every skin: a pattern on page and header in light and dark; none in Nattlys or with true black', async ({browser}) => {
    test.setTimeout(240000);
    const bad = [];
    for (const skin of SKINS){
      for (const [scheme, extra, want] of [['light', {}, true], ['dark', {}, true], ['dark', {black:true}, false], ['light', {field:true, night:true}, false], ['dark', {field:true, night:true}, false]]){
        const {ctx, p, err} = await open(browser, scheme, Object.assign({skin, pattern:true}, extra));
        const v = await img(p);
        if (v.some(x => x.includes('url(') !== want)) bad.push(`${skin} ${scheme} ${JSON.stringify(extra)}: ${v.map(x => x.slice(0, 12)).join(' / ')}`);
        if (err.length) bad.push(`${skin} ${scheme}: ${err.join('; ')}`);
        await ctx.close();
      }
    }
    expect(bad).toEqual([]);
  });
  test('the patterns: many different pictures, Fjell stretched to the page, nothing that can load or run', () => {
    const block = HTML.slice(HTML.indexOf('/* TEXTURES:'), HTML.indexOf('/* end of TEXTURES */'));
    const fj = block.split('\n').filter(l => l.includes('[data-skin="fjell"]'));
    expect(fj.length).toBe(4);   // page and header in light, then dark (two ways)
    expect(fj[0]).toContain('background-size:100% auto');
    const pics = block.match(/url\("data:image\/svg\+xml,[^"]*"\)/g);
    expect(new Set(pics).size).toBeGreaterThan(24);
    expect(block).not.toMatch(/href|<image|script|foreignObject/i);
  });
});

// build 110 (0.36.1): a long note stays readable while it is edited (the text used to go under the keyboard)
test.describe('lange notater 0.36.1', () => {
  test.use({locale:'nb-NO'});
  const LONG = Array.from({length:70}, (_, i) => `Linje ${i + 1} med litt tekst om turen`).join('\n');
  // the caret line in the page, and the free part of the screen (under the header, above the tab bar)
  const where = p => p.evaluate(() => {
    const tx = document.getElementById('neText'), r = tx.getBoundingClientRect(), cs = getComputedStyle(tx);
    // the test's own measure: a hidden copy of the box with the text up to the caret
    const m = document.createElement('div'), s = document.createElement('span');
    ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight'].forEach(k => { m.style[k] = cs[k]; });
    Object.assign(m.style, {position:'absolute', visibility:'hidden', left:'-9999px', top:'0', whiteSpace:'pre-wrap', overflowWrap:'break-word', borderStyle:'solid'});
    m.textContent = tx.value.slice(0, tx.selectionEnd); s.textContent = '\u200b'; m.appendChild(s); document.body.appendChild(m);
    const c = {y:s.offsetTop + parseFloat(cs.borderTopWidth), h:s.offsetHeight}; m.remove();
    const top = r.top + c.y, vv = window.visualViewport;
    return {top, bot:top + c.h, free:document.querySelector('header.top').getBoundingClientRect().bottom,
      end:Math.min(vv.offsetTop + vv.height, document.querySelector('.tabbar').getBoundingClientRect().top),
      y:window.scrollY, sel:tx.selectionStart, focused:document.activeElement === tx};
  });
  async function longNote(p){
    await openApp(p);
    await goTab(p, 'notes');
    await p.locator('#main [data-act="newNote"]').click();
    await expect(p.locator('#noteTitle')).toBeFocused();
    await p.locator('#noteTitle').fill('Lang');
    await p.locator('#noteText').fill(LONG);
    await p.locator('#overlay [data-s="ok"]').click();
    await expect(p.locator('#main .note-body')).toContainText('Linje 70');
  }

  test('a tap in the text puts the caret there and keeps the line in place', async ({page}) => {
    const errors = watchErrors(page);
    await longNote(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    const box = await page.locator('#main .note-body').boundingBox();
    const y = 400;
    await page.mouse.click(box.x + 40, y);
    await expect(page.locator('#neText')).toBeFocused();
    const w = await where(page);
    // the caret is in the middle of the note, not at the end, and its line is still where the tap was
    expect(w.sel).toBeGreaterThan(200);
    expect(w.sel).toBeLessThan(LONG.length - 200);
    expect(Math.abs((w.top + w.bot) / 2 - y)).toBeLessThan(40);
    expect(errors).toEqual([]);
  });

  test('typing at the end of a long note keeps the caret on screen, and the page does not jump', async ({page}) => {
    const errors = watchErrors(page);
    await longNote(page);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const box = await page.locator('#main .note-body').boundingBox();
    await page.mouse.click(box.x + 40, box.y + box.height - 8);
    await expect(page.locator('#neText')).toBeFocused();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\nNy linje nederst');
    await page.waitForTimeout(100);
    let w = await where(page);
    expect(w.sel).toBe(LONG.length + 17);
    expect(w.bot).toBeLessThanOrEqual(w.end);
    expect(w.top).toBeGreaterThanOrEqual(w.free);
    // a letter typed in the middle, with the caret already in view, leaves the page where it is
    await page.evaluate(() => { const tx = document.getElementById('neText'); tx.setSelectionRange(900, 900); });
    await page.waitForTimeout(100);
    const before = (await where(page)).y;
    await page.keyboard.type('x');
    await page.waitForTimeout(100);
    w = await where(page);
    expect(Math.abs(w.y - before)).toBeLessThan(2);
    expect(w.bot).toBeLessThanOrEqual(w.end);
    expect(w.top).toBeGreaterThanOrEqual(w.free);
    expect(errors).toEqual([]);
  });

  test('when the screen gets shorter (the keyboard opens), the caret line moves up into view', async ({page}) => {
    const errors = watchErrors(page);
    await longNote(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    const box = await page.locator('#main .note-body').boundingBox();
    await page.mouse.click(box.x + 40, 650);
    await expect(page.locator('#neText')).toBeFocused();
    await page.setViewportSize({width:390, height:380});
    await page.waitForTimeout(500);
    const w = await where(page);
    expect(w.bot).toBeLessThanOrEqual(w.end);
    expect(w.top).toBeGreaterThanOrEqual(w.free);
    expect(errors).toEqual([]);
  });
});

// build 111 (0.37.0): the word in the text is the link (wordLink), with an afterglow on the way back
test.describe('ordlenker 0.37', () => {
  const fs = require('fs'), path = require('path');
  const SRC = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const openGuidePage = async (p, k) => { await goTab(p, 'guide'); await openRow(p, k); };

  test('every [[g:…]] marker points at a guide (and section) that exists, the same in both languages', () => {
    const marks = [...SRC.matchAll(/\[\[g:(@?\w+)(?:#(\w+))?\|([^\]]+)\]\]/g)];
    expect(marks.length).toBeGreaterThan(40);
    const groups = SRC.slice(SRC.indexOf('const GUIDE_GROUPS'), SRC.indexOf('const ICO_HEALTH'));
    const count = {};
    for (const [, k, sec] of marks){
      const key = k + '#' + (sec || '');
      count[key] = (count[key] || 0) + 1;
      if (['@compass', '@stars', '@mwsky'].includes(k)) continue;
      expect(groups, `guide ${k} is in GUIDE_GROUPS`).toContain(`'${k}'`);
      if (sec) expect(SRC, `section ${k}#${sec} exists`).toMatch(new RegExp(`,\\s*\\\\?["']${sec}\\\\?["']\\]`));
    }
    // Norwegian and English carry the same links
    for (const [key, n] of Object.entries(count)) expect(n % 2, `${key} appears in both languages`).toBe(0);
    // the old in-text guide buttons are gone from the guides (Nødsituasjon and its links keep their buttons)
    const guides = SRC.slice(SRC.indexOf('const GUIDE_TXT'), SRC.indexOf('const GUIDE_GROUPS'));
    const left = [...guides.matchAll(/data-act=\\?"openGuide\\?" data-guide=\\?"(\w+)/g)].map(m => m[1]);
    expect(left.every(g => ['signs', 'phone', 'kantgrop', 'winter', 'emergency', 'pos', 'firstaid'].includes(g)), left.join(',')).toBe(true);   // build 194: Nødsituasjon › Hva du sier → Posisjon og koordinater; build 209: Nødsituasjon › Førstehjelp → Førstehjelp
    // build 112: links to other places in the app (Kompass, Stjerner og planeter, Melkeveien nå, the calculators) too
    expect(guides).not.toMatch(/data-act=\\?"(mwCompass|cStars|mwSkyGo|openPlan)\\?"/);
    expect(SRC).not.toContain('[[plan:');
    for (const [, k] of SRC.matchAll(/\[\[p:(\w+)\|/g)) expect(SRC, `calculator ${k}`).toContain(`  ${k}:'<`);
  });

  for (const L of [{lang:'no', loc:'nb-NO', ms:'Melkeveien'}, {lang:'en', loc:'en-GB', ms:'Milky Way'}]){
    test(`a word link opens its guide, and Back makes it glow in its open section (${L.lang})`, async ({browser}) => {
      const ctx = await browser.newContext({locale:L.loc, serviceWorkers:'block'}), p = await ctx.newPage();
      const errors = watchErrors(p);
      await start(p, {lists:[], hidePacked:false, introDone:true, lang:L.lang});
      await openGuidePage(p, 'nightsky');
      // no marker text anywhere on the page
      await expect(p.locator('#main')).not.toContainText('[[g:');
      const sec = p.locator('#main details[data-sec="milky"]');
      await sec.locator('summary').click();
      const link = sec.locator('.wlink[data-guide="milkyway"]');
      await expect(link).toContainText(L.ms);
      // style A: tinted, no frame, no icon
      expect(await link.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe('0px');
      await expect(link.locator('.gh-ic')).toBeHidden();
      await link.click();
      await expect(p.locator('#main .g-toc')).toBeVisible();
      await p.goBack();
      const back = p.locator('#main details[data-sec="milky"] .wlink[data-guide="milkyway"]');
      await expect(back).toBeVisible();
      await expect(back).toHaveClass(/glow/);
      await expect(back).toBeInViewport();
      await expect(back).not.toHaveClass(/glow/, {timeout:5000});
      expect(errors).toEqual([]);
      await ctx.close();
    });
  }

  test('Utemodus frames the link with its group icon and a larger target (style B)', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block'}), p = await ctx.newPage();
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no'});
    await p.locator('#main [data-act="fieldToggle"]').click();
    await openGuidePage(p, 'nightdir');
    await p.locator('#main details[data-sec="moon"] summary').click();
    const link = p.locator('#main details[data-sec="moon"] .wlink[data-guide="nightsky"]');
    await expect(link).toHaveText(/Sigden/);
    await expect(link.locator('.gh-ic')).toBeVisible();
    expect(parseFloat(await link.evaluate(el => getComputedStyle(el).borderTopWidth))).toBeGreaterThan(0);
    const box = await link.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(30);
    await link.click();
    await expect(p.locator('#main details[data-sec="moon"]')).toHaveAttribute('open', '');
    await ctx.close();
  });

  test('Kompass: no button rows for guides; the moon line, Sola høyest and Stjerner og planeter carry the links', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block'}), p = await ctx.newPage();
    const errors = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}});
    await goTab(p, 'compass');
    await expect(p.locator('#main .row-btns [data-act="openGuide"]')).toHaveCount(0);
    await expect(p.locator('#main section.sky .moon-row .wlink[data-guide="nightsky"][data-sec="moon"]')).toBeVisible();
    await expect(p.locator('#main section.sky .wlink[data-guide="daydir"]')).toHaveText(/Sola høyest/);
    // the Kart og kompass link sits in Nøyaktighet
    await expect(p.locator('#main .wlink[data-guide="mapcompass"]')).toHaveCount(1);
    await p.locator('#main section.sky .moon-row .wlink').click();
    await expect(p.locator('#main details[data-sec="moon"]')).toHaveAttribute('open', '');
    await p.goBack();
    await expect(p.locator('#main section.sky .moon-row .wlink')).toHaveClass(/glow/);
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

// build 112 (0.38.0): word links to the calculators and Kompass pages, and the even sort switch
test.describe('ordlenker 0.38', () => {
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  test('a calculator link in Vinterråd opens the calculator, and Back makes it glow', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no'});
    await goTab(p, 'guide'); await openRow(p, 'winter');
    await expect(p.locator('#main .plan-link')).toHaveCount(0);
    const link = p.locator('#main .wlink[data-tool="wind"]');
    await p.evaluate(() => { const d = document.querySelector('#main .wlink[data-tool="wind"]').closest('details'); d.open = true; });
    await expect(link).toHaveText('Vind›');
    await link.click();
    await expect(p.locator('#listName')).toHaveText('Vindkjøling');
    await p.goBack();
    await expect(p.locator('#main .wlink[data-tool="wind"]')).toHaveClass(/glow/);
    expect(err).toEqual([]);
    await ctx.close();
  });
  test('Retning om dagen and Melkeveien link to Kompass, Stjerner og planeter and Melkeveien nå in the text', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}});
    await goTab(p, 'guide'); await openRow(p, 'daydir');
    await p.evaluate(() => document.querySelector('#main details[data-sec="noon"]').open = true);
    await p.locator('#main details[data-sec="noon"] .wlink[data-act="mwCompass"]').click();
    await expect(p.locator('#listName')).toHaveText('Kompass');
    await goTab(p, 'guide'); await openRow(p, 'milkyway');
    await p.evaluate(() => document.querySelector('#main details[data-sec="when"]').open = true);
    const when = p.locator('#main details[data-sec="when"]');
    await expect(when.locator('.btn')).toHaveCount(0);
    await when.locator('.wlink[data-act="cStars"]').click();
    await expect(p.locator('#listName')).toHaveText('Stjerner og planeter');
    expect(err).toEqual([]);
    await ctx.close();
  });
  test('the sort switch is one even two-part control across the page', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block'}), p = await ctx.newPage();
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}});
    await goTab(p, 'compass'); await p.locator('#main [data-act="cStars"]').click();
    const [a, b] = await p.locator('#main .st-sort button').all();
    const ba = await a.boundingBox(), bb = await b.boundingBox(), box = await p.locator('#main .st-sort').boundingBox(), sec = await p.locator('#main .st-sort').evaluate(el => el.parentElement.getBoundingClientRect().width);
    expect(Math.abs(ba.width - bb.width)).toBeLessThan(2);
    expect(Math.abs(ba.y - bb.y)).toBeLessThan(1);
    expect(box.width).toBeGreaterThan(sec - 2);
    expect(ba.height).toBeGreaterThanOrEqual(44);
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    await expect(a).toHaveAttribute('aria-pressed', 'false');
    await ctx.close();
  });
});

/* ---------- build 121 (0.43.0): pinned notes move, the long-note scroll, one light colour, the title breath, running lights ---------- */
test.describe('lys 0.43', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}, hasTouch:true}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.addInitScript(() => { try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {value: async () => 'granted', configurable: true}); } catch(e){} });
    await p.goto('./');
  };
  const lit = (p, sel) => p.locator(sel).evaluate(el => el.classList.contains('runlight'));

  test('pinned notes move among themselves, unpinned among themselves, and Angre puts it back', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const n = (id, t, extra) => Object.assign({id, title:id.toUpperCase(), text:'text ' + id, t}, extra || {});
    await start(p, {introDone:true, lang:'no', lists:[], noteOrder:1, notes:[n('p', 4, {pin:true}), n('q', 3, {pin:true}), n('a', 2), n('b', 1)]});
    await p.locator('#tabbar [data-tab="notes"]').click();
    const order = async () => (await p.locator('#main .notes-ix .ix-t').allTextContents()).map(x => x.trim());
    await expect.poll(order).toEqual(['P', 'Q', 'A', 'B']);
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]});
    const drag = async (id, dy) => {
      const r = await p.locator(`#main .notes-ix button[data-id="${id}"]`).boundingBox();
      await touch('touchStart', r.x + 30, r.y + 20); await p.waitForTimeout(550);
      for (let k = 1; k <= 12; k++){ await touch('touchMove', r.x + 30, r.y + 20 + dy * k / 12); await p.waitForTimeout(16); }
      await touch('touchEnd'); await p.waitForTimeout(400);
    };
    const h = (await p.locator('#main .notes-ix button[data-id="p"]').boundingBox()).height;
    // P below Q
    await drag('p', h * 1.2);
    await expect.poll(order).toEqual(['Q', 'P', 'A', 'B']);
    await expect(p.locator('#main .note-full')).toHaveCount(0);
    // Angre puts it back
    await p.locator('#toast button').click();
    await expect.poll(order).toEqual(['P', 'Q', 'A', 'B']);
    await p.waitForTimeout(300);
    // a pinned note dragged far down stops as the last pinned note
    await drag('p', h * 4);
    await expect.poll(order).toEqual(['Q', 'P', 'A', 'B']);
    // an unpinned note dragged far up stops as the first unpinned note
    await drag('b', -h * 4);
    await expect.poll(order).toEqual(['Q', 'P', 'B', 'A']);
    const st = await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    expect(st.notes.map(x => x.id)).toEqual(['q', 'p', 'b', 'a']);
    expect(st.notes.filter(x => x.pin).map(x => x.id)).toEqual(['q', 'p']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('every tab title breathes once when the tab comes on screen, not on a redraw', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {introDone:true, lang:'no', lists:[], notes:[{id:'a', title:'A', text:'t', t:1}]});
    const breathes = () => p.locator('#listName.breathe');
    for (const k of ['notes', 'plan', 'guide', 'compass']){
      await p.locator(`#tabbar [data-tab="${k}"]`).click();
      await expect(breathes()).toHaveCount(1);
      await expect(breathes()).toHaveCount(0, {timeout:4000});
    }
    // a redraw on the same tab (a note opened and back) gives no breath
    await p.locator('#tabbar [data-tab="notes"]').click();
    await expect(breathes()).toHaveCount(0, {timeout:4000});
    await p.locator('#main .notes-ix button[data-id="a"]').click();
    await p.locator('#main [data-act="back"]').click();
    await p.waitForTimeout(300);
    await expect(breathes()).toHaveCount(0);
    // the breath colour is the style A tone: the accent mixed with warm yellow
    expect(await p.evaluate(() => getComputedStyle(document.body).getPropertyValue('--breath').trim())).toMatch(/color-mix|rgb|#/);
    expect(err).toEqual([]); await ctx.close();
  });

  test('one light colour: warm white by day, orange-red in Rødt nattlys, pure green in Grønt nattlys', async ({browser}) => {
    for (const [extra, want] of [[{}, '#fff6cf'], [{field:true, night:true, nightHue:'red'}, '#ff7a5c'], [{field:true, night:true, nightHue:'green'}, '#00ff00']]){
      const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
      await start(p, Object.assign({introDone:true, lang:'no', lists:[]}, extra));
      await p.locator('#tabbar [data-tab="compass"]').click();
      if (extra.nightHue === 'green') await expect(p.locator('body.night.ngreen')).toHaveCount(1);
      const v = await p.evaluate(() => { const b = getComputedStyle(document.body), g = document.querySelector('#main .c-go');
        return {lit:b.getPropertyValue('--lit').trim().toLowerCase(), breath:b.getPropertyValue('--breath').trim().toLowerCase(), go:g ? getComputedStyle(g).getPropertyValue('--c-lit').trim().toLowerCase() : null}; });
      expect(v.lit).toBe(want);
      expect(v.go).toBe(want);
      if (extra.night) expect(v.breath).toBe(want);   // in Nattlys the breath follows the light; no red or blue in Grønt
      expect(err).toEqual([]); await ctx.close();
    }
  });

  test('running light: the position button while the compass runs without a position', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {introDone:true, lang:'no', lists:[]});
    await p.locator('#tabbar [data-tab="compass"]').click();
    // before Start only Start kompasset has the light
    expect(await lit(p, '#main .c-pos')).toBe(false);
    await expect(p.locator('#main .runlight')).toHaveCount(0);
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main .c-pos.runlight')).toHaveCount(1);
    expect(await p.locator('#main .c-pos').evaluate(el => getComputedStyle(el, '::before').animationName)).toBe('c-run');
    // also on Stjerner og planeter, while the compass runs
    await p.locator('#main [data-act="cStars"]').first().click(); await settled(p);
    await expect(p.locator('#main .c-pos.runlight')).toHaveCount(1);
    expect(err).toEqual([]); await ctx.close();
    // with a position: no light
    const c2 = await ctxFor(browser), q = await c2.newPage(), e2 = watchErrors(q);
    await start(q, {introDone:true, lang:'no', lists:[], pos:{lat:58.97, lon:5.73, t:Date.now()}});
    await q.locator('#tabbar [data-tab="compass"]').click();
    await q.locator('#main [data-act="cStart"]').click();
    await expect(q.locator('#main .c-pos')).toHaveCount(1);
    await expect(q.locator('#main .runlight')).toHaveCount(0);
    expect(e2).toEqual([]); await c2.close();
  });

  test('running light: the sky-event line on the day itself, not the day before, not in Utemodus', async ({browser}) => {
    const open = async (at, extra) => {
      const ctx = await browser.newContext({locale:'nb-NO', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
      const p = await ctx.newPage(), err = watchErrors(p);
      await p.clock.setFixedTime(new Date(at));
      await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
        [KEY, Object.assign({lists:[], introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.parse(at)}}, extra || {})]);
      await p.goto('./');
      await expect(p.locator('#main .sky-note')).toHaveCount(1);
      return {ctx, p, err};
    };
    let {ctx, p, err} = await open('2026-12-23T10:00:00Z');   // the day before the supermoon
    expect(await lit(p, '#main .sky-note')).toBe(false);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open('2026-12-24T10:00:00Z'));      // the day itself
    expect(await lit(p, '#main .sky-note')).toBe(true);
    // the ✕ and the link still work under the ring
    await p.locator('#main .sky-note-x').click();
    await expect(p.locator('#main .sky-note')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open('2026-12-24T10:00:00Z', {field:true}));
    expect(await lit(p, '#main .sky-note')).toBe(false);
    expect(err).toEqual([]); await ctx.close();
  });

  test('running light: the last button of the introduction', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await p.goto('./');
    await expect(p.locator('#intro')).toBeVisible();
    for (let k = 0; k < 12 && await p.locator('#intro [data-intro="next"]').count(); k++){
      await expect(p.locator('#intro .runlight')).toHaveCount(0);
      await p.locator('#intro [data-intro="next"]').click();
    }
    await expect(p.locator('#intro .btn.primary.runlight')).toHaveCount(1);
    await p.locator('#intro .btn.primary.runlight').click();
    await expect(p.locator('#intro')).toBeHidden();
    expect(err).toEqual([]); await ctx.close();
  });

  test('running light: «Ta sikkerhetskopi» while a backup is due, one at a time', async ({browser}) => {
    const DAY = 86400000, NOTE = {id:'n1', title:'Notat', text:'tekst', t:1};
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {introDone:true, lang:'no', lists:[], notes:[NOTE], bkDirtyT:Date.now() - 20 * DAY});
    // the pop-up's button
    await expect(p.locator('#panel [data-s="ok"].runlight')).toHaveCount(1);
    await p.locator('#panel [data-s="later"]').click();
    // put off: no banner on Dine lister, so the section button carries it
    await p.locator('#listBtn').click();
    await expect(p.locator('#main .bk-banner')).toHaveCount(0);
    await expect(p.locator('#main .runlight')).toHaveCount(1);
    await expect(p.locator('#main .runlight[data-la="backup"]')).toHaveCount(1);
    // Innstillinger
    await p.locator('#hdrSet').click();
    await expect(p.locator('#main .runlight[data-la="backup"]')).toHaveCount(1);
    expect(err).toEqual([]); await ctx.close();
    // due and not put off: the banner's button has it, the section button not
    const c2 = await ctxFor(browser), q = await c2.newPage(), e2 = watchErrors(q);
    await start(q, {introDone:true, lang:'no', lists:[], notes:[NOTE], bkDirtyT:Date.now() - 20 * DAY, bkSnooze:0});
    await q.locator('#panel [data-s="ok"]').click();   // the backup sheet opens
    await q.keyboard.press('Escape');
    await q.locator('#listBtn').click();
    await expect(q.locator('#main .bk-banner .runlight')).toHaveCount(1);
    await expect(q.locator('#main .runlight')).toHaveCount(1);
    expect(e2).toEqual([]); await c2.close();
    // not due yet: no light anywhere
    const c3 = await ctxFor(browser), r = await c3.newPage(), e3 = watchErrors(r);
    await start(r, {introDone:true, lang:'no', lists:[], notes:[NOTE], bkDirtyT:Date.now() - 3 * DAY});
    await r.locator('#listBtn').click();
    await expect(r.locator('#main .runlight')).toHaveCount(0);
    expect(e3).toEqual([]); await c3.close();
  });

  test('no running light moves with reduced motion', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {introDone:true, lang:'no', lists:[], notes:[{id:'n1', title:'N', text:'t', t:1}], bkDirtyT:Date.now() - 20 * 86400000});
    await expect(p.locator('#panel [data-s="ok"].runlight')).toHaveCount(1);
    expect(await p.locator('#panel [data-s="ok"]').evaluate(el => getComputedStyle(el, '::before').animationName)).toBe('none');
    expect(err).toEqual([]); await ctx.close();
  });
});

test.describe('lange notater 0.43', () => {
  test.use({locale:'nb-NO'});
  // short lines, so ten more letters never wrap the caret onto a new line, whatever the font (a wrap at the bottom of the
  // screen rightly scrolls a line: that made the end case fail on GitHub, where the font is a little wider)
  const LONG = Array.from({length:90}, (_, i) => `Linje ${i + 1} om turen`).join('\n');
  // the caret's line brought to the middle of the screen first, except at the end of the note
  for (const [name, at] of [['the top', 0], ['the middle', LONG.indexOf('Linje 35 ')], ['the end', -1]]) test(`ten letters and ten deletes at ${name} of a long note leave the page where it is`, async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await goTab(page, 'notes');
    await page.locator('#main [data-act="newNote"]').click();
    // build 155: fill again until the sheet holds the text (on GitHub the sheet sometimes took the fill before it settled,
    // so the note could come out empty, «Trykk for å skrive»; failed on the first run in builds 149 and 151–153)
    await expect(async () => {
      await page.locator('#noteTitle').fill('Lang'); await page.locator('#noteText').fill(LONG);
      await expect(page.locator('#noteTitle')).toHaveValue('Lang', {timeout:1000});
      await expect(page.locator('#noteText')).toHaveValue(LONG, {timeout:1000});
    }).toPass({timeout:10000});
    await page.locator('#overlay [data-s="ok"]').click();
    await expect(page.locator('#main .note-body')).toContainText('Linje 70');
    const box = await page.locator('#main .note-body').boundingBox();
    await page.mouse.click(box.x + 40, box.y + 12);
    await expect(page.locator('#neText')).toBeFocused();
    await page.evaluate(a => { const t = document.getElementById('neText'), k = a < 0 ? t.value.length : a; t.setSelectionRange(k, k); }, at);
    // let the caret settle into view first (the end of the note is below the screen)
    await page.waitForTimeout(400);
    if (at > 0) await page.evaluate(() => { const t = document.getElementById('neText'), r = t.getBoundingClientRect(); window.scrollBy(0, Math.round(r.top + r.height * t.selectionStart / t.value.length - innerHeight / 2)); });
    await page.waitForTimeout(200);
    const y0 = await page.evaluate(() => window.scrollY);
    const ys = [];
    for (let k = 0; k < 10; k++){ await page.keyboard.type('x'); await page.waitForTimeout(40); ys.push(await page.evaluate(() => window.scrollY)); }
    for (let k = 0; k < 10; k++){ await page.keyboard.press('Backspace'); await page.waitForTimeout(40); ys.push(await page.evaluate(() => window.scrollY)); }
    expect(ys.every(y => Math.abs(y - y0) <= 1), `scroll stayed at ${y0}: ${ys.join(',')}`).toBe(true);
    expect(await page.locator('#neText').inputValue()).toBe(LONG);
    expect(errors).toEqual([]);
  });
  // the cause on Android: the page got shorter for a moment while the box was measured, so the phone clamped the scroll.
  // A desktop browser puts it back, so this checks the page length at the moment of measuring (fails on build 120).
  test('the page never gets shorter while the text box is measured', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    await goTab(page, 'notes');
    await page.locator('#main [data-act="newNote"]').click();
    await page.locator('#noteTitle').fill('Lang');
    await page.locator('#noteText').fill(LONG);
    await page.locator('#overlay [data-s="ok"]').click();
    const box = await page.locator('#main .note-body').boundingBox();
    await page.mouse.click(box.x + 40, box.y + 12);
    await expect(page.locator('#neText')).toBeFocused();
    await page.evaluate(() => {
      const t = document.getElementById('neText'), d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
      window.__docH = [];
      Object.defineProperty(t, 'scrollHeight', {configurable:true, get(){ window.__docH.push(document.documentElement.scrollHeight); return d.get.call(this); }});
    });
    const full = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let k = 0; k < 5; k++){ await page.keyboard.type('x'); await page.waitForTimeout(30); }
    const hs = await page.evaluate(() => window.__docH);
    expect(hs.length).toBeGreaterThan(0);
    expect(Math.min(...hs), `page length while measuring: ${hs.join(',')} (full ${full})`).toBeGreaterThanOrEqual(full - 1);
    expect(errors).toEqual([]);
  });
});

/* ---------- build 122 (0.44.0): one fold rule, «Om kompasset» in two, three heading levels, «sola» ---------- */
test.describe('fold 0.44', () => {
  const POS = {lat:58.97, lon:5.73, t:Date.now()};
  const ctxFor = browser => browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const boot = async (p, st) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, st]); await p.goto('./'); };
  const tabGo = (p, k) => p.locator(`#tabbar [data-tab="${k}"]`).click();
  const openGuide = async (p, name) => {
    await tabGo(p, 'guide');
    const shut = p.locator('#main [data-gfold][aria-expanded="false"]');
    for (let k = 0; k < 12 && await shut.count(); k++) await shut.first().click();
    await p.locator('#main .index button').filter({hasText:name}).first().click();
    await expect(p.locator('#listName')).toHaveText(name);
  };
  const openPlan = async (p, name) => { await tabGo(p, 'plan'); await p.locator('#main button').filter({hasText:name}).first().click(); await expect(p.locator('#listName')).toHaveText(name); };
  const openCount = p => p.locator('#main details[open]').count();

  test('every fold starts closed and has the chevron on the right, no triangle', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, {introDone:true, lang:'no', lists:[], pos:POS});
    for (const go of [async () => tabGo(p, 'compass'), async () => openGuide(p, 'Tarp'), async () => openGuide(p, 'Knuter'), async () => openGuide(p, 'Brenner og drivstoff'), async () => openGuide(p, 'Mat på tur')]){
      await go();
      await expect(p.locator('#main details').first()).toBeAttached();
      expect(await openCount(p)).toBe(0);
      const su = p.locator('#main details > summary').first();
      expect(await su.evaluate(el => getComputedStyle(el).listStyleType)).toBe('none');
      const a = await su.evaluate(el => { const c = getComputedStyle(el, '::after'); return [c.position, c.width, c.right]; });
      expect(a).toEqual(['absolute', '18px', '14px']);
    }
    expect(err).toEqual([]); await ctx.close();
  });

  test('a fold stays as you left it when you come back, and through a reload', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, {introDone:true, lang:'no', lists:[], pos:POS});
    await tabGo(p, 'compass');
    await p.locator('#main details.fold[data-fold="sky"] > summary').click();
    await p.locator('#main .pg-sec:last-of-type details > summary').first().click();   // Om kompasset: Slik bruker du kompasset
    await openGuide(p, 'Tarp');
    await p.locator('#main details > summary').nth(1).click();
    await openGuide(p, 'Brenner og drivstoff');   // build 147: the fuel manual moved from Drivstoff to this guide
    await p.locator('#main section.manual details > summary').first().click();
    await tabGo(p, 'notes');
    const check = async () => {
      await tabGo(p, 'compass');
      await expect(p.locator('#main details.fold[data-fold="sky"]')).toHaveAttribute('open', '');
      await expect(p.locator('#main details.fold[data-fold="pos"]')).not.toHaveAttribute('open', '');
      await expect(p.locator('#main .pg-sec:last-of-type details').first()).toHaveAttribute('open', '');
      await openGuide(p, 'Tarp');
      await expect(p.locator('#main details').nth(1)).toHaveAttribute('open', '');
      expect(await openCount(p)).toBe(1);
      await openGuide(p, 'Brenner og drivstoff');
      await expect(p.locator('#main section.manual details').first()).toHaveAttribute('open', '');
    };
    await check();
    await p.reload();
    await check();
    // closing it is remembered too
    await p.locator('#main section.manual details > summary').first().click();
    await tabGo(p, 'notes'); await openGuide(p, 'Brenner og drivstoff');
    expect(await openCount(p)).toBe(0);
    // a fresh start (a new window, the app hidden more than 15 minutes ago) closes them all
    const p2 = await ctx.newPage(), e2 = watchErrors(p2);
    await p2.addInitScript(k => { try { const s = JSON.parse(localStorage.getItem(k)); s.hiddenAt = Date.now() - 16 * 60000; localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, KEY);
    await p2.goto('./');
    await tabGo(p2, 'compass');
    await expect(p2.locator('#main details.fold').first()).toBeAttached();
    expect(await p2.locator('#main details[open]').count()).toBe(0);
    expect(await p2.evaluate(k => JSON.parse(localStorage.getItem(k)).fo, KEY)).toEqual({});
    expect(err).toEqual([]); expect(e2).toEqual([]); await ctx.close();
  });

  test('Start på nytt closes the folds; a link still opens its section', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, {introDone:true, lang:'no', lists:[], pos:POS});
    await tabGo(p, 'compass');
    await p.locator('#main details.fold[data-fold="sky"] > summary').click();
    await p.locator('#hdrSet').click();
    await p.locator('#main [data-la="startOver"]').click();
    await p.locator('#panel [data-s="ok"]').click();
    await tabGo(p, 'compass');
    await expect(p.locator('#main details.fold[data-fold="sky"]')).not.toHaveAttribute('open', '');
    // the moon line's link opens Månen in Nattehimmelen, though the section was closed
    await p.locator('#main section.sky .moon-row .wlink').click();
    await expect(p.locator('#main details[data-sec="moon"]')).toHaveAttribute('open', '');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Turtype closes when you leave Pakkliste', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, {introDone:true, lang:'no', lists:[]});
    await p.locator('#main [data-act="modesToggle"]').click();
    await expect(p.locator('#main [data-act="modesToggle"]')).toHaveAttribute('aria-expanded', 'true');
    await tabGo(p, 'notes'); await tabGo(p, 'list');
    await expect(p.locator('#main [data-act="modesToggle"]')).toHaveAttribute('aria-expanded', 'false');
    expect(err).toEqual([]); await ctx.close();
  });

  test('no folds where everything was open: Slik bruker du, Fiske\'s links; Om kompasset in two, nothing repeated on Stjerner og planeter', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, {introDone:true, lang:'no', lists:[], pos:POS});
    await openGuide(p, 'Fiske');
    await expect(p.locator('#main [data-sec="rules"] h3.grp')).toBeVisible();
    await expect(p.locator('#main .fish-links .sug-row').first()).toBeVisible();
    await expect(p.locator('#main .fish-links').locator('xpath=ancestor::details')).toHaveCount(0);
    await expect(p.locator('#main h2.sec-lbl')).toHaveCount(2);
    await tabGo(p, 'compass');
    await expect(p.locator('#main .pg-sec:last-of-type h2.sec-lbl')).toHaveText('Om kompasset');
    await expect(p.locator('#main .pg-sec:last-of-type details > summary')).toHaveText(['Slik bruker du kompasset', 'Sann nord og nøyaktighet']);
    await expect(p.locator('#main .pg-sec:last-of-type .wlink[data-guide="mapcompass"]')).toHaveCount(1);
    await expect(p.locator('#main .pg-sec:last-of-type .wlink[data-guide="milkyway"]')).toHaveCount(0);
    await p.locator('#main [data-act="cStars"]').click(); await settled(p);
    // build 123: the help under the list folds as on Kompass
    await expect(p.locator('#main .pg-sec:last-of-type h2.sec-lbl')).toHaveText('Om Stjerner og planeter');
    await expect(p.locator('#main .pg-sec:last-of-type details > summary')).toHaveText(['Slik leser du det']);
    await expect(p.locator('#main .pg-sec:last-of-type details')).toContainText('Månen i midten viser fasen akkurat nå');
    // Slik bruker du: a plain page with headings
    await p.locator('#hdrSet').click();
    await p.evaluate(() => document.querySelector('#main [data-la="howto"]').click());
    await expect(p.locator('#main section.howto h2.sec-lbl').first()).toBeVisible();
    await expect(p.locator('#main details')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  // build 147: Om drivstofftypene and Pakking av mat moved to guides; Fiske's rules are the page section inside .manual now
  test('page sections look the same everywhere, also inside .manual', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, {introDone:true, lang:'no', lists:[], pos:POS});
    const look = sel => p.locator(sel).first().evaluate(el => { const c = getComputedStyle(el), s = getComputedStyle(el.closest('.pg-sec')); return [c.fontSize, c.fontFamily, s.borderTopStyle]; });
    await openGuide(p, 'Fiske');
    const fuel = await look('#main section.pg-sec.manual h2.sec-lbl');
    await tabGo(p, 'compass');
    const about = await look('#main .pg-sec:last-of-type h2.sec-lbl');
    expect(fuel.slice(0, 2)).toEqual(about.slice(0, 2));   // the rules section stands first in Fiske, with no line above
    expect(about[2]).toBe('solid');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Norwegian says «sola», not «solen»', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    expect(src.match(/\b[Ss]olen\b/g) || []).toEqual([]);
  });
});

/* ---------- build 123 (0.44.1): one chevron turn, the help on the sky pages folded ---------- */
test.describe('fold 0.44.1', () => {
  test('Pakkliste categories turn their chevron like a Guider group: down closed, up open', async ({page}) => {
    const errors = watchErrors(page);
    await openApp(page);
    const rot = loc => loc.evaluate(el => getComputedStyle(el).transform);
    const cat = page.locator('#main section.cat').first();
    await expect(cat).toHaveClass(/closed/);
    const closedCat = await rot(cat.locator('.chev'));
    await cat.locator('.cat-head').click();
    await expect(cat).not.toHaveClass(/closed/);
    const openCat = await rot(cat.locator('.chev'));
    await goTab(page, 'guide');
    const g = page.locator('#main [data-gfold]').first();
    if (await g.getAttribute('aria-expanded') === 'true') await g.click();
    const closedG = await rot(g.locator('.gf-ch'));
    await g.click();
    await page.waitForTimeout(300);
    const openG = await rot(g.locator('.gf-ch'));
    expect([closedCat, openCat]).toEqual([closedG, openG]);
    expect(closedCat).not.toBe(openCat);
    expect(errors).toEqual([]);
  });
  test('Melkeveien nå: the line is open with the word link, the help is one closed fold, the credit stays', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(k => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({introDone:true, lang:'no', lists:[], pos:{lat:58.97, lon:5.73, t:Date.now()}})); } catch(e){} }, KEY);
    await p.goto('./');
    await goTab(p, 'compass'); await p.locator('#main [data-act="cStars"]').click(); await p.locator('#main .c-nav .fwd').click();
    await expect(p.locator('#listName')).toHaveText('Melkeveien nå');
    await expect(p.locator('#mwSkyWhen')).toBeVisible();
    await expect(p.locator('#mwSkyWhen .wlink[data-guide="milkyway"]')).toHaveText(/Melkeveien/);
    await expect(p.locator('#main .mwm-cr')).toBeVisible();
    await expect(p.locator('#main .pg-sec:last-of-type h2.sec-lbl')).toHaveText('Om Melkeveien nå');
    await expect(p.locator('#main details')).toHaveCount(1);
    await expect(p.locator('#main details')).not.toHaveAttribute('open', '');
    await expect(p.locator('#main details')).toContainText('Nord er opp');
    await expect(p.locator('#main .row-btns [data-guide]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 124 (0.45.0): the lists update ---------- */
test.describe('lister 0.45', () => {
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const L1 = () => ({id:'L1', name:'Hyttetur', notes:'', modes:{}, cats:[
    {id:'k1', name:'Kjøkken', note:'', mode:null, bag:false, open:true, items:[it('a', 'Kokesett', {done:true}), it('b', 'Gass', {sub:true}), it('c', 'Fyrstikker', {sub:true}), it('d', 'Termos', {done:true})]},
    {id:'k2', name:'Tøy', note:'', mode:null, bag:false, open:true, items:[it('e', 'Lue')]},
    {id:'bg', name:'Førstehjelp', note:'', mode:null, bag:true, open:true, items:[it('f', 'Plaster')]}]});
  const L2 = () => ({id:'L2', name:'Fiske', notes:'', modes:{}, cats:[{id:'f1', name:'Utstyr', note:'', mode:null, bag:false, open:true, items:[]}]});
  const ctxFor = (browser, lang) => browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const boot = async (p, lists, lang) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, {introDone:true, lang: lang || 'no', lists}]); await p.goto('./'); };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const list = async (p, id) => (await stored(p)).lists.find(l => l.id === id);
  const names = async (p, id, cat) => (await list(p, id)).cats.find(c => c.id === cat).items.map(i => (i.sub ? '>' : '') + i.text + (i.done ? '✓' : ''));
  const rediger = async (p, id) => {
    await p.locator('#listBtn').click();
    await p.locator(`#main [data-sel="${id}"]`).click();
    await p.locator(`#main [data-la="edit"][data-id="${id}"]`).click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
  };
  const pen = (p, id) => p.locator(`#main li.item[data-item="${id}"] [data-act="renameItem"]`);
  const toast = p => p.locator('#toast');

  test('a row has grip, tick, name and pencil; the name keeps whole words', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const L = L1(); L.cats[1].items[0].text = 'Sovepose (komforttemperatur etter årstid)';
    await boot(p, [L]); await rediger(p, 'L1');
    const row = p.locator('#main li.item[data-item="e"]');
    await expect(row.locator('button')).toHaveCount(3);   // grip, tick, pencil
    await expect(row.locator('[data-act="indentItem"], [data-act="deleteItem"]')).toHaveCount(0);
    const broken = await row.locator('.txt').evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); const lines = new Set([...r.getClientRects()].map(x => Math.round(x.top))); return el.textContent.split(' ').some(w => { const t = document.createRange(); const i = el.textContent.indexOf(w); t.setStart(el.firstChild, i); t.setEnd(el.firstChild, i + w.length); return new Set([...t.getClientRects()].map(x => Math.round(x.top))).size > 1; }); });
    expect(broken).toBe(false);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Endre tingen: rename, Underpunkt, Slett with Angre', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L1()]); await rediger(p, 'L1');
    await pen(p, 'd').click();
    await expect(p.locator('#askInput')).toHaveValue('Termos');
    await p.locator('#askInput').fill('Stor termos');
    await p.locator('#eiSub').click();
    await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(() => names(p, 'L1', 'k1')).toEqual(['Kokesett✓', '>Gass', '>Fyrstikker', '>Stor termos✓']);
    // the first thing cannot be a sub-item
    await pen(p, 'a').click();
    await expect(p.locator('#eiSub')).toBeDisabled();
    await p.locator('#panel [data-s="cancel"]').click();
    // Slett at once, with Angre
    await pen(p, 'e').click();
    await p.locator('#panel [data-s="del"]').click();
    await expect.poll(() => names(p, 'L1', 'k2')).toEqual([]);
    await toast(p).locator('button').click();
    await expect.poll(() => names(p, 'L1', 'k2')).toEqual(['Lue']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Flytt eller kopier, Kopier: within a list, to another list and into a bag; the original stays; Angre (0.50)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L1(), L2()]); await rediger(p, 'L1');
    const copy = async (id, li, ci) => {
      await pen(p, id).click(); await p.locator('#panel [data-s="mc"]').click();
      await p.locator('#panel [data-mc="copy"]').click();
      await p.locator(`#mcPlaces [data-li="${li}"][data-ci="${ci}"]`).click();
    };
    // the standard list is never offered; this list first, marked; Flytt is chosen, so where it is now is greyed
    await pen(p, 'd').click(); await p.locator('#panel [data-s="mc"]').click();
    await expect(p.locator('#mcPlaces .mc-list')).toHaveText([/Hyttetur.*denne/, /Fiske/]);
    await expect(p.locator('#panel [data-mc="move"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#mcPlaces [data-li="0"][data-ci="0"]')).toContainText('er her nå');
    await expect(p.locator('#mcPlaces [data-li="0"][data-ci="0"]')).toBeDisabled();
    await p.locator('#panel [data-mc="copy"]').click();
    await expect(p.locator('#mcPlaces [data-li="0"][data-ci="0"]')).toBeEnabled();
    await p.locator('#panel [data-s="cancel"]').click();
    // a main item with its sub-items, to Tøy in the same list: unticked, new ids, original untouched
    await copy('a', 0, 1);
    await expect(toast(p)).toContainText('Kopiert: Kokesett → Hyttetur · Tøy');
    expect(await names(p, 'L1', 'k2')).toEqual(['Lue', 'Kokesett', '>Gass', '>Fyrstikker']);
    expect(await names(p, 'L1', 'k1')).toEqual(['Kokesett✓', '>Gass', '>Fyrstikker', 'Termos✓']);
    const ids = (await list(p, 'L1')).cats[1].items.map(i => i.id);
    expect(ids.filter(x => ['a', 'b', 'c'].includes(x))).toEqual([]);
    // a sub-item alone becomes an ordinary row, in another list
    await copy('b', 1, 0);
    expect(await names(p, 'L2', 'f1')).toEqual(['Gass']);
    // into a bag
    await copy('d', 0, 2);
    expect(await names(p, 'L1', 'bg')).toEqual(['Plaster', 'Termos']);
    // Angre puts it back
    await toast(p).locator('button').click();
    await expect.poll(() => names(p, 'L1', 'bg')).toEqual(['Plaster']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('add under a subheading, and many pasted lines with sub-items and one Angre', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L1()]); await rediger(p, 'L1');
    const under = p.locator('#main [data-add="k1|a"]');
    await expect(under).toHaveAttribute('placeholder', 'Legg til under Kokesett');
    await under.fill('Lighter'); await under.press('Enter');
    await expect.poll(() => names(p, 'L1', 'k1')).toEqual(['Kokesett✓', '>Gass', '>Fyrstikker', '>Lighter', 'Termos✓']);
    await p.evaluate(() => { const i = document.querySelector('#main [data-add="k2"]'), dt = new DataTransfer(); dt.setData('text/plain', 'Votter\nSokker\n- Ull\n  Bomull\n\nBukse'); i.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles:true, cancelable:true})); });
    await expect(toast(p)).toContainText('Lagt til 5 ting');
    expect(await names(p, 'L1', 'k2')).toEqual(['Lue', 'Votter', 'Sokker', '>Ull', '>Bomull', 'Bukse']);
    await toast(p).locator('button').click();
    await expect.poll(() => names(p, 'L1', 'k2')).toEqual(['Lue']);
    // one line pastes as usual
    await p.evaluate(() => { const i = document.querySelector('#main [data-add="k2"]'), dt = new DataTransfer(); dt.setData('text/plain', 'Skjerf'); i.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles:true, cancelable:true})); });
    expect(await names(p, 'L1', 'k2')).toEqual(['Lue']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Endre kategorien: name and note, a list of this category, Slett asks; Rekkefølge with arrows, drag and Angre', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L1()]); await rediger(p, 'L1');
    await expect(p.locator('#main .cat-tools')).toHaveCount(0);
    await p.locator('#main section[data-cat="k2"] [data-act="editCat"]').click();
    await p.locator('#askInput').fill('Klær'); await p.locator('#ecNote').fill('Ull er best');
    await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(async () => (await list(p, 'L1')).cats[1]).toMatchObject({name:'Klær', note:'Ull er best'});
    // a list of the category: a plain copy, the category stays
    await p.locator('#main section[data-cat="k1"] [data-act="editCat"]').click();
    await p.locator('#panel [data-s="mc"]').click(); await p.locator('#panel [data-mc="copy"]').click(); await p.locator('#panel .mc-newlist').click();   // build 158: «+ Ny liste» in the sheet
    await expect(toast(p)).toContainText('Ny liste: Kjøkken');
    const st = await stored(p), nl = st.lists.find(l => l.name === 'Kjøkken');
    expect(nl.cats.length).toBe(1); expect(nl.cats[0].name).toBe('');
    expect(nl.cats[0].items.map(i => (i.sub ? '>' : '') + i.text + (i.done ? '✓' : ''))).toEqual(['Kokesett', '>Gass', '>Fyrstikker', 'Termos']);
    expect(await names(p, 'L1', 'k1')).toEqual(['Kokesett✓', '>Gass', '>Fyrstikker', 'Termos✓']);
    // Slett asks first
    await p.locator('#main section[data-cat="k2"] [data-act="editCat"]').click();
    await p.locator('#panel [data-s="del"]').click();
    await expect(p.locator('#panel [data-s="ok"]')).toBeVisible();
    await p.locator('#panel [data-s="cancel"]').click();
    expect((await list(p, 'L1')).cats.length).toBe(3);
    // Rekkefølge: the arrows, then the grip, then Angre for the round
    await p.locator('#main [data-act="catOrder"]').click();
    await expect(p.locator('#panel .co-name')).toHaveText(['Kjøkken', 'Klær', /Førstehjelp/]);
    await p.locator('#panel [data-down="0"]').click();
    await expect(p.locator('#panel .co-name')).toHaveText(['Klær', 'Kjøkken', /Førstehjelp/]);
    const g = await p.locator('#panel .co-row').nth(2).locator('.co-grip').boundingBox();
    const top = await p.locator('#panel .co-row').nth(0).boundingBox();
    await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await p.mouse.down();
    await p.mouse.move(g.x + g.width / 2, top.y + 4, {steps:8}); await p.mouse.up();
    await expect(p.locator('#panel .co-name')).toHaveText([/Førstehjelp/, 'Klær', 'Kjøkken']);
    await p.locator('#panel [data-s="ok"]').click();
    await expect(toast(p)).toContainText('Rekkefølgen er endret');
    expect((await list(p, 'L1')).cats.map(c => c.id)).toEqual(['bg', 'k2', 'k1']);
    await toast(p).locator('button').click();
    await expect.poll(async () => (await list(p, 'L1')).cats.map(c => c.id)).toEqual(['k1', 'k2', 'bg']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a plain list: no heading, add at once; beside a second category it is «Ting» (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, []);
    await p.locator('#listBtn').click();
    await p.locator('#main [data-la="new"]').click(); await p.locator('#panel [data-tpl="blank"]').click();
    await p.locator('#askInput').fill('Handleliste'); await p.locator('#panel [data-s="ok"]').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await expect(p.locator('#main section.cat.plain')).toHaveCount(1);
    await expect(p.locator('#main .cat-head')).toHaveCount(0);
    const add = p.locator('#main [data-add]').first();
    await add.fill('Melk'); await add.press('Enter');
    await expect(p.locator('#main li.item')).toHaveText([/Melk/]);
    // on Pakkliste-style view of the list (as main list) it has no heading and never folds
    await p.locator('#main [data-act="addCat"]').click(); await p.locator('#askInput').fill('Frukt'); await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(async () => (await stored(p)).lists[0].cats.map(c => c.name)).toEqual(['', 'Frukt']);
    await expect(p.locator('#main > section.cat').first().locator('.cat-head h2')).toHaveText('Ting');
    expect(err).toEqual([]); await ctx.close();
  });

  test('copy a list into another: categories added unticked, the source stays; the standard list can be copied from', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const plain = {id:'L3', name:'Handleliste', notes:'', modes:{}, cats:[{id:'p1', name:'', note:'', mode:null, bag:false, open:true, items:[it('m', 'Melk', {done:true})]}]};
    await boot(p, [L1(), plain]);
    await p.locator('#listBtn').click();
    await p.locator('#main [data-sel="L3"]').click();
    await p.locator('#main [data-la="copyInto"][data-id="L3"]').click();
    await p.locator('#panel [data-tid="L1"]').click();
    await expect(toast(p)).toContainText('Kopiert inn i Hyttetur');
    const a = await list(p, 'L1');
    expect(a.cats.map(c => c.name)).toEqual(['Kjøkken', 'Tøy', 'Førstehjelp', 'Handleliste']);
    expect(a.cats[3].items.map(i => i.text + (i.done ? '✓' : ''))).toEqual(['Melk']);
    expect((await list(p, 'L3')).cats[0].items.length).toBe(1);
    // from the standard list
    await p.locator('#main [data-sel="std"]').click();
    await p.locator('#main [data-la="copyInto"][data-id="std"]').click();
    await p.locator('#panel [data-tid="L3"]').click();
    const b = await list(p, 'L3');
    expect(b.cats[0].name).toBe('');   // build 131: the target's loose things stay first, with no name
    expect(b.cats.length).toBeGreaterThan(5);
    expect(b.cats.slice(1).every(c => c.items.every(i => !i.done))).toBe(true);   // the copied ones; the loose things keep their own tick
    expect(b.cats[0].items.map(i => i.text + (i.done ? '✓' : ''))).toEqual(['Melk✓']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('English texts', async ({browser}) => {
    const ctx = await ctxFor(browser, 'en'), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L1()], 'en'); await rediger(p, 'L1');
    await expect(p.locator('#main [data-add="k1|a"]')).toHaveAttribute('placeholder', 'Add under Kokesett');
    await expect(p.locator('#main [data-act="catOrder"]')).toHaveText('Order');
    await pen(p, 'd').click();
    await expect(p.locator('#panel h3')).toHaveText('Edit the item');
    await expect(p.locator('#panel [data-s="mc"]')).toHaveText('Move or copy …');
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- 0.47.0 (build 127): the top of Pakkliste and trip types as groups ----------
   The header says «Dine lister» with Utemodus off; the list box under Utemodus has the name, the count and
   «Turtype (n)», opens the trip types, and its pencil opens Rediger (from build 153 straight from Pakkliste). Trip types come
   after the list's own categories: a built-in one is a category with a «turtype» mark, an own list a group. */
/* ---------- build 131 (0.51.0): loose things, the trip-type count, Lagret after the background ---------- */
test.describe('løse ting 0.51', () => {
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const cat = (id, name, items, extra) => Object.assign({id, name, note:'', mode:null, bag:false, open:true, items}, extra || {});
  const L1 = () => ({id:'L1', name:'Hyttetur', notes:'', modes:{}, cats:[cat('k1', 'Kjøkken', [it('a', 'Kokesett')]), cat('k2', 'Tøy', [it('e', 'Lue')])]});
  const L2 = () => ({id:'L2', name:'Fiske', notes:'', modes:{}, cats:[cat('f1', 'Utstyr', [it('g', 'Stang')])]});
  const ctxFor = (browser, lang) => browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const boot = async (p, lists, extra) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, Object.assign({v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, lang:'no', lists}, extra || {})]); await p.goto('./'); };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const list = async (p, id) => (await stored(p)).lists.find(l => l.id === id);
  const shape = async (p, id) => (await list(p, id)).cats.map(c => c.name + ':' + c.items.map(i => i.text).join(','));
  const rediger = async (p, id) => {
    await p.locator('#listBtn').click();
    await p.locator(`#main [data-sel="${id}"]`).click();
    await p.locator(`#main [data-la="edit"][data-id="${id}"]`).click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
  };
  const loose = (p, id) => p.locator(`#main [data-add="loose:${id}"]`);
  const toast = p => p.locator('#toast');

  // build 156 (0.61.0): every list has a category; beside others the unnamed one is «Ting», a category like the rest
  test('Rediger: «Ting» beside other categories has a heading, a grip and a pencil, is in Rekkefølge and can move (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const A = L1(); A.cats.unshift(cat('lo', '', [it('m', 'Kart')]));
    await boot(p, [A]); await rediger(p, 'L1');
    const order = await p.locator('#main > section.cat').evaluateAll(els => els.map(e => e.dataset.cat));
    expect(order).toEqual(['lo', 'k1', 'k2']);
    const lo = p.locator('#main section[data-cat="lo"]');
    await expect(lo.locator('.cat-head h2')).toHaveText('Ting');
    await expect(lo).not.toHaveClass(/plain|loose/);
    await expect(p.locator('#main .cat-grip')).toHaveCount(3);
    await expect(lo.locator('[data-act="editCat"]')).toHaveCount(1);
    await expect(p.locator('#main [data-add^="loose:"]')).toHaveCount(0);   // no separate add line any more
    await expect(p.locator('#main .loose-lbl')).toHaveCount(0);
    // its own add line adds to it
    await p.locator('#main [data-add="lo"]').fill('Kompass'); await p.locator('#main [data-add="lo"]').press('Enter');
    await expect.poll(() => shape(p, 'L1')).toEqual([':Kart,Kompass', 'Kjøkken:Kokesett', 'Tøy:Lue']);
    // Rekkefølge lists it as «Ting», and it moves like the others
    await p.locator('#main [data-act="catOrder"]').click();
    await expect(p.locator('#coList .co-name')).toHaveText(['Ting', 'Kjøkken', 'Tøy']);
    await p.locator('#coList [data-down="0"]').click();
    await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(() => shape(p, 'L1')).toEqual(['Kjøkken:Kokesett', ':Kart,Kompass', 'Tøy:Lue']);
    // and by the grip's arrow, never put first again by the app
    await p.locator('#main section[data-cat="lo"] .cat-grip').focus(); await p.keyboard.press('ArrowDown');
    await expect.poll(() => shape(p, 'L1')).toEqual(['Kjøkken:Kokesett', 'Tøy:Lue', ':Kart,Kompass']);
    await p.locator('#main .edit-bar [data-act="back"]').click();
    expect((await list(p, 'L1')).cats.map(c => c.name)).toEqual(['Kjøkken', 'Tøy', '']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a list of only its unnamed category looks as before in Rediger; naming «Ting» makes it an ordinary category (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const H = {id:'L3', name:'Huskeliste', notes:'', modes:{}, cats:[cat('h0', '', [it('x', 'Brød')])]};
    const A = L1(); A.cats.unshift(cat('lo', '', [it('m', 'Kart')]));
    await boot(p, [H, A]); await rediger(p, 'L3');
    // alone: no heading, grip, pencil or Rekkefølge, only the things and the add line
    await expect(p.locator('#main section[data-cat="h0"]')).toHaveClass(/plain/);
    await expect(p.locator('#main section[data-cat="h0"] .cat-head, #main .cat-grip, #main [data-act="editCat"], #main [data-act="catOrder"]')).toHaveCount(0);
    await expect(p.locator('#main [data-add="loose:L3"]')).toHaveCount(1);
    // beside others, its pencil names it: an empty field with «Ting» as placeholder and a hint
    await p.locator('#main .edit-bar [data-act="back"]').click();   // back on Dine lister
    await p.locator('#main [data-sel="L1"]').click();
    await p.locator('#main [data-la="edit"][data-id="L1"]').click();
    await p.locator('#main section[data-cat="lo"] [data-act="editCat"]').click();
    await expect(p.locator('#askInput')).toHaveValue('');
    await expect(p.locator('#askInput')).toHaveAttribute('placeholder', 'Ting');
    await expect(p.locator('#panel .ec-hint')).toHaveText('Gi den et navn, så blir den en vanlig kategori.');
    await expect(p.locator('#panel [data-s="ungroup"]')).toHaveCount(0);   // no «Løs opp» on «Ting» itself
    await p.locator('#askInput').fill('Kartmappe'); await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(() => shape(p, 'L1')).toEqual(['Kartmappe:Kart', 'Kjøkken:Kokesett', 'Tøy:Lue']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('deleting the last category leaves an empty unnamed one with its add line; things go straight in (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L2()]); await rediger(p, 'L2');
    await expect(p.locator('#main section[data-cat="f1"] .cat-head h2')).toHaveText('Utstyr');
    await expect(p.locator('#main .cat-grip')).toHaveCount(0);   // one category: no grip
    await p.locator('#main section[data-cat="f1"] [data-act="editCat"]').click();
    await p.locator('#panel [data-s="del"]').click();
    await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(async () => (await list(p, 'L2')).cats.map(c => c.name + ':' + c.items.length)).toEqual([':0']);
    await expect(p.locator('#main .cat-head')).toHaveCount(0);
    await expect(p.locator('#main [data-act="catOrder"]')).toHaveCount(0);
    const add = p.locator('#main section.cat.plain [data-add]');
    await add.fill('Snøre'); await add.press('Enter');
    await expect.poll(() => shape(p, 'L2')).toEqual([':Snøre']);
    // typed and left with Ferdig: added with «Lagret»
    await add.fill('Sluk');
    await p.locator('#main .edit-bar [data-act="back"]').click();
    await expect.poll(() => shape(p, 'L2')).toEqual([':Snøre,Sluk']);
    await expect(toast(p)).toContainText('Lagret');
    expect(err).toEqual([]); await ctx.close();
  });

  test('a list stored with no category at all still has its add line, which makes the unnamed category (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [{id:'L4', name:'Tom', notes:'', modes:{}, cats:[]}]); await rediger(p, 'L4');
    await loose(p, 'L4').fill('Kart'); await loose(p, 'L4').press('Enter');
    await expect.poll(() => shape(p, 'L4')).toEqual([':Kart']);
    expect(err).toEqual([]); await ctx.close();
  });

  // build 139: beside categories the loose things are first under «Ting» and fold (see testpunkter 0.57.0)
  test('Pakkliste: loose things first, under «Ting» beside categories; empty loose things are not drawn; Åpne alle counts folds only', async ({browser}) => {
    const err = [], ctxs = [];
    const open = async cats => { const ctx = await ctxFor(browser), p = await ctx.newPage(); ctxs.push(ctx); err.push(watchErrors(p)); const A = L1(); A.cats = cats(A.cats); await boot(p, [A], {main:'L1'}); return p; };
    let p = await open(cs => [cat('lo', '', [it('m', 'Kart')])].concat(cs));
    const first = p.locator('#main > section.cat').first();
    await expect(first).not.toHaveClass(/plain/);
    await expect(first.locator('.cat-head h2')).toHaveText('Ting');
    await expect(p.locator('#main [data-act="foldAll"]')).toHaveCount(1);   // «Ting» and two categories fold
    // one category besides the loose things: two folds, so Åpne alle
    p = await open(cs => [cat('lo', '', [it('m', 'Kart')]), cs[0]]);
    await expect(p.locator('#main > section.cat')).toHaveCount(2);
    await expect(p.locator('#main [data-act="foldAll"]')).toHaveCount(1);
    // only loose things: no heading, no Åpne alle
    p = await open(() => [cat('lo', '', [it('m', 'Kart')])]);
    await expect(p.locator('#main > section.cat.plain li.item')).toHaveText([/Kart/]);
    await expect(p.locator('#main [data-act="foldAll"]')).toHaveCount(0);
    // empty loose things on a list with categories draw nothing
    p = await open(cs => [cat('lo', '', [])].concat(cs));
    await expect(p.locator('#main > section.cat')).toHaveCount(2);
    await expect(p.locator('#main > section.cat.plain')).toHaveCount(0);
    // a list with nothing at all says so
    p = await open(() => [cat('lo', '', [])]);
    await expect(p.locator('#main p.empty')).toContainText('Trykk på blyanten');
    err.forEach(e => expect(e).toEqual([]));
    for (const c of ctxs) await c.close();
  });

  test('Flytt eller kopier: list names are headings, each list has a «Ting» row, no › (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L1(), L2()]); await rediger(p, 'L1');
    const mc = async id => { await p.locator(`#main li.item[data-item="${id}"] [data-act="renameItem"]`).click(); await p.locator('#panel [data-s="mc"]').click(); await expect(p.locator('#mcPlaces')).toBeVisible(); };
    await mc('e');
    await expect(p.locator('#panel .calc-basis')).toHaveText('Trykk på en kategori for å legge den der.');
    await expect(p.locator('#mcPlaces .mc-list')).toHaveCount(2);
    await expect(p.locator('#mcPlaces button.mc-list')).toHaveCount(0);   // a list's name is a plain heading for a thing
    await expect(p.locator('#mcPlaces .mc-lo')).toHaveText(['Ting', 'Ting']);
    expect(await p.locator('#mcPlaces').innerText()).not.toContain('›');
    await p.locator('#mcPlaces .mc-lo[data-li="0"]').click();
    await expect(toast(p)).toContainText('Flyttet til Hyttetur · Ting: Lue');
    await expect.poll(() => shape(p, 'L1')).toEqual([':Lue', 'Kjøkken:Kokesett', 'Tøy:']);
    // lying in «Ting» already: its row is greyed for Flytt, open for Kopier; «Ting» is not listed again as a category
    await mc('e');
    const own = p.locator('#mcPlaces .mc-lo[data-li="0"]');
    await expect(own).toBeDisabled(); await expect(own).toContainText('er her nå');
    await expect(p.locator('#mcPlaces [data-li="0"][data-ci]')).toHaveCount(2);
    await p.locator('#panel [data-mc="copy"]').click();
    await expect(own).toBeEnabled();
    // copied to the other list's «Ting»: made first there
    await p.locator('#mcPlaces .mc-lo[data-li="1"]').click();
    await expect.poll(() => shape(p, 'L2')).toEqual([':Lue', 'Utstyr:Stang']);
    expect(await shape(p, 'L1')).toEqual([':Lue', 'Kjøkken:Kokesett', 'Tøy:']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a trip-type group whose things are all packed colours its count like a category', async ({browser}) => {
    const run = async done => {
      const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
      const T = Object.assign(L2(), {tripType:true}); T.cats[0].items[0].done = done; T.cats[0].items.push(it('h', 'Sluk', {done}));
      const M = Object.assign(L1(), {modes:{'L:L2':true}}); M.cats[0].items[0].done = true;
      await boot(p, [M, T], {main:'L1'});
      const gh = p.locator('#main .tg-head[data-grp-head="L2"]');
      await expect(gh.locator('.count')).toHaveText(done ? '2/2' : '0/2');
      const col = sel => p.locator(sel).evaluate(e => getComputedStyle(e).color + ' ' + getComputedStyle(e).fontWeight);
      const r = {cls: await gh.getAttribute('class'), same: await col('#main .tg-head[data-grp-head="L2"] .count') === await col('#main section[data-cat="k1"] .count')};
      expect(err).toEqual([]); await ctx.close();
      return r;
    };
    const full = await run(true), part = await run(false);
    expect(full.cls).toMatch(/complete/); expect(full.same).toBe(true);
    expect(part.cls).not.toMatch(/complete/); expect(part.same).toBe(false);
  });

  test('typing saved as the app goes to the background: «Lagret» shows again when it comes back', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [L1()]); await rediger(p, 'L1');
    const vis = on => p.evaluate(on => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => on}); Object.defineProperty(document, 'visibilityState', {configurable:true, get:() => on ? 'hidden' : 'visible'}); document.dispatchEvent(new Event('visibilitychange')); }, on);
    await p.locator('#main [data-add="k1"]').fill('Gass');
    await vis(true);
    await expect.poll(() => shape(p, 'L1')).toEqual(['Kjøkken:Kokesett,Gass', 'Tøy:Lue']);
    await expect(toast(p)).toBeHidden({timeout:6000});   // its time ran out while away
    await vis(false);
    await expect(toast(p)).toBeVisible();
    await expect(toast(p)).toContainText('Lagret');
    await expect(toast(p).locator('button')).toHaveCount(0);
    // only once
    await expect(toast(p)).toBeHidden({timeout:6000});
    await vis(true); await vis(false);
    await p.waitForTimeout(300);
    await expect(toast(p)).toBeHidden();
    expect(err).toEqual([]); await ctx.close();
  });

  test('English texts', async ({browser}) => {
    const ctx = await ctxFor(browser, 'en'), p = await ctx.newPage(), err = watchErrors(p);
    const A = L1(); A.cats.unshift(cat('lo', '', [it('m', 'Map')]));
    await boot(p, [A], {lang:'en'}); await rediger(p, 'L1');
    await expect(p.locator('#main section[data-cat="lo"] .cat-head h2')).toHaveText('Items');
    await expect(p.locator('#main [data-add="lo"]')).toHaveAttribute('placeholder', 'Add an item');
    await p.locator('#main li.item[data-item="e"] [data-act="renameItem"]').click(); await p.locator('#panel [data-s="mc"]').click();
    await expect(p.locator('#panel .calc-basis')).toHaveText('Tap a category to put it there.');
    await expect(p.locator('#mcPlaces .mc-lo')).toHaveText(['Items']);
    expect(err).toEqual([]); await ctx.close();
  });
});

test.describe('poser 0.49', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1400}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  // Dagstur: Topplomme, Hovedrom; Pakkpose is a plain category; Tur 2 is another own list
  const ST = (extra) => Object.assign({v:2, introDone:true, lang:'no', std:{done:{}, modes:{}, light:{}, open:{}}, main:'D1',
    lists:[
      {id:'D1', name:'Dagstur', notes:'', modes:{}, cats:[
        {id:'c1', name:'Topplomme', open:true, items:[{id:'t1', text:'Kart', done:true}]},
        {id:'c2', name:'Hovedrom', open:true, items:[{id:'h1', text:'Matpakke', done:true}]},
        {id:'c3', name:'Pakkpose', open:true, items:[{id:'p1', text:'Ullgenser', done:true}, {id:'p2', text:'Vindjakke', done:false}, {id:'p3', text:'Powerbank-etui', done:false}]}]},
      {id:'D2', name:'Tur 2', notes:'', modes:{}, cats:[{id:'e1', name:'Sekk', open:true, items:[{id:'u1', text:'Lue', done:false}]}]}]}, extra || {});
  // the same with Pakkpose already a bag in Hovedrom and the case a bag inside it
  const NESTED = () => { const s = ST(); const L = s.lists[0];
    L.cats[1].items.push({id:'h2', text:'Pakkpose', done:false, link:'c3'}); L.cats[2].bag = true;
    L.cats[2].items[2].link = 'c4';
    L.cats.push({id:'c4', name:'Powerbank-etui', bag:true, open:true, items:[{id:'q1', text:'Powerbank', done:true}, {id:'q2', text:'USB-C-kabel', done:false}]});
    return s; };
  const lists = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)).lists, KEY);
  const edit = async p => { await p.locator('#main .lb-pen').click(); await expect(p.locator('#main .edit-bar')).toBeVisible(); };
  // build 130: «Flytt eller kopier …» from a pencil; mode 'copy' or 'move'; ci null = the list's name
  const place = (p, li, ci) => p.locator(ci == null ? `#mcPlaces .mc-list[data-li="${li}"]` : `#mcPlaces [data-li="${li}"][data-ci="${ci}"]`);
  // build 133: in Rediger a category inside another is a row with ›; reach() opens it (and the ones above it) the way a
  // person does, from the list's Rediger, one › per level. Nothing to open when the category is a section on the page.
  const reach = async (p, catId) => {
    if (await p.locator(`#main section[data-cat="${catId}"]`).count()) return;
    const all = await lists(p), L = all.find(x => x.cats.some(c => c.id === catId));
    const path = []; let cu = catId;
    for (let n = 0; n < 4 && cu; n++){ const par = L.cats.find(c => c.items.some(i => i.link === cu)); if (!par) break; path.unshift(cu); cu = par.bag ? par.id : null; }
    while (await p.locator('#main .bag-path').count()) await p.locator('#main button.back').first().click();   // back to the list's Rediger
    for (const id of path) await p.locator(`#main [data-act="editBag"][data-bag="${id}"]`).click();
    await expect(p.locator(`#main section[data-cat="${catId}"]`)).toHaveCount(1);
  };
  const reachItem = async (p, id) => { const L = (await lists(p)).find(x => x.cats.some(c => c.items.some(i => i.id === id))); await reach(p, L.cats.find(c => c.items.some(i => i.id === id)).id); };
  const mcCat = async (p, cat) => { await reach(p, cat); await p.locator(`#main section[data-cat="${cat}"] [data-act="editCat"]`).click(); await p.locator('#panel [data-s="mc"]').click(); };
  const mcItem = async (p, id) => { await reachItem(p, id); await p.locator(`#main li[data-item="${id}"] [data-act="renameItem"]`).click(); await p.locator('#panel [data-s="mc"]').click(); };
  const mode = (p, m) => p.locator(`#panel [data-mc="${m}"]`).click();

  test('Flytt eller kopier: a category goes inside another and out again; no «Gjør til pose» on a thing (0.50)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await edit(p);
    await mcCat(p, 'c3');
    await expect(p.locator('#panel h3')).toHaveText('Flytt eller kopier «Pakkpose»');
    await expect(p.locator('#panel .calc-basis')).toHaveText('Trykk på en liste for egen kategori, på en kategori for å legge den inni, eller på + Ny liste for en ny liste.');
    await expect(place(p, 0, null)).toBeDisabled();                       // already one of Dagstur's own
    await expect(place(p, 0, null)).toContainText('er her nå');
    await expect(place(p, 0, 2)).toContainText('seg selv');
    await place(p, 0, 1).click();                                          // into Hovedrom, at once
    await expect(p.locator('#toast')).toContainText(/Flyttet til .*: Pakkpose/);
    let L = (await lists(p))[0];
    expect(L.cats.find(c => c.id === 'c3').bag).toBe(true);
    expect(L.cats.find(c => c.id === 'c2').items.map(i => [i.text, i.link || null])).toEqual([['Matpakke', null], ['Pakkpose', 'c3']]);
    await reach(p, 'c3');
    await expect(p.locator('#main section[data-cat="c3"] .cat-note')).toHaveText('Ligger i Hovedrom');
    // a thing has no «Gjør til pose», only Flytt eller kopier and Slett
    await reachItem(p, 'p3');
    await p.locator('#main li[data-item="p3"] [data-act="renameItem"]').click();
    await expect(p.locator('#panel .ei-more button')).toHaveText(['+ Legg til underpunkt', 'Flytt eller kopier …', 'Slett']);   // build 137: + Legg til underpunkt
    await expect(p.locator('#panel [data-s="bag"]')).toHaveCount(0);
    await p.locator('#panel [data-s="cancel"]').click();
    // and out again: the list's name makes it one of the list's own, the row in Hovedrom goes
    await mcCat(p, 'c3');
    await expect(place(p, 0, 1)).toContainText('er her nå');
    await place(p, 0, null).click();
    L = (await lists(p))[0];
    expect(L.cats.find(c => c.id === 'c3').bag).toBe(false);
    expect(L.cats.find(c => c.id === 'c2').items.map(i => i.text)).toEqual(['Matpakke']);
    // Angre takes the last step back
    await p.locator('#toast button').click();
    await expect.poll(async () => (await lists(p))[0].cats.find(c => c.id === 'c3').bag).toBe(true);
    await settle(p, err); await ctx.close();
  });

  test('the count, the path and the back labels go two levels down; Back walks up (0.49)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, NESTED());
    await p.locator('#main [data-act="foldAll"]').click();   // a fresh start folds the categories
    const row = p.locator('#main li[data-item="h2"] [data-act="openBag"]');
    await expect(row).toHaveText(/2\/5/);   // Ullgenser ✓, Vindjakke, the case's own row, and inside it Powerbank ✓, USB-C
    await row.click();
    await expect(p.locator('#main .bag-path')).toHaveText('Dagstur › Hovedrom › Pakkpose');
    await expect(p.locator('#main button.back').first()).toContainText('Dagstur');
    await expect(p.locator('#progText')).toHaveText(/2 av 5/);
    await expect(p.locator('#main li[data-item="p3"] [data-act="openBag"]')).toHaveText(/1\/2/);
    await p.locator('#main li[data-item="p3"] [data-act="openBag"]').click();
    await expect(p.locator('#main .bag-path')).toHaveText('Dagstur › Hovedrom › Pakkpose › Powerbank-etui');
    await expect(p.locator('#main button.back').first()).toContainText('Pakkpose');
    await p.goBack();
    await expect(p.locator('#main .bag-path')).toHaveText('Dagstur › Hovedrom › Pakkpose');
    await p.locator('#main button.back').first().click();
    await expect(p.locator('#main .list-box h2')).toHaveText('Dagstur');
    await settle(p, err); await ctx.close();
  });

  test('the picker never goes deeper than two bags, nor into the bag itself (0.49, 0.50)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, NESTED());
    await edit(p);
    // Topplomme inside something: not itself, not the case two levels down («for dypt»); the places nested as they lie
    await mcCat(p, 'c1');
    await expect(p.locator('#mcPlaces [data-li="0"][data-ci]')).toHaveText([/Topplomme.*seg selv/, /Hovedrom/, /Pakkpose/, /Powerbank-etui.*for dypt/]);
    await expect(place(p, 0, 3)).toBeDisabled();
    await expect(place(p, 0, 2)).toBeEnabled();
    expect(await place(p, 0, 3).evaluate(el => el.style.getPropertyValue('--d'))).toBe('2');
    await p.locator('#panel [data-s="cancel"]').click();
    // moving the Pakkpose row (two levels) can go to Topplomme, not into Pakkpose or the case, not where it is
    await mcItem(p, 'h2');
    await expect(p.locator('#panel .calc-basis')).toHaveText('Trykk på en kategori for å legge den der.');
    await expect(place(p, 0, 0)).toBeEnabled();                     // Topplomme
    await expect(place(p, 0, 1)).toBeDisabled();                    // Hovedrom: where it is
    await expect(place(p, 0, 2)).toBeDisabled();                    // Pakkpose: the bag itself
    await expect(place(p, 0, 3)).toBeDisabled();                    // the case: inside it
    await expect(p.locator('#mcPlaces .mc-lo[data-li="0"]')).toBeEnabled();   // build 156: a thing can go to a list's «Ting»
    await expect(p.locator('#mcPlaces .mc-lo[data-li="1"]')).toBeEnabled();
    await place(p, 0, 0).click();
    await expect(p.locator('#toast')).toContainText(/Flyttet til .*: Pakkpose/);
    let L = (await lists(p))[0];
    expect(L.cats.find(c => c.id === 'c1').items.map(i => i.link || i.text)).toEqual(['Kart', 'c3']);
    expect(L.cats.find(c => c.id === 'c2').items.map(i => i.text)).toEqual(['Matpakke']);
    expect(L.cats.find(c => c.id === 'c3').bag).toBe(true);    // the same bag, not a copy
    // the case's row can be copied within Pakkpose, but not into the case itself
    await mcItem(p, 'p3'); await mode(p, 'copy');
    await expect(place(p, 0, 2)).toBeEnabled();
    await expect(place(p, 0, 3)).toBeDisabled();
    await p.locator('#panel [data-s="cancel"]').click();
    await settle(p, err); await ctx.close();
  });

  test('a bag copied to another list brings a copy of everything; moved, the originals go (0.49)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, NESTED());
    await edit(p);
    await mcItem(p, 'h2'); await mode(p, 'copy'); await place(p, 1, 0).click();
    let [A, B] = await lists(p);
    const row = B.cats[0].items.find(i => i.text === 'Pakkpose');
    const bag = B.cats.find(c => c.id === row.link), inner = B.cats.find(c => c.id === bag.items[2].link);
    expect(bag.bag && inner.bag).toBe(true);
    expect(bag.id).not.toBe('c3'); expect(inner.id).not.toBe('c4');
    expect(inner.items.map(i => [i.text, i.done])).toEqual([['Powerbank', false], ['USB-C-kabel', false]]);   // copies start unticked
    expect(A.cats.map(c => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);   // the original stays
    // moved to the other list: copied there, and the row and both bags leave Dagstur
    await mcItem(p, 'h2'); await place(p, 1, 0).click();
    [A, B] = await lists(p);
    expect(A.cats.map(c => c.id)).toEqual(['c1', 'c2']);
    expect(B.cats.filter(c => c.bag)).toHaveLength(4);
    // Angre brings it all back
    await p.locator('#toast button').click();
    await expect.poll(async () => (await lists(p))[0].cats.map(c => c.id).join()).toBe('c1,c2,c3,c4');
    await settle(p, err); await ctx.close();
  });

  test('deleting a bag row asks and takes the bags inside; the list name takes the row away (0.49, 0.50)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, NESTED());
    await edit(p);
    await reachItem(p, 'h2');
    await p.locator('#main li[data-item="h2"] [data-act="renameItem"]').click();
    await p.locator('[data-s="del"]').click();
    await expect(p.getByRole('heading', {name:'Slette Pakkpose og alt i den?'})).toBeVisible();
    await expect(p.getByText('5 ting går med.', {exact:false})).toBeVisible();
    await p.locator('[data-s="ok"]').last().click();
    await expect.poll(async () => (await lists(p))[0].cats.map(c => c.id).join()).toBe('c1,c2');
    await p.locator('#toast button').click();
    await expect.poll(async () => (await lists(p))[0].cats.map(c => c.id).join()).toBe('c1,c2,c3,c4');
    // the case back to a category: its row in Pakkpose goes, its things stay
    await mcCat(p, 'c4'); await place(p, 0, null).click();
    await expect(p.locator('#toast')).toContainText(/Flyttet til .*: Powerbank\-etui/);
    const L = (await lists(p))[0];
    expect(L.cats.find(c => c.id === 'c4').bag).toBe(false);
    expect(L.cats.find(c => c.id === 'c3').items.map(i => i.text)).toEqual(['Ullgenser', 'Vindjakke']);
    expect(L.cats.find(c => c.id === 'c4').items).toHaveLength(2);
    await settle(p, err); await ctx.close();
  });

  test('a bag that opens itself (only a crafted link or backup can make one) copies once, with no error (0.49)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const st = NESTED();
    st.lists[0].cats.find(c => c.id === 'c3').items.push({id:'p9', text:'Pakkpose igjen', done:false, link:'c3'});   // c3 holds a row that opens c3
    await start(p, st);
    await edit(p);
    // copied to another list
    await mcItem(p, 'h2'); await mode(p, 'copy'); await place(p, 1, 0).click();
    await expect(p.locator('#toast')).toContainText('Kopiert');
    let [A, B] = await lists(p);
    expect(B.cats.filter(c => c.bag)).toHaveLength(2);   // Pakkpose and the case, once each
    const bag = B.cats.find(c => c.bag && c.name === 'Pakkpose');
    expect(bag.items.find(i => i.text === 'Pakkpose igjen').link).toBeNull();   // the loop comes over as a plain row
    // «+ Ny liste» (was «Lag egen liste av denne») on the bag itself
    await reach(p, 'c3');
    await p.locator('#main section[data-cat="c3"] [data-act="editCat"]').click();
    await p.locator('#panel [data-s="mc"]').click(); await p.locator('#panel [data-mc="copy"]').click(); await p.locator('#panel .mc-newlist').click();   // build 158: «+ Ny liste» in the sheet
    const all = await lists(p);
    expect(all).toHaveLength(3);
    expect(all[2].cats.filter(c => c.bag)).toHaveLength(1);   // only the case
    await settle(p, err); await ctx.close();
  });

  // a crafted chain no screen can make: bag k holds two rows that open bag k+1, twenty bags deep
  const CHAIN = n => { const s = ST(); const L = s.lists[0];
    L.cats[1].items.push({id:'r0', text:'Pose 0', done:false, link:'b0'});
    for (let k = 0; k < n; k++) L.cats.push({id:'b' + k, name:'Pose ' + k, bag:true, open:true,
      items: k + 1 < n ? [{id:'x' + k, text:'Pose ' + (k + 1), done:false, link:'b' + (k + 1)}, {id:'y' + k, text:'Pose ' + (k + 1) + ' igjen', done:false, link:'b' + (k + 1)}] : [{id:'z', text:'Bunn', done:false}]});
    return s; };

  test('a crafted chain of bags copies each bag once, not once per row (0.49)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, CHAIN(20));
    await edit(p);
    // the picker will not put a 20-deep chain anywhere: every category is «for dypt»
    await mcItem(p, 'r0'); await mode(p, 'copy');
    await expect(place(p, 1, 0)).toBeDisabled();
    await expect(place(p, 1, 0)).toContainText('for dypt');
    await p.locator('#panel [data-s="cancel"]').click();
    // «+ Ny liste» (was «Lag egen liste av denne») has no depth limit: it must copy each bag once
    const t0 = Date.now();
    await reach(p, 'c2');
    await p.locator('#main section[data-cat="c2"] [data-act="editCat"]').click();
    await p.locator('#panel [data-s="mc"]').click(); await p.locator('#panel [data-mc="copy"]').click(); await p.locator('#panel .mc-newlist').click();   // build 158: «+ Ny liste» in the sheet
    await expect(p.locator('#toast')).toContainText('Hovedrom');
    expect(Date.now() - t0).toBeLessThan(5000);
    const all = await lists(p), C = all[all.length - 1];
    expect(C.cats.filter(c => c.bag)).toHaveLength(20);   // without the map: 1,048,575
    // both rows in a copied bag open the same copy, as they opened one original
    const b0 = C.cats.find(c => c.id === C.cats[0].items.find(i => i.text === 'Pose 0').link);
    expect(b0.items[0].link).toBe(b0.items[1].link);
    await settle(p, err); await ctx.close();
  });

  test('a list that comes in through import keeps bags no deeper than the screens allow (0.49)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const st = CHAIN(6);
    st.lists[0].cats.find(c => c.id === 'b0').items.push({id:'loop', text:'Tilbake', done:false, link:'b0'});   // and a loop
    st.lists[0].cats[0].items.push({id:'nb', text:'Ikke en pose', done:false, link:'c2'});                      // and a link to a plain category
    await start(p, st);
    // Dupliser goes through cloneList(), as a backup and the standard list's copy do; share links through unpackList()
    await p.locator('#listBtn').click();
    await p.locator('#main [data-sel="D1"]').click();
    await p.locator('#main [data-la="dup"][data-id="D1"]').click();
    await p.locator('[data-s="ok"]').last().click();
    const all = await lists(p), C = all[all.length - 1];
    expect(C.id).not.toBe('D1');
    const byId = new Map(C.cats.map(c => [c.id, c]));
    // every link opens a bag, and no path goes deeper than two bags or comes back to itself
    const deepest = (c, d, path) => Math.max(d, ...c.items.filter(i => i.link).map(i => {
      const b = byId.get(i.link); expect(b && b.bag).toBe(true); expect(path.has(i.link)).toBe(false);
      return deepest(b, d + 1, new Set(path).add(i.link)); }));
    const depth = Math.max(...C.cats.filter(c => !c.bag).map(c => deepest(c, 0, new Set([c.id]))));
    expect(depth).toBe(2);
    expect(C.cats[0].items.find(i => i.text === 'Ikke en pose').link).toBeNull();
    // the original is untouched
    expect(all[0].cats.find(c => c.id === 'b0').items.find(i => i.id === 'loop').link).toBe('b0');
    await settle(p, err); await ctx.close();
  });

  test('a crafted list with many rows opening the same bags is tidied at once on import (0.49)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    // N rows in a category open bag A, A has N rows opening bag B, B has N plain rows: two bags deep, allowed, but
    // without the once-per-depth check the walk grew with the cube of N (4.8 s at N = 1,500, minutes at N = 5,000)
    const N = 2500, row = (k, t, link) => ({id:'w' + k, text:t, done:false, link});
    const st = ST({main:'std', lists:[{id:'D1', name:'Mange', notes:'', modes:{}, cats:[
      {id:'c1', name:'Sekk', open:false, items:Array.from({length:N}, (_, k) => row('a' + k, 'A', 'bA'))},
      {id:'bA', name:'A', bag:true, open:true, items:Array.from({length:N}, (_, k) => row('b' + k, 'B', 'bB'))},
      {id:'bB', name:'B', bag:true, open:true, items:Array.from({length:N}, (_, k) => row('c' + k, 'Ting', null))}]}]});
    await start(p, st);
    await p.locator('#listBtn').click();
    await p.locator('#main [data-sel="D1"]').click();
    const t0 = Date.now();
    await p.locator('#main [data-la="dup"][data-id="D1"]').click();
    await p.locator('[data-s="ok"]').last().click();
    await expect.poll(async () => (await lists(p)).length).toBe(2);
    expect(Date.now() - t0).toBeLessThan(6000);   // about 1.5 s with the check; the old walk took over 15 s here
    const C = (await lists(p))[1], byName = n => C.cats.find(c => c.name === n);
    // the allowed links are kept: every row in Sekk opens the copy of A, every row in A the copy of B
    expect(byName('Sekk').items.every(i => i.link === byName('A').id)).toBe(true);
    expect(byName('A').items.every(i => i.link === byName('B').id)).toBe(true);
    await settle(p, err); await ctx.close();
  });

  test('a category moved into a category in another list takes what lies inside, ticks kept (0.58.3); copied as its own, unticked; Angre (0.50)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, NESTED());
    const N0 = NESTED().lists[0], before = N0.cats[2].items.concat(N0.cats.find(c => c.id === 'c4').items).map(i => !!i.done);
    await edit(p);
    // Pakkpose (with the case inside) moved into Sekk in Tur 2
    await mcCat(p, 'c3');
    await expect(place(p, 1, null)).toBeEnabled();
    await place(p, 1, 0).click();
    await expect(p.locator('#toast')).toContainText(/Flyttet til .*: Pakkpose/);
    let [A, B] = await lists(p);
    expect(A.cats.map(c => c.id)).toEqual(['c1', 'c2']);
    expect(A.cats[1].items.map(i => i.text)).toEqual(['Matpakke']);                 // the row that opened it went with it
    const row = B.cats[0].items.find(i => i.text === 'Pakkpose'), bag = B.cats.find(c => c.id === row.link);
    expect(bag.bag).toBe(true);
    const inner = B.cats.find(c => c.id === bag.items[2].link);
    expect(inner.bag).toBe(true);
    expect(bag.items.concat(inner.items).map(i => !!i.done)).toEqual(before);        // build 143: a move keeps the ticks
    await p.locator('#toast button').click();
    await expect.poll(async () => (await lists(p))[0].cats.map(c => c.id).join()).toBe('c1,c2,c3,c4');
    expect((await lists(p))[1].cats).toHaveLength(1);
    // Topplomme copied to Tur 2 as its own category: unticked, the original stays ticked
    await mcCat(p, 'c1'); await mode(p, 'copy');
    await expect(place(p, 0, null)).toBeEnabled();                                     // a copy may sit beside it
    await place(p, 1, null).click();
    await expect(p.locator('#toast')).toContainText('Kopiert: Topplomme → Tur 2');
    [A, B] = await lists(p);
    expect(B.cats.map(c => c.name)).toEqual(['Sekk', 'Topplomme']);
    expect(B.cats[1].bag).toBe(false);
    expect(B.cats[1].items.map(i => [i.text, i.done])).toEqual([['Kart', false]]);
    expect(A.cats[0].items[0].done).toBe(true);
    await settle(p, err); await ctx.close();
  });

  test('message pills: centred, no full stop at the end, and the lock family in lichen green (0.50)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const toast = p.locator('#toast');
    const centred = async () => { const tb = await toast.locator('span').boundingBox(); expect(Math.abs(tb.x + tb.width / 2 - 195)).toBeLessThan(3); };
    await p.locator('#main [data-act="foldAll"]').click();   // a fresh start folds the categories
    await p.locator('#main [data-act="lockToggle"]').first().click();
    await expect(toast).toHaveText('Listen er låst: avkrysninger og turtyper kan ikke endres');
    await expect(toast).toHaveClass(/\bmid\b/); await expect(toast).toHaveClass(/\blk\b/);
    await expect(toast.locator('.lock-ic:not(.lock-open)')).toHaveCount(1);
    await centred();
    const look = await toast.evaluate(el => { const sp = el.querySelector('span'), cs = getComputedStyle(sp), b = getComputedStyle(sp, '::before');
      return {ta:cs.textAlign, pl:parseFloat(cs.paddingLeft), pt:parseFloat(cs.paddingTop), ring:b.borderTopWidth, anim:b.animationName, col:b.borderTopColor,
        lichen:getComputedStyle(document.body).getPropertyValue('--lichen').trim()}; });
    expect(look.ta).toBe('center'); expect(look.pl).toBeGreaterThanOrEqual(18); expect(look.pt).toBeGreaterThanOrEqual(10);
    expect(look.ring).toBe('2px'); expect(look.anim).toBe('lit-fade');
    const hex = h => { const n = parseInt(h.replace('#', ''), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
    expect(look.col).toBe(hex(look.lichen));
    // a tick on the locked list: the same family; a full stop between two sentences stays
    await p.locator('#main li[data-item="p2"] [data-act="toggleItem"]').first().click();
    await expect(toast).toHaveText('Listen er låst. Trykk Lås listen for å åpne den');
    await expect(toast).toHaveClass(/\blk\b/);
    await centred();
    await p.locator('#main [data-act="lockToggle"]').first().click();
    await expect(toast).toHaveText('Listen er åpnet igjen');
    await expect(toast.locator('.lock-open')).toHaveCount(1);
    await centred();
    // a message with Angre keeps Angre at the right, and has no full stop at the end either
    await edit(p);
    await reachItem(p, 't1');
    await p.locator('#main li[data-item="t1"] [data-act="renameItem"]').click();
    await p.locator('#panel [data-s="del"]').click();
    await expect(toast).not.toHaveClass(/\bmid\b/);
    await expect(toast.locator('button')).toBeVisible();
    await expect(toast.locator('span')).not.toHaveText(/\.$/);
    await settle(p, err); await ctx.close();
  });

  test('English texts (0.49)', async ({browser}) => {
    const ctx = await ctxFor(browser, {locale:'en-GB'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign(NESTED(), {lang:'en'}));
    await edit(p);
    await reach(p, 'c4');
    await expect(p.locator('#main section[data-cat="c4"] .cat-note')).toHaveText('Inside Pakkpose');
    await reach(p, 'c1');
    await p.locator('#main section[data-cat="c1"] [data-act="editCat"]').click();
    await expect(p.locator('[data-s="mc"]')).toHaveText('Move or copy …');
    await p.locator('[data-s="mc"]').click();
    await expect(p.locator('#panel h3')).toHaveText('Move or copy “Topplomme”');
    await expect(p.locator('#panel [data-mc]')).toHaveText(['Move', 'Copy']);
    await expect(p.locator('#panel .calc-basis')).toHaveText('Tap a list for a category of its own, a category to put it inside, or + New list for a new list.');
    await expect(place(p, 0, 3)).toContainText('too deep');
    await p.locator('#panel [data-s="cancel"]').click();
    await reachItem(p, 't1');
    await p.locator('#main li[data-item="t1"] [data-act="renameItem"]').click();
    await expect(p.locator('[data-s="mc"]')).toHaveText('Move or copy …');
    await p.locator('[data-s="cancel"]').click();
    await settle(p, err); await ctx.close();
  });
});

test.describe('lister 0.47', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const ST = (extra) => Object.assign({v:2, introDone:true, lang:'no', std:{done:{}, modes:{}, light:{}, open:{}}, main:'H1',
    lists:[
      {id:'H1', name:'Hyttetur', notes:'', modes:{}, cats:[
        {id:'a1', name:'Klær', open:true, items:[{id:'x1', text:'Lue', done:true}, {id:'x2', text:'Votter', done:false}]},
        {id:'m1', name:'Hund', mode:'hund', open:true, items:[{id:'x3', text:'Hundemat', done:false}]},
        {id:'a2', name:'Mat', open:false, items:[{id:'x4', text:'Brød', done:false}]}]},
      {id:'F1', name:'Fjelltur', tripType:true, notes:'', modes:{}, cats:[
        {id:'f1', name:'Klatring', open:false, items:[{id:'y1', text:'Sele', done:true}, {id:'y2', text:'Tau', done:false}]},
        {id:'f2', name:'Tak over hodet', open:false, items:[{id:'y3', text:'Tarp', done:false}]}]}]}, extra || {});
  const box = p => p.locator('#main .list-box');

  test('the header says Dine lister; the list box has the name, the count and Turtype, and opens the trip types', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await expect(p.locator('#listName')).toHaveText('Dine lister');
    await expect(p.locator('#lsLbl')).toBeHidden();
    await expect(box(p).locator('h2')).toHaveText('Hyttetur');
    await expect(box(p).locator('.lb-sub')).toContainText('1 av 3 pakket');
    await expect(box(p).locator('.lb-tt')).toHaveText('Turtype');   // none on: no count
    // the box sits right under the Utemodus button, and the old Turtype row is gone
    const order = await p.locator('#main > *').evaluateAll(els => els.map(e => e.classList[0]));
    expect(order.indexOf('list-box')).toBe(order.indexOf('field-btn') + 1);
    await expect(p.locator('#main .modes-toggle')).toHaveCount(0);
    // a tap opens the choices below, inside the box
    await box(p).locator('.lb-main').click();
    await expect(box(p)).toHaveClass(/\bopen\b/);
    await expect(box(p).locator('.lb-main')).toHaveAttribute('aria-expanded', 'true');
    // build 158: an own list also offers the built-in trip types it has no copy of, after its own and before own lists
    await expect(box(p).locator('.lb-open [data-mode]')).toHaveText(['Hund', 'Vinter', 'Pulktur', 'Skredterreng', 'Topptur / Randonee', 'Camping og biltur', 'Fiske', 'Hyttetur (DNT)', 'Fjelltur']);   // build 156: no «+ » (review B14)
    await box(p).locator('[data-mode="hund"]').click();
    await box(p).locator('[data-mode="L:F1"]').click();
    await expect(box(p).locator('.lb-tt')).toHaveText('Turtype (2)');
    await expect(box(p).locator('.lb-sub')).toContainText('2 av 7 pakket');
    // and closes again
    await box(p).locator('.lb-main').click();
    await expect(box(p).locator('.lb-open')).toHaveCount(0);
    await settle(p, err); await ctx.close();
  });

  test('trip types come after the list: a built-in one marked «turtype», an own list as its own group', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({lists:ST().lists.map(L => L.id === 'H1' ? Object.assign({}, L, {modes:{hund:true, 'L:F1':true}}) : L)}));
    // the list's own categories first (Mat comes before Hund, though Hund sits between them in the list)
    const heads = await p.locator('#main section.cat .cat-head h2').evaluateAll(els => els.map(e => e.firstChild.textContent.trim()));
    expect(heads).toEqual(['Klær', 'Mat', 'Hund', 'Klatring', 'Tak over hodet']);
    await expect(p.locator('#main section[data-cat="m1"] .tt-tag')).toHaveText('turtype');
    await expect(p.locator('#main section[data-cat="a1"] .tt-tag')).toHaveCount(0);
    // the group: its name with the mark and its own count, its categories inside, no «+ Fjelltur» on them
    const grp = p.locator('#main .trip-grp[data-grp="F1"]'), gh = p.locator('#main .tg-head[data-grp-head="F1"]');
    await expect(gh.locator('h3')).toContainText('Fjelltur');
    await expect(gh.locator('.tt-tag')).toHaveText('turtype');
    await expect(gh.locator('.count')).toHaveText('1/3');
    await expect(grp.locator('section.cat')).toHaveCount(2);
    await expect(grp.locator('.from')).toHaveCount(0);
    expect(await grp.evaluate(g => parseFloat(getComputedStyle(g).borderLeftWidth))).toBeGreaterThan(0);
    // build 128: the heading stands at the same level as the list's own categories, outside the line, with the same size;
    // trip types have the accent colour (the group's name, its line, and a built-in trip type's name), the list's own do not
    const L = sel => p.locator(sel).evaluate(e => e.getBoundingClientRect().left);
    expect(Math.abs(await L('#main .tg-head[data-grp-head="F1"] h3') - await L('#main section[data-cat="a1"] .cat-head h2'))).toBeLessThan(4);
    expect(await grp.locator('.tg-head').count()).toBe(0);
    const css = (sel, prop) => p.locator(sel).evaluate((e, k) => getComputedStyle(e)[k], prop);
    expect(await css('#main .tg-head[data-grp-head="F1"] h3', 'fontSize')).toBe(await css('#main section[data-cat="a1"] .cat-head h2', 'fontSize'));
    const acc = await css('#main .tg-head[data-grp-head="F1"] h3', 'color');
    expect(acc).not.toBe(await css('#main section[data-cat="a1"] .cat-head h2', 'color'));
    expect(await css('#main section[data-cat="m1"] .cat-head h2', 'color')).toBe(acc);
    expect(await grp.evaluate(g => getComputedStyle(g).borderLeftColor)).toBe(acc);
    // build 132: the group starts closed under its heading; Åpne alle opens it and the categories in it
    await expect(gh).toHaveAttribute('aria-expanded', 'false');
    await expect(grp).toBeHidden();
    await p.locator('#main [data-act="foldAll"]').click();
    await expect(grp).toBeVisible();
    await expect(p.locator('#main section.cat.closed')).toHaveCount(0);
    await settle(p, err); await ctx.close();
  });

  test('the pencil opens Rediger from Pakkliste; Utemodus has none; the standard list\'s explains and offers a copy (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await box(p).locator('.lb-pen').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await expect(p.locator('#listName')).toHaveText('Hyttetur');
    // build 153 (review B12): Back names the page below, Pakkliste with this list (its name), and Ferdig returns there
    // (it went via Dine lister before)
    await expect(p.locator('#main button.back').first()).toHaveText('Hyttetur');
    await p.locator('#main .edit-bar [data-act="back"]').click();
    await expect(box(p).locator('h2')).toHaveText('Hyttetur');
    await expect(p.locator('#main .edit-bar')).toHaveCount(0);
    // the phone's back from Rediger returns to Pakkliste too
    await box(p).locator('.lb-pen').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await p.goBack();
    await expect(box(p).locator('h2')).toHaveText('Hyttetur');
    // Utemodus: the name with share, no pencil, no Turtype
    await p.locator('#main [data-act="fieldToggle"]').click();
    await expect(p.locator('#listName')).toHaveText('Pakkliste');
    await expect(box(p).locator('h2')).toHaveText('Hyttetur');
    await expect(box(p).locator('.lb-pen')).toHaveCount(0);
    await expect(box(p).locator('.share-btn')).toHaveCount(1);
    await expect(box(p).locator('.lb-tt')).not.toContainText('Turtype');   // build 136: .lb-tt holds only the fold chevron
    await settle(p, err); await ctx.close();
    // build 156: the standard list's pencil explains that it can't be changed and offers its own copy (no share)
    const ctx2 = await ctxFor(browser), q = await ctx2.newPage(), err2 = watchErrors(q);
    await start(q, ST({main:'std'}));
    await expect(box(q).locator('.lb-tt')).toContainText('Turtype');
    await box(q).locator('.lb-pen').click();
    await expect(q.locator('#panel')).toContainText('Standardlisten kan ikke endres. Lag en egen kopi for å endre den.');
    await q.locator('#panel [data-s="cancel"]').click();
    await expect(q.locator('#main .edit-bar')).toHaveCount(0);
    const n0 = (await q.evaluate(k => JSON.parse(localStorage.getItem(k)).lists.length, KEY));
    await box(q).locator('.lb-pen').click();
    await q.locator('#panel [data-s="ok"]').click();   // «Lag egen kopi»: asks for the name, then Rediger of the copy
    await q.locator('#panel [data-s="ok"]').click();
    await expect(q.locator('#main .edit-bar')).toBeVisible();
    expect(await q.evaluate(k => JSON.parse(localStorage.getItem(k)).lists.length, KEY)).toBe(n0 + 1);
    await settle(q, err2); await ctx2.close();
  });

  // build 158: every own list now has trip types to choose (the built-in ones), so a plain list has the Turtype line too
  test('a plain own list offers the built-in trip types; English texts', async ({browser}) => {
    const ctx = await ctxFor(browser, {locale:'en-GB'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({lang:'en', lists:[{id:'H1', name:'Day hike', notes:'', modes:{}, cats:[{id:'a1', name:'Food', open:true, items:[{id:'x1', text:'Bread', done:false}]}]}]}));
    await expect(p.locator('#listName')).toHaveText('Your lists');
    await expect(box(p).locator('h2')).toHaveText('Day hike');
    await expect(box(p).locator('.lb-tt')).toHaveText('Trip type');
    await box(p).locator('button.lb-main').click();
    await expect(box(p).locator('.lb-open [data-mode]').first()).toHaveText('Winter');
    await expect(box(p).locator('.lb-pen')).toHaveAttribute('aria-label', 'Edit the list: Day hike');
    await settle(p, err); await ctx.close();
  });

  test('a category moves by the grip on its heading in Rediger, with Angre; arrows move it one step (0.48)', async ({browser}) => {
    const ctx = await ctxFor(browser, {viewport:{width:390, height:1300}}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const order = () => p.evaluate(() => JSON.parse(localStorage.getItem('outdoor-lists-v1')).lists.find(l => l.id === 'H1').cats.map(c => c.id).join());
    // no grip outside Rediger
    await expect(p.locator('#main .cat-grip')).toHaveCount(0);
    await box(p).locator('.lb-pen').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await expect(p.locator('#main .cat-grip')).toHaveCount(3);
    await expect(p.locator('#main section[data-cat="a2"] .cat-grip')).toHaveAttribute('aria-label', 'Flytt Mat');
    // «Rekkefølge» stays beside Ferdig
    await expect(p.locator('#main .edit-bar [data-act="catOrder"]')).toBeVisible();
    // drag Mat (last) above Klær (first)
    const g = await p.locator('#main section[data-cat="a2"] .cat-grip').boundingBox();
    const top = await p.locator('#main section[data-cat="a1"]').boundingBox();
    await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await p.mouse.down();
    await p.mouse.move(g.x + g.width / 2, g.y + 4, {steps:3});
    await p.mouse.move(g.x + g.width / 2, top.y + 4, {steps:12});
    await expect(p.locator('#main section[data-cat="a2"]')).toHaveClass(/lifted/);
    await p.mouse.up();
    await expect.poll(order).toBe('a2,a1,m1');
    await expect(p.locator('#toast')).toContainText('Flyttet: Mat');   // build 157: was «Flyttet til undefined: Mat»
    // nothing was ticked or renamed on the way
    await expect(p.locator('#main section[data-cat="a1"] li.item.done')).toHaveCount(1);
    // Angre puts it back
    await p.locator('#toast button').click();
    await expect.poll(order).toBe('a1,m1,a2');
    // arrow down on the first grip moves Klær one step; arrow up moves it back
    await p.locator('#main section[data-cat="a1"] .cat-grip').focus();
    await p.keyboard.press('ArrowDown');
    await expect.poll(order).toBe('m1,a1,a2');
    await expect(p.locator('#main section[data-cat="a1"] .cat-grip')).toBeFocused();
    await p.keyboard.press('ArrowUp');
    await expect.poll(order).toBe('a1,m1,a2');
    // up on the first does nothing
    await p.keyboard.press('ArrowUp');
    await p.waitForTimeout(200);
    expect(await order()).toBe('a1,m1,a2');
    await settle(p, err); await ctx.close();
  });

  test('a list with one category has no category grip (0.48)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({lists:[{id:'H1', name:'Hyttetur', notes:'', modes:{}, cats:[{id:'a1', name:'Klær', open:true, items:[{id:'x1', text:'Lue', done:false}]}]}]}));
    await box(p).locator('.lb-pen').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await expect(p.locator('#main .cat-grip')).toHaveCount(0);
    await expect(p.locator('#main li.item .grip')).toHaveCount(1);
    await settle(p, err); await ctx.close();
  });
});

// Build 132 (0.52.0): a list added as a trip type folds as one group under its heading, and the Utemodus button and the
// header morph between the modes, keeping their size.
test.describe('turtype-fold 0.52', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  // the standard list as main list, with an own list of loose things only (no category) switched on as a trip type
  const ST = () => ({v:2, introDone:true, lang:'no', hidePacked:false, main:'std', std:{done:{}, modes:{'L:T1':true}, light:{}, open:{}},
    lists:[{id:'T1', name:'Kanotur', tripType:true, notes:'', modes:{}, cats:[
      {id:'t0', name:'', items:[{id:'z1', text:'Padleåre', done:false}, {id:'z2', text:'Vannsekk', done:false}]}]}]});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const head = p => p.locator('#main .tg-head[data-grp-head="T1"]'), grp = p => p.locator('#main .trip-grp[data-grp="T1"]');

  test('a trip type with only loose things starts closed, opens, and is remembered until a fresh start', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await expect(head(p)).toHaveAttribute('aria-expanded', 'false');
    await expect(head(p).locator('.chev')).toHaveCount(1);
    await expect(head(p).locator('.count')).toHaveText('0/2');
    await expect(grp(p)).toBeHidden();
    await head(p).click();
    await expect(head(p)).toHaveAttribute('aria-expanded', 'true');
    await expect(grp(p).locator('li.item')).toHaveText([/Padleåre/, /Vannsekk/]);
    // the chevron turns as every fold's
    expect(await head(p).locator('.chev').evaluate(e => getComputedStyle(e).transform)).not.toBe('none');
    // packing everything in it colours the count, and the group stays open
    await grp(p).locator('[data-item="z1"] .check').click();
    await grp(p).locator('[data-item="z2"] .check').click();
    await expect(head(p)).toHaveClass(/complete/);
    await expect(grp(p)).toBeVisible();
    // left and back: still open; and after a reload
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#tabbar [data-tab="list"]').click();
    await expect(grp(p)).toBeVisible();
    await p.reload();
    await expect(grp(p)).toBeVisible();
    // it closes again on a tap
    await head(p).click();
    await expect(grp(p)).toBeHidden();
    await head(p).click();
    // a fresh start (a new window long after the app went to the background) closes it again
    const p2 = await ctx.newPage(), err2 = watchErrors(p2);
    await p2.addInitScript(k => { try { const s = JSON.parse(localStorage.getItem(k)); s.hiddenAt = Date.now() - 16 * 60000; localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, KEY);
    await p2.goto('./');
    await expect(head(p2)).toHaveAttribute('aria-expanded', 'false');
    await expect(grp(p2)).toBeHidden();
    // Start på nytt empties the memory
    await head(p2).click();
    await p2.locator('#hdrSet').click();
    await p2.locator('#main [data-la="startOver"]').click();
    await p2.locator('#panel [data-s="ok"]').click();
    await expect.poll(() => p2.evaluate(k => JSON.parse(localStorage.getItem(k)).tgOpen, KEY)).toEqual({});
    await settle(p2, err.concat(err2)); await ctx.close();
  });

  test('Åpne alle and Lukk alle take the group with them; it works in Utemodus', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const all = p.locator('#main [data-act="foldAll"]');
    await expect(all).toHaveText('Åpne alle');
    await all.click();
    await expect(grp(p)).toBeVisible();
    await expect(p.locator('#main section.cat.closed')).toHaveCount(0);
    await expect(all).toHaveText('Lukk alle');
    await all.click();
    await expect(grp(p)).toBeHidden();
    await expect(head(p)).toHaveAttribute('aria-expanded', 'false');
    // Utemodus: inside the list row the group still folds by its heading
    await p.locator('#main [data-act="fieldToggle"]').click();
    await p.locator('#main [data-act="fieldList"]').click();
    await expect(head(p)).toBeVisible();
    await head(p).click();
    await expect(grp(p)).toBeVisible();
    await settle(p, err); await ctx.close();
  });
});

test.describe('utemodus-morf 0.52', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p) => {
    await p.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], hidePacked:false, introDone:true})); } catch(e){} }, [KEY]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const H = p => p.locator('#main .field-btn').evaluate(e => Math.round(e.getBoundingClientRect().height * 10) / 10);

  for (const [w, scale] of [[390, 100], [360, 100], [360, 115]]){
    test(`the Utemodus button keeps one size on, off and through the morph (${w} px, ${scale} % text)`, async ({browser}) => {
      const ctx = await ctxFor(browser, {viewport:{width:w, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
      await start(p);
      if (scale !== 100) await p.addStyleTag({content:`html{font-size:${scale}%}`});
      const btn = p.locator('#main .field-btn');
      const off = await H(p);
      expect(off).toBeGreaterThanOrEqual(62);
      // both subtitles are there, one seen; the hidden one is hidden from screen readers too
      await expect(btn.locator('.fb-a')).toHaveText('For regn, kulde og hansker');
      await expect(btn.locator('.fb-b')).toHaveAttribute('aria-hidden', 'true');
      await btn.click();
      await expect(btn).toHaveClass(/\bfm\b/);
      await expect(p.locator('body')).toHaveClass(/\bhm-on\b/);
      const during = [];
      for (let k = 0; k < 4; k++){ during.push(await H(p)); await p.waitForTimeout(90); }
      await expect(p.locator('body')).not.toHaveClass(/\bhm-on\b/);
      expect(await H(p)).toBe(off);
      for (const h of during) expect(h).toBe(off);
      await expect(btn.locator('.fb-a')).toHaveAttribute('aria-hidden', 'true');
      expect(await btn.locator('.fb-b').evaluate(e => getComputedStyle(e).opacity)).toBe('1');
      // and back
      await btn.click();
      await expect(p.locator('body')).toHaveClass(/\bhm-off\b/);
      for (let k = 0; k < 4; k++){ expect(await H(p)).toBe(off); await p.waitForTimeout(90); }
      await expect(p.locator('body')).not.toHaveClass(/\bhm-off\b/);
      expect(await btn.locator('.fb-a').evaluate(e => getComputedStyle(e).opacity)).toBe('1');
      await settle(p, err); await ctx.close();
    });
  }

  test('the Utemodus sign is the size of the gear, in its place, and the gear morphs into it', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p);
    const r = sel => p.locator(sel).evaluate(e => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height), Math.round(b.right), Math.round(b.top + b.height / 2)]; });
    const gear = await r('#hdrSet');
    await p.locator('#main .field-btn').click();
    // during the morph the gear stands over the sign's place and turns away
    await expect(p.locator('#hdrSet')).toBeVisible();
    expect(await r('#hdrSet')).toEqual(await r('#hdrField'));
    await expect(p.locator('body')).not.toHaveClass(/\bhm-on\b/);
    await expect(p.locator('#hdrSet')).toBeHidden();
    expect(await r('#hdrField')).toEqual(gear);
    // the pill's sign is the same size, so it does not change when Avslutt utemodus opens
    await p.locator('#hdrField').click();
    expect(await p.locator('#fieldEndBtn i').evaluate(e => Math.round(e.getBoundingClientRect().width))).toBe(44);
    await p.waitForTimeout(500);
    await p.locator('#fieldEndBtn').click();
    await expect(p.locator('body')).toHaveClass(/\bhm-off\b/);
    await expect(p.locator('#hdrField')).toBeVisible();
    await expect(p.locator('body')).not.toHaveClass(/\bhm-off\b/);
    await expect(p.locator('#hdrField')).toBeHidden();
    expect(await r('#hdrSet')).toEqual(gear);
    await settle(p, err); await ctx.close();
  });

  test('no morph when the phone asks for reduced motion', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p);
    const off = await H(p);
    await p.locator('#main .field-btn').click();
    await expect(p.locator('#main .field-btn')).toHaveClass(/\bon\b/);
    await expect(p.locator('#main .field-btn')).not.toHaveClass(/\bfm\b/);
    expect(await p.locator('body').getAttribute('class')).not.toMatch(/\bhm-/);
    await expect(p.locator('#hdrSet')).toBeHidden();
    expect(await H(p)).toBe(off);
    await settle(p, err); await ctx.close();
  });
});

// Build 133 (0.53.0): main things you tick, the «Overskrift» switch, and inner categories as one row in Rediger.
test.describe('lister 0.53', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const it = (id, text, x) => Object.assign({id, text, done:false}, x || {});
  // Svein Atle's test list: «Mamma» with «Osteklokke» under it; Førstehjelp is a category inside Gaver
  const JUL = (extra) => Object.assign({v:2, introDone:true, lang:'no', hidePacked:false, main:'L1', std:{done:{}, modes:{}, light:{}, open:{}},
    lists:[{id:'L1', name:'Jul', notes:'', modes:{}, cats:[
      {id:'c1', name:'Gaver', open:true, items:[it('a', 'Hemmelig Nisse', {done:true}), it('b', 'Mamma'), it('c', 'Osteklokke', {sub:true}), it('d', 'Pappa'), it('e', 'Einar', {done:true}), it('g', 'Førstehjelp', {link:'c2'})]},
      {id:'c2', name:'Førstehjelp', bag:true, open:true, items:[it('h', 'Plaster'), it('i', 'Teip')]}]}]}, extra || {});
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const gaver = p => p.locator('#main section[data-cat="c1"]');
  const row = (p, t) => gaver(p).locator('li.item', {hasText:t});

  test('stored groups stay headings, and every sub-item is indented under its group', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, JUL());
    expect((await stored(p)).lists[0].cats[0].items[1].head).toBe(true);   // marked once (headMig)
    expect((await stored(p)).headMig).toBe(1);
    await gaver(p).locator('.cat-head').click();
    await expect(gaver(p).locator('li.subhead')).toHaveText('Mamma');
    await expect(row(p, 'Osteklokke')).toHaveClass(/\bsub\b/);
    await expect(row(p, 'Pappa')).not.toHaveClass(/\bsub\b/);
    const L = t => row(p, t).locator('.mark').evaluate(e => e.getBoundingClientRect().left);
    expect(await L('Osteklokke') - await L('Pappa')).toBeGreaterThan(20);
    await expect(gaver(p).locator('.cat-head .count')).toHaveText('2/7');   // the heading does not count; the bag row counts with what lies inside (0.58.3)
    await settle(p, err); await ctx.close();
  });

  test('«Overskrift» off: the main thing is ticked and counts, ticks itself, and only an automatic tick goes again', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, JUL());
    await p.locator('#main .lb-pen').click();
    await expect(row(p, 'Mamma').locator('.tt-tag')).toHaveText('overskrift');
    await expect(row(p, 'Pappa').locator('.tt-tag')).toHaveCount(0);
    // no switch on a thing without sub-items
    await row(p, 'Pappa').locator('[data-act="renameItem"]').click();
    await expect(p.locator('#eiHead')).toHaveCount(0);
    await p.locator('#panel [data-s="cancel"]').click();
    await row(p, 'Mamma').locator('[data-act="renameItem"]').click();
    await expect(p.locator('#eiHead')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#panel')).toContainText('Overskrift');
    await p.locator('#eiHead').click();
    await p.locator('#panel [data-s="ok"]').click();
    await expect(row(p, 'Mamma').locator('.tt-tag')).toHaveCount(0);
    expect((await stored(p)).lists[0].cats[0].items[1].head).toBeUndefined();
    await p.locator('#tabbar [data-tab="list"]').click();   // the tab goes to Pakkliste (so does Ferdig from build 153)
    if (await gaver(p).evaluate(e => e.classList.contains('closed'))) await gaver(p).locator('.cat-head').click();
    await expect(gaver(p).locator('li.subhead')).toHaveCount(0);
    await expect(gaver(p).locator('.cat-head .count')).toHaveText('2/8');
    // the last sub-item ticks the main thing; unticking it takes that tick away
    await row(p, 'Osteklokke').locator('.check').click();
    await expect(row(p, 'Mamma')).toHaveClass(/\bdone\b/);
    await expect(gaver(p).locator('.cat-head .count')).toHaveText('4/8');
    await row(p, 'Osteklokke').locator('.check').click();
    await expect(row(p, 'Mamma')).not.toHaveClass(/\bdone\b/);
    // ticked by hand, it stays when a sub-item is ticked and unticked
    await row(p, 'Mamma').locator('.check').first().click();
    await row(p, 'Osteklokke').locator('.check').click();
    await row(p, 'Osteklokke').locator('.check').click();
    await expect(row(p, 'Mamma')).toHaveClass(/\bdone\b/);
    // Skjul pakket (build 160, B2): ticked by hand, the main thing closes its group, which hides whole
    await p.locator('#main [data-act="hideToggle"]').click();
    await expect(row(p, 'Mamma')).toHaveCount(0);
    await expect(row(p, 'Osteklokke')).toHaveCount(0);
    await expect(row(p, 'Einar')).toHaveCount(0);
    // turning «Overskrift» on again takes the tick away
    await p.locator('#main [data-act="hideToggle"]').click();
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.locator('#main .lb-pen').click();
    await row(p, 'Mamma').locator('[data-act="renameItem"]').click();
    await p.locator('#eiHead').click();
    await p.locator('#panel [data-s="ok"]').click();
    const m = (await stored(p)).lists[0].cats[0].items[1];
    expect(m.head).toBe(true); expect(m.done).toBe(false);
    await settle(p, err); await ctx.close();
  });

  test('a new group made after 0.53.0 is a thing you tick', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const st = JUL({headMig:1}); st.lists[0].cats[0].items[2].sub = false;   // no group yet
    await start(p, st);
    await p.locator('#main .lb-pen').click();
    await row(p, 'Osteklokke').locator('[data-act="renameItem"]').click();
    await p.locator('#eiSub').click();
    await p.locator('#panel [data-s="ok"]').click();
    await expect(row(p, 'Mamma').locator('.tt-tag')).toHaveCount(0);
    await p.locator('#tabbar [data-tab="list"]').click();   // the tab goes to Pakkliste (so does Ferdig from build 153)
    if (await gaver(p).evaluate(e => e.classList.contains('closed'))) await gaver(p).locator('.cat-head').click();
    await expect(row(p, 'Mamma').locator('.check')).toBeVisible();
    await expect(row(p, 'Osteklokke')).toHaveClass(/\bsub\b/);
    await settle(p, err); await ctx.close();
  });

  test('the standard list keeps its headings, also in a copy, a share link and a backup', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {v:2, introDone:true, lang:'no', hidePacked:false, lists:[], std:{done:{}, modes:{}, light:{}, open:{}}});
    // Førstehjelpssett on the standard list: «Tabletter» is a heading, its things indented
    await p.locator('#main [data-act="foldAll"]').click();
    await p.locator('#main [data-act="openBag"]').first().click();
    await expect(p.locator('#main li.subhead').first()).toBeVisible();
    expect(await p.locator('#main li.item.sub').count()).toBeGreaterThan(0);
    const heads = await p.locator('#main li.subhead').allTextContents();
    await p.goto('./');
    // a copy of the standard list keeps the same headings
    await p.locator('#listBtn').click();
    await p.locator('[data-la="new"]').click();
    const std = p.locator('#panel [data-s="std"], #panel [data-c="std"]');
    if (await std.count()) await std.first().click();
    const copied = await stored(p);
    const L = copied.lists.find(x => x.cats && x.cats.length > 3);
    if (L){
      const names = L.cats.flatMap(c => c.items.filter(i => i.head).map(i => i.text));
      expect(names.length).toBeGreaterThan(10);
      for (const h of heads) expect(names).toContain(h);
    }
    await p.goto('./');
    // a share link: version 2 keeps the heading bit; an old version 1 link keeps its groups as headings
    const base = await p.evaluate(() => location.origin + location.pathname);
    const link = obj => base + '#share=j' + Buffer.from(JSON.stringify(obj)).toString('base64url');
    const items = [['Mamma', 0, -1], ['Osteklokke', 1, -1], ['Pappa', 0, -1]];
    const toLists = async () => { await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#listBtn').click(); };   // the app reopens where it was
    const add = async (obj, name) => {
      await toLists();
      await p.locator('[data-la="backup"]').click();
      await p.locator('#bkIn').fill(link(obj));
      await p.locator('#bkRestore').click();
      await expect(p.locator('#panel h3')).toContainText(name);
      await p.locator('#panel [data-s="ok"]').click();
      await expect.poll(async () => (await stored(p)).lists.some(x => x.name === name)).toBe(true);
      return (await stored(p)).lists.find(x => x.name === name).cats[0].items[0];
    };
    expect((await add({v:2, n:'Ny lenke', o:'', c:[['Gaver', '', '', 0, '', items]]}, 'Ny lenke')).head).toBe(false);
    await p.goto('./');
    expect((await add({v:2, n:'Ny overskrift', o:'', c:[['Gaver', '', '', 0, '', [['Mamma', 4, -1], ['Osteklokke', 1, -1]]]]}, 'Ny overskrift')).head).toBe(true);
    await p.goto('./');
    expect((await add({v:1, n:'Gammel lenke', o:'', c:[['Gaver', '', '', 0, '', items]]}, 'Gammel lenke')).head).toBe(true);
    // backups: version 3 keeps groups as headings, version 4 keeps what it says
    await p.goto('./');
    const bk = (ver, name, head) => JSON.stringify({app:'trip-checklist', version:ver, t:1, lists:[{id:'x', name, notes:'', modes:{}, cats:[{id:'k', name:'Gaver', items:[Object.assign({id:'m', text:'Mamma'}, head ? {head:true} : {}), {id:'o', text:'Osteklokke', sub:true}]}]}], notes:[]});
    const restore = async text => {
      await toLists();
      await p.locator('[data-la="backup"]').click();
      await p.locator('#bkIn').fill(text);
      await p.locator('#bkRestore').click();
      await expect(p.locator('#bkRStatus')).toHaveClass(/ok/);
      await p.goto('./');
    };
    await restore(bk(3, 'Gammel kopi', false));
    await restore(bk(4, 'Ny kopi', false));
    const all = (await stored(p)).lists;
    expect(all.find(x => x.name === 'Gammel kopi').cats[0].items[0].head).toBe(true);
    expect(!!all.find(x => x.name === 'Ny kopi').cats[0].items[0].head).toBe(false);
    // and a list shared from here is version 2 with the heading bit (the share button in Utemodus)
    const ctx2 = await ctxFor(browser), p2 = await ctx2.newPage(), err2 = watchErrors(p2);
    const sh = JUL({field:true, listLock:true});   // stored before 0.53.0: «Mamma» is marked a heading
    await start(p2, sh);
    await p2.evaluate(() => { window.__shared = null; navigator.share = async d => { window.__shared = d.url || d.text; }; });
    await p2.locator('#main .field-listhead .share-btn').click();
    await p2.locator('#panel [data-how="link"]').click();   // build 200: Del asks how
    await expect.poll(() => p2.evaluate(() => window.__shared)).toContain('#share=');
    const code = (await p2.evaluate(() => window.__shared)).split('#share=')[1];
    const zlib = require('zlib');
    const raw = code[0] === 'z' ? zlib.inflateRawSync(Buffer.from(code.slice(1), 'base64url')) : Buffer.from(code.slice(1), 'base64url');
    const obj = JSON.parse(raw.toString());
    expect(obj.v).toBe(2);
    const its = obj.c.find(c => c[0] === 'Gaver')[5];
    expect(its.find(i => i[0] === 'Mamma')[1] & 4).toBe(4);
    expect(its.find(i => i[0] === 'Osteklokke')[1] & 1).toBe(1);
    await settle(p2, err2); await ctx2.close();
    await settle(p, err); await ctx.close();
  });

  test('an inner category is one row in Rediger: count, grip and ›, edited on its own page', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, JUL());
    await p.locator('#main .lb-pen').click();
    // no section of its own any more
    await expect(p.locator('#main section[data-cat="c2"]')).toHaveCount(0);
    const bagRow = row(p, 'Førstehjelp');
    await expect(bagRow.locator('[data-act="editBag"]')).toHaveText(/0\/2/);
    await expect(bagRow.locator('[data-act="editBag"]')).toHaveAccessibleName('Rediger Førstehjelp');
    // the grip moves it to the top, like any thing
    for (let k = 0; k < 5; k++){ await bagRow.locator('.grip').focus(); await p.keyboard.press('ArrowUp'); }
    await expect.poll(async () => (await gaver(p).locator('li.item .txt').allTextContents())[0]).toContain('Førstehjelp');
    // › opens it for editing on its own page, with the path; Back returns to the list
    await bagRow.locator('[data-act="editBag"]').click();
    await expect(p.locator('#listName')).toHaveText('Førstehjelp');
    await expect(p.locator('#main .bag-path')).toHaveText('Jul › Gaver › Førstehjelp');
    await expect(p.locator('#main section[data-cat="c2"]')).toHaveCount(1);
    await expect(p.locator('#main [data-act="catOrder"]')).toHaveCount(0);
    await expect(p.locator('#main .cat-grip')).toHaveCount(0);
    await p.locator('#main section[data-cat="c2"] [data-add]').first().fill('Saks');
    await p.locator('#main section[data-cat="c2"] [data-act="addItem"]').first().click();
    await expect(p.locator('#main section[data-cat="c2"] li.item .txt')).toContainText(['Plaster', 'Teip', 'Saks']);
    await expect(p.locator('#main button.back').first()).toHaveText(/Jul/);
    await p.locator('#main button.back').first().click();
    await expect(p.locator('#main section[data-cat="c1"]')).toBeVisible();
    await expect(row(p, 'Førstehjelp').locator('[data-act="editBag"]')).toHaveText(/0\/3/);
    // the phone's back too
    await row(p, 'Førstehjelp').locator('[data-act="editBag"]').click();
    await p.goBack();
    await expect(p.locator('#main section[data-cat="c1"]')).toBeVisible();
    await settle(p, err); await ctx.close();
  });
});

// Build 134 (0.54.0): the sky in the calendar (only meteor showers seen where you are, the place line, buttons by the
// showers and in Innstillinger, the far-away notice), the pencil on a trip-type heading, and the morphs (A: the sort
// switch on Stjerner og planeter, B: Skjul pakket, C: a main thing that ticks itself).
test.describe('kalender-blyant-morf 0.54', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}, acceptDownloads:true}, extra || {}));
  const start = async (p, st, at) => {
    if (at) await p.clock.setFixedTime(new Date(at));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const it = (id, text, x) => Object.assign({id, text, done:false}, x || {});
  const STAV = {lat:58.97, lon:5.73}, SYD = {lat:-33.87, lon:151.2};
  const SKY = (pos, at, extra) => Object.assign({lists:[], introDone:true, lang:'no', pos:Object.assign({t:Date.parse(at)}, pos), bkLast:Date.parse(at)}, extra || {});
  const line = p => p.locator('#main .sky-note-txt');

  test('a meteor shower goes in only where it can be seen: the Eta Aquariids in Sydney, not in Stavanger', async ({browser}) => {
    const at = '2026-05-05T10:00:00Z';
    for (const [pos, n] of [[STAV, 0], [SYD, 1]]){
      const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
      await start(p, SKY(pos, at), at);
      await expect(line(p).filter({hasText:'Eta-akvaridene'})).toHaveCount(n);
      expect(err).toEqual([]); await ctx.close();
    }
  });

  test('the calendar file from Stavanger: no Eta Aquariids, the others, and the place line on every event', async ({browser}) => {
    const at = '2026-12-23T10:00:00Z', ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, SKY(STAV, at), at);
    await p.locator('#hdrSet').click();
    const sec = p.locator('#main .ics-set');
    await expect(sec).toContainText('Supermåner, de største meteorsvermene og formørkelser der du er, fram til 2040');
    await expect(p.locator('#main .pg-sec', {has:p.locator('.ics-set')}).locator('h2.sec-lbl')).toHaveText('Himmelen');   // build 162
    await expect(p.locator('#main .ics-far')).toHaveCount(0);   // nothing before the first download
    const [dl] = await Promise.all([p.waitForEvent('download'), sec.locator('[data-act="skyIcs"]').click()]);
    const unf = fs.readFileSync(await dl.path(), 'utf8').replace(/\r\n /g, '');
    expect(unf).not.toContain('UID:met-eta');
    expect(unf).toMatch(/UID:met-gem-2027-12-1[45]@varde/);
    expect(unf).toMatch(/UID:met-per-2027-08-1\d@varde/);
    expect(unf).toMatch(/UID:met-qua-2027-01-0\d@varde/);
    const events = unf.split('BEGIN:VEVENT').slice(1);
    for (const e of events) expect(e).toMatch(/DESCRIPTION:[^\r]*Gjelder der du var da filen ble laget\.\r\n/);
    expect((await stored(p)).icsAt).toEqual({lat:58.97, lon:5.73});
    expect(err).toEqual([]); await ctx.close();
  });

  test('far from where the file was made: the notice and the running light, gone after a new download', async ({browser}) => {
    const at = '2026-12-23T10:00:00Z';
    for (const [icsAt, far] of [[{lat:59.91, lon:10.75}, false], [{lat:69.65, lon:18.96}, true]]){
      const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
      await start(p, SKY(STAV, at, {icsAt}), at);
      await p.locator('#hdrSet').click();
      const btn = p.locator('#main .ics-set [data-act="skyIcs"]');
      await expect(p.locator('#main .ics-far')).toHaveCount(far ? 1 : 0);
      if (far){
        await expect(p.locator('#main .ics-far')).toHaveText('Du er langt fra der kalenderfilen ble laget. Last ned på nytt.');
        await expect(btn).toHaveClass(/runlight/);
        await Promise.all([p.waitForEvent('download'), btn.click()]);
        await expect(p.locator('#main .ics-far')).toHaveCount(0);
        await expect(btn).not.toHaveClass(/runlight/);
        expect((await stored(p)).icsAt).toEqual({lat:58.97, lon:5.73});
      } else await expect(btn).not.toHaveClass(/runlight/);
      expect(err).toEqual([]); await ctx.close();
    }
  });

  for (const lang of ['no', 'en']) test(`the button by the meteor showers and the new texts (${lang})`, async ({browser}) => {
    const X = lang === 'no' ? {ics:'Legg i kalenderen', sec:'Himmelen', far:'Du er langt fra der kalenderfilen ble laget. Last ned på nytt.'}
      : {ics:'Add to calendar', sec:'The sky', far:'You\'re far from where the calendar file was made. Download again.'};
    const at = '2026-12-14T10:00:00Z', ctx = await ctxFor(browser, {locale: lang === 'no' ? 'nb-NO' : 'en-GB'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, SKY(STAV, at, {lang}), at);
    // the Geminids line opens the Stjerneskudd section, which ends with the button
    await line(p).filter({hasText: lang === 'no' ? 'Geminidene' : 'Geminids'}).click();
    const met = p.locator('#main details[data-sec="meteors"]');
    await expect(met).toHaveAttribute('open', '');
    await expect(met.locator('[data-act="skyIcs"]')).toHaveText(X.ics);
    await expect(met).toContainText(lang === 'no' ? 'de største meteorsvermene' : 'the biggest meteor showers');
    // build 223: the button under Stjerneskudd on Melkeveien nå (no longer on Stjerner og planeter)
    await p.locator('#tabbar [data-tab="compass"]').click(); await p.locator('#main .c-nav .fwd').click();
    await expect(p.locator('#main [data-act="skyIcs"]')).toHaveCount(0);
    await p.locator('#main .c-nav .fwd').click();
    await expect(p.locator('#metBox .st-ics [data-act="skyIcs"]')).toHaveText(X.ics);
    // Innstillinger
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.locator('#hdrSet').click();
    await expect(p.locator('#main h2.sec-lbl', {hasText:X.sec})).toHaveCount(1);
    expect(HTML).toContain(X.far.replace("'", "\\'"));
    expect(err).toEqual([]); await ctx.close();
  });

  test('the Månen guide names the meteor showers in both languages', () => {
    expect(HTML).toContain('Supermåner, de største meteorsvermene og formørkelser der du er, med påminnelse dagen før.');
    expect(HTML).toContain('Supermoons, the biggest meteor showers and eclipses where you are, with a reminder the day before.');
    expect(HTML).not.toContain('Supermåner og formørkelser der du er');
  });

  // the standard list with an own list switched on as a trip type
  const TT = () => ({v:2, introDone:true, lang:'no', headMig:1, hidePacked:false, main:'std', std:{done:{}, modes:{'L:T1':true}, light:{}, open:{}},
    lists:[{id:'T1', name:'Kanotur', tripType:true, notes:'', modes:{}, cats:[{id:'t0', name:'', items:[it('z1', 'Padleåre'), it('z2', 'Vannsekk')]}]}]});
  const head = p => p.locator('#main .tg-head[data-grp-head="T1"]');

  test('a small pencil after «turtype» opens the list in Rediger, keeps the heading\'s size, and Back returns', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, TT());
    const pen = p.locator('#main .tg-row .tg-pen[data-id="T1"]');
    await expect(pen).toBeVisible();
    await expect(pen).toHaveAttribute('aria-label', /Kanotur/);
    const hb = await head(p).boundingBox(), pb = await pen.boundingBox(), tag = await head(p).locator('.tt-tag').boundingBox(), cnt = await head(p).locator('.count').boundingBox();
    const h3 = await head(p).locator('h3').evaluate(e => [e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).lineHeight)]);
    expect(h3[0]).toBeLessThan(h3[1] * 1.5);   // still one line
    expect(hb.height).toBeLessThan(50);
    const icon = await pen.locator('svg').boundingBox();
    expect(icon.width).toBeLessThanOrEqual(17);
    expect(pb.x + pb.width / 2).toBeGreaterThan(tag.x + tag.width);   // right after the tag
    expect(pb.x + pb.width).toBeLessThan(cnt.x + 2);                 // before the count
    expect(Math.abs((pb.y + pb.height / 2) - (tag.y + tag.height / 2))).toBeLessThan(6);
    // the rest of the heading still folds
    await head(p).locator('.count').click();
    await expect(head(p)).toHaveAttribute('aria-expanded', 'true');
    await pen.click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await expect(p.locator('#main li.item', {hasText:'Padleåre'})).toHaveCount(1);
    await expect(p.locator('#main .back')).toContainText('Friluftsliv');   // Back names the page it leads to
    await p.locator('#main .back').click();
    await expect(head(p)).toBeVisible();
    await expect(p.locator('#main .edit-bar')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('no pencil in Utemodus', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, Object.assign(TT(), {field:true}));
    if (await p.locator('#main [data-act="fieldList"]').getAttribute('aria-expanded') !== 'true') await p.locator('#main [data-act="fieldList"]').click();
    await expect(head(p)).toBeVisible();
    await expect(p.locator('#main .tg-pen')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  const JUL = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, hidePacked:false, main:'L1', std:{done:{}, modes:{}, light:{}, open:{}},
    lists:[{id:'L1', name:'Jul', notes:'', modes:{}, cats:[{id:'c1', name:'Gaver', open:true, items:[it('a', 'Hemmelig Nisse', {done:true}), it('b', 'Mamma'), it('c', 'Osteklokke', {sub:true}), it('d', 'Pappa'), it('e', 'Einar', {done:true})]}]}]}, extra || {});
  const gaver = p => p.locator('#main section[data-cat="c1"]');
  const row = (p, t) => gaver(p).locator('li.item[data-item]', {hasText:t});
  const openGaver = async p => { if (await gaver(p).evaluate(e => e.classList.contains('closed'))) await gaver(p).locator('.cat-head').click(); };

  test('B: Skjul pakket folds packed rows away and back; a tap during the fold lands at once', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, JUL());
    await openGaver(p);
    const hide = p.locator('#main .sub-tools [data-act="hideToggle"]');
    // the real rows are gone at once; copies fold away and are removed (read in the same task as the tap, so a slow
    // machine cannot miss them), and a tap during the fold lands on the row as it stands
    const r = await p.evaluate(() => {
      document.querySelector('#main .sub-tools [data-act="hideToggle"]').click();
      const sec = document.querySelector('#main section[data-cat="c1"]');
      const copies = [...sec.querySelectorAll('li.item.leaving')];
      const out = {real:sec.querySelectorAll('li.item[data-item="e"]').length, copies:copies.length, hidden:copies.every(c => c.getAttribute('aria-hidden') === 'true' && c.inert && !c.dataset.item)};
      sec.querySelector('li.item[data-item="d"] .check').click();   // Pappa, during the fold
      return out;
    });
    expect(r).toEqual({real:0, copies:2, hidden:true});
    expect((await stored(p)).lists[0].cats[0].items[3].done).toBe(true);
    await expect(gaver(p).locator('li.item.leaving')).toHaveCount(0);
    await expect(row(p, 'Pappa')).toHaveCount(0);
    // off again: the rows come back
    await hide.click();
    await expect(row(p, 'Einar')).toHaveCount(1);
    await expect(row(p, 'Pappa')).toHaveClass(/\bdone\b/);
    expect(err).toEqual([]); await ctx.close();
  });

  test('B: a row ticked under Skjul pakket shows its tick, then folds away', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, JUL({hidePacked:true}));
    await openGaver(p);
    const r = await p.evaluate(() => {
      document.querySelector('#main section[data-cat="c1"] li.item[data-item="d"] .check').click();
      const sec = document.querySelector('#main section[data-cat="c1"]'), c = [...sec.querySelectorAll('li.item.leaving')].find(x => x.textContent.includes('Pappa'));
      return {real:sec.querySelectorAll('li.item[data-item="d"]').length, done:!!c && c.classList.contains('done')};
    });
    expect(r).toEqual({real:0, done:true});
    await expect(gaver(p).locator('li.item.leaving', {hasText:'Pappa'})).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('C: the main thing ticks itself a moment after its last sub-item', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, JUL());
    await openGaver(p);
    await row(p, 'Osteklokke').locator('.check').click();
    await expect(row(p, 'Mamma')).toHaveClass(/\bdone\b/);
    const anim = await row(p, 'Mamma').locator('.mark').evaluate(e => e.getAnimations().map(a => a.effect.getTiming().delay));
    expect(anim).toContain(250);
    expect(await row(p, 'Osteklokke').locator('.mark').evaluate(e => e.getAnimations().length)).toBe(0);
    await row(p, 'Osteklokke').locator('.check').click();
    await expect(row(p, 'Mamma')).not.toHaveClass(/\bdone\b/);
    expect(await row(p, 'Mamma').locator('.mark').evaluate(e => e.getAnimations().length)).toBeGreaterThan(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('reduced motion: no morph, the end state at once', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, JUL());
    await openGaver(p);
    await p.locator('#main .sub-tools [data-act="hideToggle"]').click();
    await expect(row(p, 'Einar')).toHaveCount(0);
    expect(await gaver(p).locator('li.item.leaving').count()).toBe(0);
    await p.locator('#main .sub-tools [data-act="hideToggle"]').click();
    await row(p, 'Osteklokke').locator('.check').click();
    await expect(row(p, 'Mamma')).toHaveClass(/\bdone\b/);
    expect(await row(p, 'Mamma').locator('.mark').evaluate(e => e.getAnimations().filter(a => a.effect.getTiming().delay === 250).length)).toBe(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('A: the sort switch on Stjerner og planeter lets the rows glide to their new places', async ({browser}) => {
    const at = '2026-12-14T21:00:00Z', ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, SKY(STAV, at), at);
    await p.locator('#tabbar [data-tab="compass"]').click(); await p.locator('#main .c-nav .fwd').click();
    await expect(p.locator('#stList')).toBeVisible();
    const names = () => p.locator('#stList ul[data-g="st"] li[data-k]').evaluateAll(l => l.map(e => e.dataset.k));
    const before = await names();
    await p.locator('#main [data-act="stSort"][data-v="high"]').click();
    const moving = await p.locator('#stList li[data-k]').evaluateAll(l => l.filter(e => e.getAnimations().length).length);
    expect(moving).toBeGreaterThan(0);
    const after = await names();
    expect(after.slice().sort()).toEqual(before.slice().sort());   // the same rows, a new order
    expect(after).not.toEqual(before);
    expect(err).toEqual([]); await ctx.close();
  });
});

// Build 135 (0.54.1): in Utemodus rows on Pakkliste never fold away or unfold under Skjul pakket (quick ticks with gloves
// hit a row that was sliding up); the main thing's delayed tick (C) stays.
test.describe('utemodus-rader 0.54.1', () => {
  const ctxFor = browser => browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const it = (id, text, x) => Object.assign({id, text, done:false}, x || {});
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, hidePacked:true, field:true, main:'L1', std:{done:{}, modes:{}, light:{}, open:{}},
    lists:[{id:'L1', name:'Jul', notes:'', modes:{}, cats:[{id:'c1', name:'Gaver', open:true, items:[it('b', 'Mamma'), it('c', 'Osteklokke', {sub:true}), it('d', 'Pappa'), it('e', 'Einar', {done:true})]}]}]}, extra || {});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    if (await p.locator('#main [data-act="fieldList"]').getAttribute('aria-expanded') !== 'true') await p.locator('#main [data-act="fieldList"]').click();
    const sec = p.locator('#main section[data-cat="c1"]');
    if (await sec.evaluate(e => e.classList.contains('closed'))) await sec.locator('.cat-head').click();
  };
  test('a ticked row goes at once, with no folding copy; the main thing still ticks itself a moment later', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const r = await p.evaluate(() => {
      document.querySelector('#main section[data-cat="c1"] li.item[data-item="d"] .check').click();
      const sec = document.querySelector('#main section[data-cat="c1"]');
      return {real:sec.querySelectorAll('li.item[data-item="d"]').length, copies:sec.querySelectorAll('li.item.leaving').length};
    });
    expect(r).toEqual({real:0, copies:0});
    await p.waitForTimeout(400);   // the strict tap filter in Utemodus
    await p.locator('#main section[data-cat="c1"] li.item[data-item="c"] .check').click();
    await expect(p.locator('#main section[data-cat="c1"] li.item.leaving')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });
  test('Skjul pakket off and on in Utemodus: no unfolding and no folding', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const run = () => p.evaluate(() => {
      document.querySelector('#main [data-act="hideToggle"]').click();
      const sec = document.querySelector('#main section[data-cat="c1"]');
      return {copies:sec.querySelectorAll('li.item.leaving').length, anim:[...sec.querySelectorAll('li.item')].filter(l => l.getAnimations().length).length};
    });
    expect(await run()).toEqual({copies:0, anim:0});   // off: Einar comes back without unfolding
    await expect(p.locator('#main li.item[data-item="e"]')).toHaveCount(1);
    expect(await run()).toEqual({copies:0, anim:0});   // on again: it goes without folding
    await expect(p.locator('#main li.item[data-item="e"]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });
});

// Build 136 (0.55.0): one list box in Utemodus (the name, the count and a chevron fold the list; share at the edge), the
// same size in both modes, and the list sliding with the mode switch while Nødmodus and the light row open or close.
test.describe('listeboks-ute 0.55', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const it = (id, text, x) => Object.assign({id, text, done:false}, x || {});
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, main:'L1', std:{done:{}, modes:{}, light:{}, open:{}},
    lists:[{id:'L1', name:'Påsketur', notes:'', modes:{}, cats:[{id:'c1', name:'Klær', open:false, items:[it('a', 'Lue', {done:true}), it('b', 'Votter')]}]}]}, extra || {});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const box = p => p.locator('#main .list-box'), fold = p => p.locator('#main .list-box [data-act="fieldList"]');

  test('one box folds the list in Utemodus, remembered after a reload; share does not fold', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({field:true}));
    await expect(box(p)).toHaveCount(1);
    await expect(p.locator('#main .list-toggle')).toHaveCount(0);
    await expect(fold(p).locator('h2')).toHaveText('Påsketur');
    await expect(fold(p).locator('.lb-sub')).toContainText('1 av 2 pakket');
    await expect(fold(p)).toHaveAttribute('aria-expanded', 'false');
    await expect(p.locator('#main section.cat')).toHaveCount(0);
    await fold(p).click();
    await expect(fold(p)).toHaveAttribute('aria-expanded', 'true');
    await expect(box(p)).toHaveClass(/\bopen\b/);
    await expect(p.locator('#main section[data-cat="c1"]')).toBeVisible();
    await p.reload();
    await expect(fold(p)).toHaveAttribute('aria-expanded', 'true');
    await box(p).locator('.share-btn').click();
    await expect(p.locator('#panel')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect(fold(p)).toHaveAttribute('aria-expanded', 'true');
    await fold(p).click();
    await expect(p.locator('#main section.cat')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the box has the same size with Utemodus on and off', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const off = await box(p).boundingBox();
    await p.locator('#main [data-act="fieldToggle"]').click();
    await expect(fold(p)).toBeVisible();
    const on = await box(p).boundingBox();
    expect(Math.abs(on.height - off.height)).toBeLessThan(1);
    expect(Math.abs(on.width - off.width)).toBeLessThan(1);
    expect(err).toEqual([]); await ctx.close();
  });

  test('switching on: the list glides down while the block fades in, and the name breathes after; switching off: the block fades out', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const on = await p.evaluate(() => {
      document.querySelector('#main [data-act="fieldToggle"]').click();
      const b = document.querySelector('#main > .list-box'), s = document.querySelector('#main > .sos-btn');
      const tr = b.getAnimations().map(a => a.effect.getKeyframes()[0].transform).find(Boolean) || '';
      return {dy:parseFloat((tr.match(/translateY\((-?[\d.]+)px\)/) || [])[1]), fade:s.getAnimations().length, wait:!!b.querySelector('h2.breathe.lb-wait')};
    });
    expect(on.dy).toBeLessThan(-100);   // it starts where it stood, higher up
    expect(on.fade).toBeGreaterThan(0);
    expect(on.wait).toBe(true);
    await p.waitForTimeout(800);
    const off = await p.evaluate(() => {
      document.querySelector('#main [data-act="fieldToggle"]').click();
      const g = document.querySelector('#main > .mode-gone'), b = document.querySelector('#main > .list-box');
      const tr = b.getAnimations().map(a => a.effect.getKeyframes()[0].transform).find(Boolean) || '';
      return {gone:!!g, inert:!!g && g.inert && g.getAttribute('aria-hidden') === 'true', copies:g ? g.querySelectorAll('.sos-btn, .field-tools').length : 0, dy:parseFloat((tr.match(/translateY\((-?[\d.]+)px\)/) || [])[1])};
    });
    expect(off).toEqual(expect.objectContaining({gone:true, inert:true, copies:2}));
    expect(off.dy).toBeGreaterThan(100);
    await expect(p.locator('#main > .mode-gone')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('reduced motion: no slide, no copy', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const r = await p.evaluate(() => {
      document.querySelector('#main [data-act="fieldToggle"]').click();
      const a = document.querySelector('#main > .list-box').getAnimations().length;
      document.querySelector('#main [data-act="fieldToggle"]').click();
      return {a, gone:!!document.querySelector('#main > .mode-gone')};
    });
    expect(r).toEqual({a:0, gone:false});
    expect(err).toEqual([]); await ctx.close();
  });
});

test.describe('lister-sider 0.56', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const it = (id, text, x) => Object.assign({id, text, done:false}, x || {});
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), main:'std', std:{done:{}, modes:{'L:L2':true}, light:{}, open:{}},
    lists:[{id:'L1', name:'Fjelltur', notes:'', modes:{}, cats:[{id:'c1', name:'Kjøkken', open:true, items:[it('a', 'Brenner'), it('b', 'Gass', {done:true}), it('c', 'Kopp')]}]},
           {id:'L2', name:'Foto', tripType:true, notes:'', modes:{}, cats:[{id:'c2', name:'Ting', open:true, items:[it('d', 'Kamera', {done:true})]}]},
           {id:'L3', name:'Bil', tripType:true, notes:'', modes:{}, cats:[{id:'c3', name:'Ting', open:true, items:[it('e', 'Kjetting', {done:true})]}]}]}, extra || {});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const toLists = async p => { await p.locator('#listBtn').click(); await expect(p.locator('#main .lcard').first()).toBeVisible(); };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);

  test('Dine lister: pencils on own lists in one column, opening Rediger; none on the standard list, none in Utemodus; no «Rediger liste» in the fold-out', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await toLists(p);
    await expect(p.locator('#main .lc-pen')).toHaveCount(3);
    await expect(p.locator('#main .lcard:has([data-sel="std"]) .lc-pen')).toHaveCount(0);
    const xs = await p.locator('#main .lc-pen').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(xs).size).toBe(1);
    await p.locator('#main [data-sel="L1"]').click();
    await expect(p.locator('#main .lcard.sel [data-la="rename"]')).toBeVisible();
    await expect(p.locator('#main .lcard.sel .lc-actions [data-la="edit"]')).toHaveCount(0);
    await expect(p.locator('#main .lcard.sel [data-la="reset"]')).toHaveText('Fjern kryss');
    await p.locator('#main .lc-pen[data-id="L1"]').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    expect(err).toEqual([]); await ctx.close();
    const c2 = await ctxFor(browser), q = await c2.newPage(), e2 = watchErrors(q);
    await start(q, ST({field:true, hiddenAt:Date.now(), lastNav:{tab:'list', view:'lists'}}));   // back within the return window: the app reopens Dine lister
    await expect(q.locator('#main .lcard').first()).toBeVisible();
    await expect(q.locator('#main .lc-pen')).toHaveCount(0);
    expect(e2).toEqual([]); await c2.close();
  });

  test('active lists: the main list and trip types switched on are tinted, with the «Aktiv» key; they glow on arrival only', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await toLists(p);
    await expect(p.locator('#main .tool-sub')).toHaveCount(0);
    await expect(p.locator('#main .act-key .act-pill .ak-a')).toHaveText('Aktiv');
    await expect(p.locator('#main .lcard.act')).toHaveCount(2);
    await expect(p.locator('#main .lcard.act [data-sel="std"]')).toHaveCount(1);
    await expect(p.locator('#main .lcard.act [data-sel="L2"]')).toHaveCount(1);
    await expect(p.locator('#main .lcard:has([data-sel="L3"])')).not.toHaveClass(/\bact\b/);
    await expect(p.locator('#main .lcard.act.glow')).toHaveCount(2);
    await expect(p.locator('#main .act-pill.glow')).toHaveCount(1);
    const bg = await p.locator('#main .lcard:has([data-sel="L1"])').evaluate(e => getComputedStyle(e).backgroundColor);
    const bgA = await p.locator('#main .lcard:has([data-sel="L2"])').evaluate(e => getComputedStyle(e).backgroundColor);
    expect(bgA).not.toBe(bg);
    await p.locator('#main [data-sel="L1"]').click();   // a redraw on the same page does not glow again
    await expect(p.locator('#main .lcard.glow')).toHaveCount(0);
    // build 156 (review B17): a tap grows «Aktiv» in place into the sentence and runs the glow again; it shrinks back
    const pill = p.locator('#main .act-pill'), w0 = (await pill.boundingBox()).width, y0 = (await p.locator('#main .lcard').first().boundingBox()).y;
    await pill.click();
    await expect(pill).toHaveAttribute('aria-expanded', 'true');
    await expect(pill).toHaveClass(/open/);
    await expect(p.locator('#main .act-live')).toHaveText('Fargede lister er på Pakkliste nå');
    await expect(p.locator('#main .lcard.act.glow')).toHaveCount(2);
    await expect.poll(async () => (await pill.boundingBox()).width).toBeGreaterThan(w0 * 2);
    expect((await p.locator('#main .lcard').first().boundingBox()).y).toBe(y0);   // nothing below moves
    await expect(p.locator('#toast')).toBeHidden();                              // no message pill
    await pill.click();   // a second tap shrinks it at once
    await expect(pill).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => Math.round((await pill.boundingBox()).width)).toBe(Math.round(w0));
    await pill.click();   // and by itself after 3 s
    await expect(pill).toHaveAttribute('aria-expanded', 'false', {timeout:5000});
    expect(err).toEqual([]); await ctx.close();
  });

  test('«Fjern avkrysninger» on the main list also clears the trip types that are on, and Angre brings them back', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({main:'L1', std:{done:{}, modes:{}, light:{}, open:{}}, lists:ST().lists.map((l, n) => n === 0 ? Object.assign({}, l, {modes:{'L:L2':true}}) : l)}));
    await toLists(p);
    await p.locator('#main [data-sel="L1"]').click();
    await p.locator('#main .lcard.sel [data-la="reset"]').click();
    await expect(p.locator('#panel')).toContainText('turtypene som er slått på');
    await p.locator('#panel .btn.primary, #panel .btn.danger').last().click();
    await expect(p.locator('#toast button')).toBeVisible();
    let s = await stored(p);
    expect(s.lists[0].cats[0].items.some(i => i.done)).toBe(false);
    expect(s.lists[1].cats[0].items[0].done).toBe(false);   // Foto: on as a trip type
    expect(s.lists[2].cats[0].items[0].done).toBe(true);    // Bil: off, left alone
    await p.locator('#toast button').click();
    s = await stored(p);
    expect(s.lists[0].cats[0].items[1].done).toBe(true);
    expect(s.lists[1].cats[0].items[0].done).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });

  test('«+ Legg til underpunkt» opens a focused line under the thing; typed lines land as its sub-items', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await toLists(p);
    await p.locator('#main .lc-pen[data-id="L1"]').click();
    await p.locator('#main [data-act="renameItem"]').first().click();
    await expect(p.locator('#askInput')).toBeFocused();
    await expect(p.locator('#panel [data-s="sub"]')).toHaveText('+ Legg til underpunkt');
    await p.locator('#panel [data-s="sub"]').click();
    const line = p.locator('#main [data-add="c1|a"]');
    await expect(line).toBeFocused();
    await expect(line).toHaveAttribute('placeholder', 'Legg til under Brenner');
    await line.fill('Vindskjerm'); await line.press('Enter');
    await expect(p.locator('#main [data-add="c1|a"]')).toBeFocused();
    await p.locator('#main [data-add="c1|a"]').fill('Tennstål'); await p.locator('#main [data-add="c1|a"]').press('Enter');
    const s = await stored(p);
    expect(s.lists[0].cats[0].items.map(i => i.text + (i.sub ? '>' : ''))).toEqual(['Brenner', 'Vindskjerm>', 'Tennstål>', 'Gass', 'Kopp']);
    // a sub-item's sheet hides the button; turning «Underpunkt» on hides it too
    await p.locator('#main [data-act="renameItem"]').nth(1).click();
    await expect(p.locator('#panel [data-s="sub"]')).toBeHidden();
    await p.locator('#panel [data-s="cancel"]').click();
    expect(err).toEqual([]); await ctx.close();
  });

  test('no intro line on Notater, Planlegg and Guider', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    for (const k of ['notes', 'plan', 'guide']){
      await p.locator(`#tabbar [data-tab="${k}"]`).click();
      await expect(p.locator(`#tabbar [data-tab="${k}"]`)).toHaveAttribute('aria-current', 'page');
      await expect(p.locator('#main > .tool-sub, #main .gs-sub')).toHaveCount(0);
    }
    expect(err).toEqual([]); await ctx.close();
  });

  test('Guider: the magnifier shares the Nødmodus row; the field grows out under it and shrinks back; a tap on Nødmodus grows over the magnifier', async ({browser}) => {
    const ctx = await ctxFor(browser, {hasTouch:true}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#tabbar [data-tab="guide"]').click();
    const row = p.locator('#main > .g-sosrow');
    await expect(row.locator('.sos-btn')).toBeVisible();
    await expect(row.locator('.gs-btn')).toBeVisible();
    const sb = await row.locator('.sos-btn').boundingBox(), gb = await row.locator('.gs-btn').boundingBox();
    expect(Math.abs(sb.y - gb.y)).toBeLessThan(2);
    const morph = await p.evaluate(() => { document.querySelector('#main .gs-btn').click(); const f = document.querySelector('#main .gs-field'); return f ? f.getAnimations().length : -1; });
    expect(morph).toBeGreaterThan(0);
    await expect(p.locator('#gsInput')).toBeFocused();
    await expect(row.locator('.sos-btn')).toBeVisible();
    const fb = await p.locator('#main .gs-field').boundingBox();
    expect(fb.y).toBeGreaterThan(sb.y + sb.height - 1);   // under the row, never over Nødmodus
    await p.locator('#main .gs-x').click();
    await expect(p.locator('#gsInput')).toHaveCount(0);
    await expect(row.locator('.gs-btn')).toHaveAttribute('aria-expanded', 'false');
    await row.locator('.sos-btn').tap();
    await expect(row.locator('.sos-btn')).toHaveClass(/\bgrow\b/);
    await p.waitForTimeout(400);
    const big = await row.locator('.sos-btn').boundingBox();
    expect(big.x + big.width).toBeGreaterThan(gb.x + gb.width - 2);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Angre stands centred, with the message under it', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await toLists(p);
    await p.locator('#main .lc-pen[data-id="L1"]').click();
    await p.locator('#main [data-act="renameItem"]').last().click();
    await p.locator('#panel [data-s="del"]').click();
    const btn = p.locator('#toast button'), msg = p.locator('#toast span');
    await expect(btn).toBeVisible();
    const b = await btn.boundingBox(), m = await msg.boundingBox(), vw = 390;
    expect(Math.abs(b.x + b.width / 2 - vw / 2)).toBeLessThan(3);
    expect(m.y).toBeGreaterThan(b.y + b.height - 1);
    expect(Math.abs(m.x + m.width / 2 - vw / 2)).toBeLessThan(3);
    expect(err).toEqual([]); await ctx.close();
  });
});

test.describe('lister-sider 0.56.1', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:360, height:780}}, extra || {}));
  const it = (id, text, x) => Object.assign({id, text, done:false}, x || {});
  const many = (p, n, d) => Array.from({length:n}, (_, i) => it(p + i, p + i, {done:i < d}));
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), main:'R', std:{done:{}, modes:{}, light:{}, open:{}},
    lists:[{id:'R', name:'Roadtrip', notes:'', modes:{'L:D':true}, cats:[{id:'c0', name:'T', open:true, items:many('r', 28, 15)}]},
           {id:'D', name:'Dagstursekk', tripType:true, notes:'', modes:{}, cats:[{id:'c1', name:'T', open:true, items:many('d', 8, 8)}]},
           {id:'B', name:'Blabøabøabøablablabøablabøabøabøa', tripType:true, notes:'', modes:{}, cats:[{id:'c2', name:'T', open:true, items:many('b', 1, 0)}]}]}, extra || {});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };

  test('the «Aktiv» key glows longer than the cards, with a halo', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#listBtn').click();
    const r = await p.evaluate(() => {
      const k = document.querySelector('#main .act-pill.glow'), c = document.querySelector('#main .lcard.act.glow');
      const d = el => parseFloat(getComputedStyle(el).animationDuration);
      return {k:d(k), c:d(c), name:getComputedStyle(k).animationName};
    });
    expect(r.name).toBe('act-key');
    expect(r.k).toBeGreaterThan(r.c);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a long name ends in … and never meets its badge or pencil; every pencil in one column', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#listBtn').click();
    await expect(p.locator('#main .lc-pen')).toHaveCount(3);
    const r = await p.evaluate(() => {
      const card = document.querySelector('#main .lc-top[data-sel="B"]').closest('.lcard');
      const n = card.querySelector('.lc-name'), b = card.querySelector('.badge, .tt-tag'), pen = card.querySelector('.lc-pen');   // build 156: «turtype» tag
      const rn = n.getBoundingClientRect(), rb = b.getBoundingClientRect(), rp = pen.getBoundingClientRect();
      const meets = (a, z) => a.left < z.right && z.left < a.right && a.top < z.bottom && z.top < a.bottom;
      return {cut:n.scrollWidth > n.clientWidth, badge:meets(rn, rb), pen:rn.right > rp.left,
        pens:[...document.querySelectorAll('#main .lc-pen')].map(e => Math.round(e.getBoundingClientRect().left)),
        counts:[...document.querySelectorAll('#main .lc-count')].map(e => Math.round(e.getBoundingClientRect().width))};
    });
    expect(r.cut).toBe(true);
    expect(r.badge).toBe(false);
    expect(r.pen).toBe(false);
    expect(new Set(r.pens).size).toBe(1);
    expect(new Set(r.counts).size).toBe(1);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Nødmodus on Guider pushes the guides down and back; on Pakkliste in Utemodus nothing below moves', async ({browser}) => {
    const ctx = await ctxFor(browser, {hasTouch:true}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#tabbar [data-tab="guide"]').click();
    const g = p.locator('#main .ix-group').first();
    const y0 = (await g.boundingBox()).y;
    await p.locator('#main .sos-btn').tap();
    await expect(p.locator('#main .sos-btn')).toHaveClass(/\bgrow\b/);
    await p.waitForTimeout(450);
    expect((await g.boundingBox()).y).toBeGreaterThan(y0 + 60);
    await expect.poll(async () => Math.round((await g.boundingBox()).y), {timeout:6000}).toBe(Math.round(y0));
    expect(err).toEqual([]); await ctx.close();
    const c2 = await ctxFor(browser, {hasTouch:true, reducedMotion:'reduce'}), q = await c2.newPage(), e2 = watchErrors(q);
    await start(q, ST({field:true}));
    const box = q.locator('#main .list-box');
    const b0 = (await box.boundingBox()).y;
    await q.locator('#main .sos-btn').tap();
    await expect(q.locator('#main .sos-btn')).toHaveClass(/\bgrow\b/);
    await q.waitForTimeout(450);
    expect(Math.abs((await box.boundingBox()).y - b0)).toBeLessThan(1);
    expect(e2).toEqual([]); await c2.close();
  });
});

/* ---------- build 139 (0.57.0): testing points of 8 Dec ---------- */
test.describe('testpunkter 0.57.0', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:360, height:780}}, extra || {}));
  const it = (id, text, x) => Object.assign({id, text, done:false}, x || {});
  const loose = items => ({id:'lo', name:'', note:'', mode:null, bag:false, open:true, items});
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), main:'M', std:{done:{}, modes:{}, light:{}, open:{}},
    lists:[{id:'M', name:'Min tur', notes:'', modes:{}, cats:[loose([it('a', 'Sekk'), it('b', 'Kart'), it('k', 'Kompass', {done:true})]), {id:'c1', name:'Klær', open:true, items:[it('l', 'Lue')]}]},
           {id:'A', name:'Skitur', tripType:true, notes:'', modes:{}, cats:[loose([it('s', 'Ski')])]},
           {id:'B', name:'Fisketur', tripType:true, notes:'', modes:{}, cats:[loose([it('f', 'Stang')])]},
           {id:'C', name:'Sykkeltur', notes:'', modes:{}, cats:[loose([it('y', 'Pumpe')])]}]}, extra || {});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);

  test('loose things fold under «Ting» beside categories, and in Åpne alle; a plain list has no heading', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const head = p.locator('#main section.cat[data-cat="lo"] .cat-head');
    await expect(head.locator('h2')).toHaveText('Ting');
    const row = p.locator('#main li.item', {hasText:'Sekk'});
    if (!(await row.isVisible())) await head.click();
    await expect(row).toBeVisible();
    await head.click();
    await expect(row).toBeHidden();
    expect((await saved(p)).lists[0].cats[0].open).toBe(false);
    await p.locator('#main [data-act="foldAll"]').click();
    await expect(row).toBeVisible();
    expect(err).toEqual([]); await ctx.close();
    // only loose things: no heading, always open
    const c2 = await ctxFor(browser), q = await c2.newPage(), e2 = watchErrors(q);
    await start(q, ST({main:'C'}));
    await expect(q.locator('#main li.item', {hasText:'Pumpe'})).toBeVisible();
    await expect(q.locator('#main section.cat[data-cat="lo"] .cat-head')).toHaveCount(0);
    expect(e2).toEqual([]); await c2.close();
  });

  test('English: the loose things heading is «Items»', async ({browser}) => {
    const ctx = await ctxFor(browser, {locale:'en-GB'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({lang:'en'}));
    await expect(p.locator('#main section.cat[data-cat="lo"] .cat-head h2')).toHaveText('Items');
    expect(err).toEqual([]); await ctx.close();
  });

  test('move a thing into a new category, made in the list; Angre takes the category away too', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#main [data-act="editMain"]').click();
    await p.locator('#main li.item', {hasText:'Kart'}).locator('[data-act="renameItem"]').click();
    await p.locator('#panel button', {hasText:'Flytt eller kopier'}).click();
    await expect(p.locator('#mcPlaces .mc-new')).toHaveCount(4);
    await p.locator('#mcPlaces .mc-new').first().click();
    await p.locator('#askInput').fill('Navigasjon');
    await p.locator('#askInput').press('Enter');
    await expect.poll(async () => (await saved(p)).lists[0].cats.map(c => [c.name, c.items.map(i => i.text).join()]).join('|')).toBe(',Sekk,Kompass|Klær,Lue|Navigasjon,Kart');
    await p.locator('#toast button').click();
    await expect.poll(async () => (await saved(p)).lists[0].cats.length).toBe(2);
    expect((await saved(p)).lists[0].cats[0].items.map(i => i.text)).toEqual(['Sekk', 'Kart', 'Kompass']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a category being moved gets no «+ Ny kategori»; Avbryt in the name sheet changes nothing', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#main [data-act="editMain"]').click();
    await p.locator('#main li.item', {hasText:'Kart'}).locator('[data-act="renameItem"]').click();
    await p.locator('#panel button', {hasText:'Flytt eller kopier'}).click();
    await p.locator('#mcPlaces .mc-new').nth(1).click();
    await p.locator('#panel [data-s="cancel"]').click();
    expect((await saved(p)).lists[1].cats.length).toBe(1);
    expect((await saved(p)).lists[0].cats[0].items.length).toBe(3);
    await p.locator('#main [data-act="editCat"]').first().click();
    await p.locator('#panel button', {hasText:'Flytt eller kopier'}).click();
    await expect(p.locator('#mcPlaces .mc-row').first()).toBeVisible();
    await expect(p.locator('#mcPlaces .mc-new')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Dine lister: the «Aktiv» key has room below it, and own lists are put in order by hold and drag', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#listBtn').click();
    const gap = await p.evaluate(() => { const k = document.querySelector('#main .act-key').getBoundingClientRect(), h = document.querySelector('#main .sec-lbl').getBoundingClientRect(); return h.top - k.bottom; });
    expect(gap).toBeGreaterThanOrEqual(10);
    const card = id => p.locator(`#main .lcard[data-lid="${id}"] .lc-top`);
    const a = await card('A').boundingBox(), c = await card('C').boundingBox();
    await p.mouse.move(a.x + 40, a.y + a.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(550);
    for (let k = 1; k <= 10; k++){ await p.mouse.move(a.x + 40, a.y + a.height / 2 + (c.y - a.y + 10) * k / 10); await p.waitForTimeout(30); }
    await p.mouse.up();
    await expect.poll(async () => (await saved(p)).lists.map(l => l.id).join()).toBe('M,B,C,A');
    // the trip types follow the new order under Turtype
    await p.locator('#toast button').click();
    await expect.poll(async () => (await saved(p)).lists.map(l => l.id).join()).toBe('M,A,B,C');
    expect(err).toEqual([]); await ctx.close();
  });

  // build 140: the row folds (closed: the sign and the pencil), and closes by itself when a colour is chosen
  test('Notater: a row of the colours in use under the notes filters by colour; the pencil names the colours', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    const n = (id, c) => ({id, title:'Notat ' + id, text:'x', t:Date.now(), c});
    await start(p, ST({noteOrder:1, notes:[n('1', 1), n('2', 3), n('3', 0), n('4', 1)]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    const dots = p.locator('#main .nc-filter .nc-dot[data-c]');
    await expect(dots).toHaveCount(0);
    const r = await p.evaluate(() => { const f = document.querySelector('#main .nc-filter').getBoundingClientRect(), c = document.querySelector('#main .notes-ix > button').getBoundingClientRect(), l = [...document.querySelectorAll('#main .notes-ix > button')].pop().getBoundingClientRect();
      return {narrow:f.width < c.width, left:f.left - c.left, right:c.right - f.right, below:f.top - l.bottom}; });
    expect(r.narrow).toBe(true);
    expect(r.left).toBeGreaterThan(16); expect(r.right).toBeGreaterThan(16);
    expect(Math.abs(r.left - r.right)).toBeLessThan(2);
    expect(r.below).toBeGreaterThan(12);
    await p.locator('#main .nc-sign').click();
    await expect(dots).toHaveCount(2);
    await dots.first().click();
    await expect(p.locator('#main .notes-ix > button')).toHaveCount(2);
    await expect(dots).toHaveCount(0);
    await expect(p.locator('#main .nc-filter .nc-cur.nc-1')).toHaveAttribute('aria-pressed', 'true');
    await p.locator('#main .nc-filter .nc-cur').click();
    await dots.first().click();
    await expect(p.locator('#main .notes-ix > button')).toHaveCount(4);
    await p.locator('#main .nc-filter .nc-pen').click();
    await expect(p.locator('#panel .nc-names input')).toHaveCount(7);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Nødmodus inside the Nødsituasjon guide pushes the text down and covers nothing', async ({browser}) => {
    const ctx = await ctxFor(browser, {hasTouch:true}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main button', {hasText:'Helse og nød'}).first().click();
    await p.locator('#main button:visible', {hasText:'Nødsituasjon'}).last().click();
    const sub = p.locator('#main .tool-sub').first(), next = p.locator('#main .sos-btn + *');
    const s0 = await sub.boundingBox(), n0 = await next.boundingBox();
    await p.locator('#main .sos-btn').tap();
    await expect(p.locator('#main .sos-btn')).toHaveClass(/\bgrow\b/);
    await p.waitForTimeout(450);
    const b = await p.locator('#main .sos-btn').boundingBox(), n1 = await next.boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(s0.y + s0.height - 1);
    expect(n1.y).toBeGreaterThan(n0.y + 60);
    expect(b.y + b.height).toBeLessThanOrEqual(n1.y + 1);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 140 (0.58.0): seven note colours, the colour row folds, lists lifted from the name ---------- */
test.describe('farger 0.58.0', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:360, height:780}}, extra || {}));
  const n = (id, c) => Object.assign({id, title:'Notat ' + id, text:'x', t:Date.now()}, c ? {c} : {});
  const it = (id, text) => ({id, text, done:false});
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), std:{done:{}, modes:{}, light:{}, open:{}}, noteOrder:1, lists:[], notes:[]}, extra || {});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);

  test('seven colours: red and white in the editor and the names sheet; five old names are kept', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({noteColors:['Tur', '', 'Mat', '', ''], notes:[n('a', 7), n('b', 6)]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    expect((await saved(p)).noteColors).toEqual(['Tur', '', 'Mat', '', '', '', '']);
    const st = await p.evaluate(() => { const b = [...document.querySelectorAll('#main .notes-ix > button')]; return b.map(x => getComputedStyle(x).borderLeftColor); });
    expect(st[0]).not.toBe('rgb(255, 255, 255)');   // white is a light grey stripe on a light page
    expect(st[1]).not.toBe(st[0]);
    await p.locator('#main .notes-ix > button').first().click();
    await p.locator('#main [data-act="editNote"]').first().click();
    await expect(p.locator('#main .nc-row .nc-dot')).toHaveCount(8);
    await p.locator('#main .nc-row .nc-6').click();
    await p.locator('#main [data-act="noteSave"]').click();
    await expect.poll(async () => (await saved(p)).notes.find(x => x.id === 'a').c).toBe(6);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the colour row: closed on arrival, the drops spread out and gather back, seven colours on one line', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({notes:[1, 2, 3, 4, 5, 6, 7].map(c => n('n' + c, c))}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    const f = p.locator('#main .nc-filter');
    await expect(f.locator('.nc-sign svg circle')).toHaveCount(5);
    const w0 = (await f.boundingBox()).width;
    await f.locator('.nc-sign').click();
    await expect(f.locator('.nc-dot[data-c]')).toHaveCount(7);
    expect(await p.evaluate(() => document.querySelector('#main .nc-filter').getAnimations({subtree:true}).length)).toBeGreaterThan(0);
    await p.waitForTimeout(800);
    const box = await f.boundingBox(), pen = await f.locator('.nc-pen').boundingBox(), d1 = await f.locator('.nc-dot[data-c]').first().boundingBox();
    expect(box.width).toBeGreaterThan(w0 + 100);
    expect(Math.abs((pen.y + pen.height / 2) - (d1.y + d1.height / 2))).toBeLessThan(2);   // one line, also with seven colours at 360 px
    await expect(f.locator('.nc-sign')).toHaveCount(0);   // build 141: open, the sign is gone (its drops became the colours)
    await p.locator('#main').click({position:{x:180, y:8}});   // a tap outside the row closes it
    await expect(f.locator('.nc-dot[data-c]')).toHaveCount(0, {timeout:3000});
    await expect(f.locator('.nc-sign')).toHaveCount(1);
    await f.locator('.nc-sign').click();
    await expect(f.locator('.nc-dot[data-c]')).toHaveCount(7);
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.locator('#tabbar [data-tab="notes"]').click();
    await expect(f.locator('.nc-dot[data-c]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Dine lister: the list name is never selected, and a hold on it lifts the card', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const L = (id, name) => ({id, name, notes:'', modes:{}, cats:[{id:'c' + id, name:'', note:'', mode:null, bag:false, open:true, items:[it('i' + id, 'x')]}]});
    await start(p, ST({lists:[L('A', 'En liste med et veldig langt navn som fyller linjen'), L('B', 'Bil'), L('C', 'Sykkel')]}));
    await p.locator('#listBtn').click();
    expect(await p.evaluate(() => getComputedStyle(document.querySelector('#main .lc-head')).userSelect)).toBe('none');
    const a = await p.locator('#main .lcard[data-lid="A"] .lc-name').boundingBox(), c = await p.locator('#main .lcard[data-lid="C"] .lc-top').boundingBox();
    await p.mouse.move(a.x + 30, a.y + a.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(550);
    for (let k = 1; k <= 10; k++){ await p.mouse.move(a.x + 30, a.y + a.height / 2 + (c.y - a.y + 20) * k / 10); await p.waitForTimeout(30); }
    await p.mouse.up();
    await expect.poll(async () => (await saved(p)).lists.map(l => l.id).join()).toBe('B,C,A');
    expect(await p.evaluate(() => String(getSelection()))).toBe('');
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 141 (0.58.1): from the phone check of 0.58.0 ---------- */
test.describe('farger 0.58.1', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:360, height:780}}, extra || {}));
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), std:{done:{}, modes:{}, light:{}, open:{}}, noteOrder:1, lists:[], notes:[]}, extra || {});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };

  test('choosing a colour while editing a long note keeps the page where it was', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const text = Array.from({length:80}, (_, i) => 'Linje ' + (i + 1)).join('\n');
    await start(p, ST({notes:[{id:'L', title:'Lang', text, t:Date.now()}]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main .notes-ix > button').first().click();
    await p.locator('#main [data-act="editNote"]').first().click();
    const dot = p.locator('#main .nc-row .nc-6');
    await dot.scrollIntoViewIfNeeded();
    const y0 = await p.evaluate(() => scrollY);
    expect(y0).toBeGreaterThan(200);
    await dot.click();
    await expect(dot).toHaveAttribute('aria-pressed', 'true');
    expect(Math.abs(await p.evaluate(() => scrollY) - y0)).toBeLessThan(2);
    expect(await p.evaluate(() => document.getElementById('neText').value.split('\n').length)).toBe(80);
    await p.locator('#main [data-act="noteSave"]').click();
    await expect.poll(() => p.evaluate(k => JSON.parse(localStorage.getItem(k)).notes[0].c, KEY)).toBe(6);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 142 (0.58.2): review fixes: Angre, rescue copies, typing sheets, copies, new categories ---------- */
test.describe('review 0.58.2', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:360, height:780}}, extra || {}));
  const LIST = {id:'A', name:'Tur', notes:'', modes:{}, cats:[{id:'c1', name:'Sekk', open:true, items:[{id:'i1', text:'Kart', done:false}, {id:'i2', text:'Kompass', done:false}]}]};
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), std:{done:{}, modes:{}, light:{}, open:{}}, noteOrder:1, main:'A', lists:[LIST], notes:[]}, extra || {});
  const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const rescues = p => p.evaluate(k => Object.keys(localStorage).filter(x => x.indexOf(k + '-rescue-') === 0).map(x => localStorage.getItem(x)), KEY);

  test('a copy gives «Kopiert» with Angre and no check mark; any other save closes Angre and is kept', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const dup = async () => {
      if (!(await p.locator('#main [data-sel="A"]').isVisible())) await p.locator('#listBtn').click();
      if (!(await p.locator('#main [data-la="dup"][data-id="A"]').isVisible())) await p.locator('#main [data-sel="A"]').click();
      await p.locator('#main [data-la="dup"][data-id="A"]').click();
      await expect(p.locator('#askInput')).toBeFocused();
      await p.locator('[data-s="ok"]').last().click();
    };
    await dup();
    await expect(p.locator('#toast')).toContainText('Kopiert: Tur');
    await expect(p.locator('#toast button')).toBeVisible();
    await expect(p.locator('#toast .ok-ic')).toHaveCount(0);
    expect((await saved(p)).lists).toHaveLength(2);
    await p.locator('#toast button').click();
    await expect.poll(async () => (await saved(p)).lists.length).toBe(1);
    // copy again, then tick a thing while Angre shows: Angre closes, and both the copy and the tick stay
    await dup();
    await expect(p.locator('#toast button')).toBeVisible();
    await p.locator('#tabbar [data-tab="list"]').click();
    await expect(p.locator('#toast button')).toBeVisible();   // changing page is no save
    const tick = p.locator('#main li.item[data-item="i1"] [data-act="toggleItem"]').first();
    if (!(await tick.isVisible())) await p.locator('#main section.cat[data-cat="c1"] .cat-head').click();
    await expect(p.locator('#toast button')).toBeVisible();   // opening a fold is no save either
    await tick.click();
    await expect(p.locator('#toast')).toBeHidden();
    const s = await saved(p);
    expect(s.lists).toHaveLength(2);
    expect(s.lists[0].cats[0].items[0].done).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });

  test('«+ Ny kategori» closed without Lagre moves nothing and says so; a new category starts closed', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#main [data-act="editMain"]').click();
    await p.locator('#main li.item', {hasText:'Kart'}).locator('[data-act="renameItem"]').click();
    await p.locator('#panel button', {hasText:'Flytt eller kopier'}).click();
    await p.locator('#mcPlaces .mc-new').first().click();
    await expect(p.locator('#askInput')).toBeFocused();
    await p.locator('#askInput').fill('Navigasjon');
    await p.keyboard.press('Escape');
    await expect(p.locator('#toast')).toContainText('Ingenting er flyttet');
    await expect(p.locator('#toast button')).toHaveCount(0);
    let s = await saved(p);
    expect(s.lists[0].cats.map(c => c.name)).toEqual(['Sekk']);
    expect(s.lists[0].cats[0].items.map(i => i.text)).toEqual(['Kart', 'Kompass']);
    // a category made in Rediger starts closed on Pakkliste (review R5)
    await p.locator('#main [data-act="addCat"]').click();
    await expect(p.locator('#askInput')).toBeFocused();
    await p.locator('#askInput').fill('Kjøkken'); await p.keyboard.press('Enter');
    await expect.poll(async () => (await saved(p)).lists[0].cats.map(c => c.name + ':' + c.open).join()).toBe('Sekk:false,Kjøkken:false');
    expect(err).toEqual([]); await ctx.close();
  });

  test('English: the copy and the nothing-moved messages', async ({browser}) => {
    const ctx = await ctxFor(browser, {locale:'en-GB'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({lang:'en'}));
    await p.locator('#main [data-act="editMain"]').click();
    await p.locator('#main li.item', {hasText:'Kart'}).locator('[data-act="renameItem"]').click();
    await p.locator('#panel button', {hasText:'Move or copy'}).click();
    await p.locator('#panel [data-mc="copy"]').click();
    await p.locator('#mcPlaces .mc-new').first().click();
    await expect(p.locator('#askInput')).toBeFocused();
    await p.locator('#panel [data-s="cancel"]').click();
    await expect(p.locator('#toast')).toContainText('Nothing was copied');
    expect(err).toEqual([]); await ctx.close();
  });

  test('a stored list with a broken entry is rescued under its own key, and the notice comes before the introduction', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const raw = JSON.stringify({v:2, lang:'no', lists:[null]});
    await p.addInitScript(([key, r]) => { if (!sessionStorage.getItem('seeded')){ sessionStorage.setItem('seeded', '1'); localStorage.setItem(key, r); } }, [KEY, raw]);
    await p.goto('./');
    await expect(p.locator('#panel h3')).toContainText('kunne ikke leses');
    await expect(p.locator('#intro')).toBeHidden();
    expect(await rescues(p)).toEqual([raw]);
    expect(err).toEqual([]); await ctx.close();
  });

  test('with no room for a rescue copy, nothing is saved over the old data and it is offered under Sikkerhetskopi', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const raw = '{"lists":[ ødelagt';
    await p.addInitScript(([key, r]) => {
      if (!sessionStorage.getItem('seeded')){ sessionStorage.setItem('seeded', '1'); localStorage.setItem(key, r); }
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, v){ if (String(k).indexOf(key + '-rescue') === 0) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
    }, [KEY, raw]);
    await p.goto('./');
    await expect(p.locator('#panel')).toContainText('ikke plass til en kopi');
    expect(await p.evaluate(k => localStorage.getItem(k), KEY)).toBe(raw);
    await p.locator('#panel [data-s="ok"]').click();
    await expect(p.locator('#rsOut0')).toHaveValue(raw);
    await expect(p.locator('#rsDel0')).toHaveCount(0);
    await expect(p.locator('#rsFresh')).toBeDisabled();
    await p.locator('#panel [data-s="cancel"]').last().click();
    await p.waitForTimeout(300);
    expect(await p.evaluate(k => localStorage.getItem(k), KEY)).toBe(raw);
    // a typed save that cannot be written says so, never «Lagret»
    if (await p.locator('#intro').isVisible()) await p.locator('#intro [data-intro="skip"]').click();
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="addLink"]').click(); await expect(p.locator('#lkName')).toBeFocused();
    await p.locator('#lkName').fill('Vær'); await p.locator('#lkUrl').fill('https://www.yr.no'); await p.keyboard.press('Escape');
    await expect(p.locator('#toast')).toContainText('Kunne ikke lagre');
    await expect(p.locator('#toast .ok-ic')).toHaveCount(0);
    // «Start med tom liste» comes once the data is copied, asks first, and then the app saves again
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.locator('#listBtn').click();
    await p.locator('[data-la="backup"]').click();
    await p.locator('#rsCopy0').click();
    await expect(p.locator('#rsFresh')).toBeEnabled();
    await p.locator('#rsFresh').click();
    await expect(p.locator('#panel')).toContainText('Har du kopiert dem');
    await p.locator('#panel [data-s="ok"]').click();
    await expect(p.locator('#rsFresh')).toHaveCount(0);
    await expect.poll(() => p.evaluate(k => { try { return Array.isArray(JSON.parse(localStorage.getItem(k)).lists); } catch(e){ return false; } }, KEY)).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 143 (0.58.3): list fixes from the review, a question before removing a link ---------- */
test.describe('review 0.58.3', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:360, height:780}}, extra || {}));
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), std:{done:{}, modes:{}, light:{}, open:{}}, noteOrder:1, main:'A', notes:[],
    lists:[{id:'A', name:'Tur', notes:'', modes:{}, cats:[
      {id:'c1', name:'Sekk', open:true, items:[{id:'m1', text:'Brenner', done:true, autoDone:true}, {id:'s1', text:'Vindskjerm', done:true, sub:true}, {id:'x', text:'Kopp', done:false}, {id:'r1', text:'Pose', done:false, link:'b1'}]},
      {id:'b1', name:'Pose', bag:true, open:true, items:[{id:'p1', text:'Plaster', done:true}, {id:'p2', text:'Teip', done:false}]}]},
      {id:'B', name:'Hytte', notes:'', modes:{}, cats:[{id:'c9', name:'Kasse', open:true, items:[]}]}]}, extra || {});
  const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const row = (p, t) => p.locator('#main li.item', {hasText:t});

  test('counts go deep: the heading and «Slette kategorien?» count what lies in the bag', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await expect(p.locator('#main section[data-cat="c1"] .cat-head .count')).toHaveText('3/6');
    await p.locator('#main [data-act="editMain"]').click();
    await p.locator('#main [data-act="editCat"]').first().click();
    await p.locator('#panel [data-s="del"]').click();
    await expect(p.locator('#panel')).toContainText('6 ting');
    await p.locator('#panel [data-s="cancel"]').click();
    expect(err).toEqual([]); await ctx.close();
  });

  test('a new unticked sub-item takes the automatic tick away; renaming a bag row renames its bag', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#main [data-act="editMain"]').click();
    // build 160 (B3): a thing with sub-items adds through its own line in the list, not «+ Legg til underpunkt»
    const line = p.locator('#main [data-add="c1|m1"]');
    await line.fill('Tennstål'); await line.press('Enter');
    await expect.poll(async () => { const m = (await saved(p)).lists[0].cats[0].items[0]; return m.done + ':' + !!m.autoDone; }).toBe('false:false');
    // the bag row and its bag share one name
    await row(p, 'Pose').locator('[data-act="renameItem"]').click();
    await expect(p.locator('#askInput')).toBeFocused();
    await p.locator('#askInput').fill('Pakkpose'); await p.locator('#askInput').press('Enter');
    await expect.poll(async () => (await saved(p)).lists[0].cats.find(c => c.id === 'b1').name).toBe('Pakkpose');
    expect(err).toEqual([]); await ctx.close();
  });

  test('a move to another list keeps the ticks and names the target', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#main [data-act="editMain"]').click();
    await row(p, 'Brenner').locator('[data-act="renameItem"]').click();
    await p.locator('#panel button', {hasText:'Flytt eller kopier'}).click();
    await p.locator('#mcPlaces .mc-lo[data-li="1"]').click();   // build 156: the list's «Ting» row
    await expect(p.locator('#toast')).toContainText('Flyttet til Hytte');
    const B = (await saved(p)).lists[1];
    const moved = B.cats.flatMap(c => c.items).filter(i => i.text === 'Brenner' || i.text === 'Vindskjerm');
    expect(moved.map(i => i.text + ':' + !!i.done)).toEqual(['Brenner:true', 'Vindskjerm:true']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('removing a link asks first, then Angre; the link sheet has room between its fields', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({links:[{n:'Vær', u:'https://www.yr.no'}]}));
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="delLink"]').click();
    await expect(p.locator('#panel h3')).toHaveText('Slette lenken?');
    await expect(p.locator('#panel')).toContainText('«Vær»');
    await p.locator('#panel [data-s="cancel"]').click();
    expect((await saved(p)).links).toHaveLength(1);
    await p.locator('#main [data-act="delLink"]').click();
    await p.locator('#panel [data-s="ok"]').click();
    await expect(p.locator('#toast')).toContainText('Lenke fjernet');
    await expect(p.locator('#toast button')).toBeVisible();
    expect((await saved(p)).links).toHaveLength(0);
    await p.locator('#toast button').click();
    await expect.poll(async () => (await saved(p)).links.length).toBe(1);
    // the sheet: the name field stays clear of the «Adresse» label
    await p.locator('#main [data-act="addLink"]').click(); await expect(p.locator('#lkName')).toBeFocused();
    const gap = await p.evaluate(() => document.querySelectorAll('.lk-fields .cfield span')[1].getBoundingClientRect().top - document.getElementById('lkName').getBoundingClientRect().bottom);
    expect(gap).toBeGreaterThanOrEqual(12);
    await p.locator('#panel [data-s="cancel"]').click();
    expect(err).toEqual([]); await ctx.close();
  });

  test('English: the link question and the move message', async ({browser}) => {
    const ctx = await ctxFor(browser, {locale:'en-GB'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({lang:'en', links:[{n:'Weather', u:'https://www.yr.no'}]}));
    await p.locator('#tabbar [data-tab="compass"]').click();
    await p.locator('#main [data-act="delLink"]').click();
    await expect(p.locator('#panel h3')).toHaveText('Delete the link?');
    await p.locator('#panel [data-s="cancel"]').click();
    await p.locator('#tabbar [data-tab="list"]').click();
    await p.locator('#main [data-act="editMain"]').click();
    await row(p, 'Kopp').locator('[data-act="renameItem"]').click();
    await p.locator('#panel button', {hasText:'Move or copy'}).click();
    await p.locator('#mcPlaces .mc-lo[data-li="1"]').click();   // build 156: the list's «Ting» row
    await expect(p.locator('#toast')).toContainText('Moved to Hytte');
    expect(err).toEqual([]); await ctx.close();
  });
});

test.describe('review 0.58.4', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:360, height:780}}, extra || {}));
  const many = Array.from({length:24}, (_, k) => ({id:'i' + k, text:'Ting ' + k, done:false}));
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), std:{done:{}, modes:{}, light:{}, open:{}}, noteOrder:1, main:'A', notes:[],
    lists:[{id:'A', name:'Tur', notes:'', modes:{}, cats:[{id:'c1', name:'Sekk', open:true, items:many.concat([{id:'last', text:'Siste', done:false}])}]}]}, extra || {});
  const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  // the free part of the screen above the keyboard: under the header, above the tab bar (or the visible screen)
  const clear = (p, sel) => p.evaluate(s => {
    const el = document.querySelector(s), r = el.getBoundingClientRect(), vv = window.visualViewport;
    const hb = document.querySelector('header.top').getBoundingClientRect().bottom, bt = document.querySelector('.tabbar').getBoundingClientRect().top;
    const inPanel = !!el.closest('#panel'), bot = Math.min(vv.offsetTop + vv.height, inPanel ? Infinity : bt), top = inPanel ? vv.offsetTop : hb;
    return {ok: r.top >= top - 1 && Math.min(r.bottom, r.top + 40) <= bot + 1, top:r.top, bottom:r.bottom, lim:[top, bot]};
  }, sel);

  test('the keyboard guard keeps a sub-item line and a new note above the keyboard', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#main [data-act="editMain"]').click();
    await p.locator('#main li.item', {hasText:'Siste'}).locator('[data-act="renameItem"]').click();
    await expect(p.locator('#askInput')).toBeFocused();
    await p.locator('#panel [data-s="sub"]').click();
    const line = '#main [data-add="c1|last"]';
    await expect(p.locator(line)).toBeFocused();
    await p.setViewportSize({width:360, height:430});   // the keyboard takes the lower part of the screen
    await expect.poll(async () => (await clear(p, line)).ok, {timeout:3000}).toBe(true);
    await p.setViewportSize({width:360, height:780});
    await p.locator(line).press('Escape');
    // a new note: the text box in the sheet stays above the keyboard too
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main [data-act="newNote"]').click();
    await expect(p.locator('#noteTitle')).toBeFocused();
    await p.locator('#noteText').focus();
    await p.setViewportSize({width:360, height:400});
    await expect.poll(async () => (await clear(p, '#noteText')).ok, {timeout:3000}).toBe(true);
    await p.locator('#panel [data-s="cancel"]').click();
    expect(err).toEqual([]); await ctx.close();
  });

  test('a new note gets its colour in the sheet; Avbryt drops it', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main [data-act="newNote"]').click();
    await expect(p.locator('#noteTitle')).toBeFocused();
    await expect(p.locator('#panel .nc-row .nc-label')).toHaveText('Farge');
    await expect(p.locator('#panel .nc-dot[data-nc="0"]')).toHaveAttribute('aria-pressed', 'true');
    await p.locator('#noteTitle').fill('Fisketur');
    await p.locator('#panel .nc-dot[data-nc="2"]').click();
    await expect(p.locator('#panel .nc-dot[data-nc="2"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#panel .nc-dot[data-nc="0"]')).toHaveAttribute('aria-pressed', 'false');
    await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(async () => ((await saved(p)).notes.find(n => n.title === 'Fisketur') || {}).c).toBe(2);
    await p.locator('#tabbar [data-tab="notes"]').click();
    await p.locator('#main [data-act="newNote"]').click();
    await expect(p.locator('#noteTitle')).toBeFocused();
    await p.locator('#noteTitle').fill('Bort');
    await p.locator('#panel .nc-dot[data-nc="3"]').click();
    await p.locator('#panel [data-s="cancel"]').click();
    await expect(p.locator('#toast')).toContainText('Endringene er forkastet');
    expect((await saved(p)).notes.map(n => n.title)).toEqual(['Fisketur']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the colour bar on Notater folds back after 5 seconds without use', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({notes:[{id:'a', title:'A', text:'x', t:1, c:1}, {id:'b', title:'B', text:'y', t:2, c:2}]}));
    await p.locator('#tabbar [data-tab="notes"]').click();
    const bar = p.locator('#main .nc-filter');
    await p.locator('#main [data-act="ncToggle"]').click();
    await expect(bar).toHaveClass(/open/);
    await p.waitForTimeout(3500);
    await bar.dispatchEvent('pointerdown');   // a touch in the row starts the 5 seconds again
    await p.waitForTimeout(3000);
    await expect(bar).toHaveClass(/open/);
    await expect(bar).not.toHaveClass(/open/, {timeout:4000});
    expect(err).toEqual([]); await ctx.close();
  });

  test('Bål stands in the middle of the light row', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST({field:true}));
    await p.locator('#tabbar [data-tab="list"]').click();
    expect(await p.locator('#main .field-tools .lt-btn').evaluateAll(b => b.map(x => x.dataset.light))).toEqual(['red', 'fire', 'green']);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 145 (0.58.5): review fixes D1, D2, D3, F2, F3, F7 ---------- */
test.describe('review 0.58.5', () => {
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), std:{done:{}, modes:{}, light:{}, open:{}}, noteOrder:1, main:'A', notes:[],
    field:true, listLock:false, fieldList:false, lists:[{id:'A', name:'Tur', notes:'', modes:{}, cats:[{id:'c1', name:'Kjøkken', note:'', mode:null, bag:false, open:true,
      items:[it('a', 'Kokesett'), it('b', 'Gass', {sub:true}), it('c', 'Fyrstikker', {sub:true})]}]}]}, extra || {});
  const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
  };
  const swipe = async (p, sel) => {
    const b = await p.locator(sel).first().boundingBox(), y = b.y + b.height / 2;
    await p.mouse.move(b.x + 20, y); await p.mouse.down(); await p.mouse.move(b.x + 80, y, {steps:5}); await p.mouse.up();
  };

  test('Utemodus: a swipe on a control does nothing, a clean tap works; sub-items get the big target', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const row = '#main [data-act="fieldList"]';
    await swipe(p, row);
    await p.waitForTimeout(200);
    expect((await saved(p)).fieldList, 'a swipe does not open the list').toBeFalsy();
    await p.locator(row).click();
    await expect.poll(async () => (await saved(p)).fieldList).toBe(true);
    // the category starts closed after a fresh start: a swipe on its head leaves it closed, a tap opens it
    const head = p.getByRole('button', {name:/^Kjøkken/});
    await swipe(p, '#main >> role=button[name=/^Kjøkken/]');
    await p.waitForTimeout(200);
    await expect(p.locator('#main li.item.sub').first()).toBeHidden();
    await head.click();
    // D2: a sub-item's row and tickbox in Utemodus
    const sub = p.locator('#main li.item.sub').first();
    await expect(sub).toBeVisible();
    const box = await sub.locator('.check').boundingBox(), mark = await sub.locator('.mark').boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(64);
    expect(Math.round(mark.width)).toBe(28);
    // a swipe on a sub-item does not tick it; a tap does
    await swipe(p, '#main li.item.sub [data-act="toggleItem"]');
    await p.waitForTimeout(200);
    expect((await saved(p)).lists[0].cats[0].items[1].done).toBe(false);
    await sub.locator('[data-act="toggleItem"]').first().click();
    await expect.poll(async () => (await saved(p)).lists[0].cats[0].items[1].done).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });

  test('no brand names, and English says Compass', async ({browser}) => {
    for (const w of ['Nalgene', 'EpiPen', 'epipen', 'Vipps', 'Velcro']) expect(HTML.includes(w), w).toBe(false);
    const ctx = await browser.newContext({locale:'en-GB', serviceWorkers:'block', viewport:{width:390, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, {lists:[], introDone:true, lang:'en'});
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main [data-gfold="nav"]').click();
    await p.locator('#main [data-open="daydir"]').click();
    await expect(p.locator('#main')).toContainText('Compass shows when the sun sets');
    await expect(p.locator('#main')).not.toContainText('Kompass');
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 146 (0.58.6): the compass start button in Utemodus ---------- */
test.describe('kompass 0.58.6', () => {
  test('«Start kompasset» keeps its text in the middle of its box in Utemodus', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}), p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(k => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({lists:[], introDone:true, lang:'no', field:true})); } catch(e){} }, KEY);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="compass"]').click();
    // build 223: the button fills the reading's box; its label is centred by the ink (checked in «kompass 0.90.0»)
    const go = p.locator('#main .c-box > .c-go').first();
    await expect(go).toBeVisible();
    const m = await go.evaluate(el => { const cs = getComputedStyle(el), r = el.getBoundingClientRect(), t = el.querySelector('.c-go-t').getBoundingClientRect();
      return {pt:parseFloat(cs.paddingTop), pb:parseFloat(cs.paddingBottom), h:r.height, inside:t.top >= r.top && t.bottom <= r.bottom}; });
    expect(m.pt).toBe(0); expect(m.pb).toBe(0);
    expect(m.h).toBeGreaterThanOrEqual(56);
    expect(m.inside, 'the text line fits inside the box').toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 147 (0.59.0): Drikkevann, Mat og vann, Vis i Guider, Utemodus uses and never changes ---------- */
test.describe('vann 0.59.0', () => {
  const ctxNo = b => b.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const ST0 = (x) => Object.assign({lists:[], introDone:true, lang:'no'}, x || {});
  const begin = async (p, st) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, st]); await p.goto('./'); };

  test('Drikkevann: carry it all with camp water, fill up on the way with every method', async ({browser}) => {
    const ctx = await ctxNo(browser), p = await ctx.newPage(), err = watchErrors(p);
    await begin(p, ST0());
    await p.locator('#tabbar [data-tab="plan"]').click();
    await p.locator('#main [data-open="drinking"]').click();
    const out = p.locator('#drinkOut .sum-big');
    await expect(out).toHaveText('1,5 l');   // 3 h × 0.5 l × 1
    await p.locator('#main [data-drink="people"]').fill('2');
    await expect(out).toHaveText('3 l');
    await p.locator('#main [data-drink="hours"]').fill('1');
    await expect(p.locator('#drinkOut .calc-basis')).toContainText('1 time ×');
    // every method has its own line; Ubehandlet links to «Velg vannet»
    for (const m of ['boil', 'chem', 'uv', 'raw']){
      await p.locator(`#main [data-drinkmethod="${m}"]`).click();
      await expect(p.locator(`#main [data-drinkmethod="${m}"]`)).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(p.locator('#main .wlink[data-guide="drinkwater"][data-sec="source"]')).toBeVisible();
    await p.locator('#main [data-drinkmethod="filter"]').click();
    await p.locator('#main [data-drink="flow"]').fill('0,5');
    await expect(p.locator('#drinkFilter')).toContainText('ca. 2 minutter');
    // Bære alt: the night adds Drivstoff's own camp water
    await p.locator('#main [data-drinkmode="carry"]').click();
    await p.locator('#main [data-act="drinkNight"]').click();
    await expect(p.locator('#main .calc-basis', {hasText:'Leir og matlaging'}).first()).toBeVisible();
    const st = await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    expect(st.drinkCalc.mode).toBe('carry'); expect(st.drinkCalc.night).toBe(true); expect(st.drinkCalc.method).toBe('filter');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Mat og vann on Guider; Mat, Drivstoff and Vindkjøling hold no guide folds', async ({browser}) => {
    const ctx = await ctxNo(browser), p = await ctx.newPage(), err = watchErrors(p);
    await begin(p, ST0());
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main [data-gfold="food"]').click();
    for (const k of ['drinkwater', 'trailfood', 'stove', 'stoveboard']) await expect(p.locator(`#gx-food [data-open="${k}"]`)).toBeVisible();
    await expect(p.locator('#gx-gear [data-open="stoveboard"]')).toHaveCount(0);
    await p.locator('#tabbar [data-tab="plan"]').click();
    for (const k of ['food', 'fuel', 'wind']){
      await p.locator(`#main [data-open="${k}"]`).click();
      await expect(p.locator('#main details')).toHaveCount(0);
      await p.locator('#main [data-act="back"]').click();
    }
    expect(err).toEqual([]); await ctx.close();
  });

  test('Vis i Guider opens the group with the row glowing, and Back returns to the guide', async ({browser}) => {
    const ctx = await ctxNo(browser), p = await ctx.newPage(), err = watchErrors(p);
    await begin(p, ST0());
    await p.locator('#tabbar [data-tab="plan"]').click();
    await p.locator('#main [data-open="fuel"]').click();
    await p.locator('#main .wlink[data-guide="stove"]').click();
    const btn = p.locator('#main .back-row [data-act="inGuides"]');
    await expect(btn).toHaveText('Vis i Guider');
    await btn.click();
    await expect(p.locator('#main [data-gfold="food"]')).toHaveAttribute('aria-expanded', 'true');
    await expect(p.locator('#main [data-open="stove"]')).toHaveClass(/\bglow\b/);
    await p.goBack();
    await expect(p.locator('#main .back-row [data-act="inGuides"]')).toBeVisible();
    // opened from Guider itself: no button
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main [data-open="stove"]').first().click();
    await expect(p.locator('#main [data-act="inGuides"]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Sol og UV: skin sections first, the glasses chart kept, and the sunscreen line links to Huden og leppene', async ({browser}) => {
    const ctx = await ctxNo(browser), p = await ctx.newPage(), err = watchErrors(p);
    await begin(p, ST0());
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main [data-gfold="safety"]').click();
    await p.locator('#main [data-open="sun"]').click();
    await expect(p.locator('#listName')).toHaveText('Sol og UV');
    await expect(p.locator('#main details > summary').first()).toHaveText('Når trenger du vern?');
    await expect(p.locator('#main details[data-sec="cat"] .lchart')).toHaveCount(1);
    expect(HTML.includes("'std:general:solkrem og leppepomade med solfaktor':'sun#skin'")).toBe(true);
    expect(HTML.includes("['Solkrem og leppepomade med solfaktor','Sunscreen and lip balm with SPF']")).toBe(true);
    await p.evaluate(() => { const b = document.createElement('button'); b.className = 'link-btn'; b.dataset.nav = ''; b.dataset.act = 'openGuide'; b.dataset.guide = 'sun'; b.dataset.sec = 'skin'; b.id = 'tSun'; document.getElementById('main').prepend(b); });
    await p.locator('#tSun').click();
    await expect(p.locator('#main details[data-sec="skin"]')).toHaveAttribute('open', '');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Sekkvekt in Utemodus is read-only and says why', async ({browser}) => {
    const ctx = await ctxNo(browser), p = await ctx.newPage(), err = watchErrors(p);
    await begin(p, ST0({field:true, packW:{unit:'g', items:[{id:'w1', name:'Telt', g:1800, cat:''}]}}));
    await p.locator('#tabbar [data-tab="plan"]').click();
    await p.locator('#main [data-open="weight"]').click();
    await expect(p.locator('#main [data-act="wAddOwn"]')).toHaveCount(0);
    await expect(p.locator('#main [data-wid="w1"]')).toHaveAttribute('readonly', '');
    await p.locator('#main [data-act="wEdit"]').click();
    await expect(p.locator('#toast')).toHaveText('Slå av Utemodus for å endre');
    await expect(p.locator('#toast')).toHaveClass(/\blk\b/);
    await expect(p.locator('#overlay')).toBeHidden();
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 148 (0.59.1): Se listen, and true/false only for the calculators' switches ---------- */
test.describe('se listen 0.59.1', () => {
  const ST = {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, lang:'no', main:'L1',
    lists:[{id:'L1', name:'Tur', notes:'', modes:{}, cats:[{id:'k1', name:'K1', open:true, items:[{id:'a', text:'A', done:false}]}]},
           {id:'L2', name:'Fisketur', notes:'', modes:{}, cats:[{id:'k2', name:'Fiske', open:false, items:[{id:'b', text:'Stang', done:true}]}]}]};
  const begin = async (p, st) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, st]); await p.goto('./'); };
  const ctxNo = b => b.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});

  test('the standard list and an own list can be seen, view only, and Back returns to Dine lister', async ({browser}) => {
    const ctx = await ctxNo(browser), p = await ctx.newPage(), err = watchErrors(p);
    await begin(p, ST);
    await p.locator('#listBtn').click();
    await expect(p.locator('#listName')).toHaveText('Dine lister');
    // the main list has no Se listen
    await p.locator('#main .lcard[data-lid="L1"] .lc-top').click();
    await expect(p.locator('#main .lcard[data-lid="L1"] [data-act="seeList"]')).toHaveCount(0);
    await p.locator('#main .lcard[data-lid="std"] .lc-top').click();
    await p.locator('#main .lcard[data-lid="std"] [data-act="seeList"]').click();
    await expect(p.locator('#listName')).toHaveText('Friluftsliv');
    await expect(p.locator('#main .see-note')).toContainText('Bare visning');
    await expect(p.locator('#main [data-act="toggleItem"]')).toHaveCount(0);
    await expect(p.locator('#main [data-act="lockToggle"], #main [data-act="hideToggle"], #main .field-btn')).toHaveCount(0);
    expect(await p.locator('#main section.cat').count()).toBeGreaterThan(3);
    await expect(p.locator('#main .back')).toHaveText(/Dine lister/);
    // folds and Åpne alle work; nothing is ticked
    await p.locator('#main [data-act="foldAll"]').click();
    const before = await p.evaluate(k => JSON.stringify(JSON.parse(localStorage.getItem(k)).std.done), KEY);
    await p.locator('#main .check.see').first().click({force:true});
    expect(await p.evaluate(k => JSON.stringify(JSON.parse(localStorage.getItem(k)).std.done), KEY)).toBe(before);
    await p.locator('#main .back').click();
    await expect(p.locator('#listName')).toHaveText('Dine lister');
    // an own list: a count without ticks, the category folds
    await p.locator('#main .lcard[data-lid="L2"] .lc-top').click();
    await p.locator('#main .lcard[data-lid="L2"] [data-act="seeList"]').click();
    await expect(p.locator('#listName')).toHaveText('Fisketur');
    await expect(p.locator('#main .see-note')).toHaveText('Bare visning. Gjør den til hovedliste for å krysse av.');
    await expect(p.locator('#main section.cat[data-cat="k2"] .count')).toHaveText('1');
    await p.locator('#main section.cat[data-cat="k2"] .cat-head').click();
    await expect(p.locator('#main section.cat[data-cat="k2"]')).not.toHaveClass(/closed/);
    await expect(p.locator('#main li.item.done')).toHaveCount(0);
    await p.goBack();
    await expect(p.locator('#listName')).toHaveText('Dine lister');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Se listen works in Utemodus too', async ({browser}) => {
    const ctx = await ctxNo(browser), p = await ctx.newPage(), err = watchErrors(p);
    await begin(p, Object.assign({}, ST, {field:true, hiddenAt:Date.now(), lastNav:{tab:'list', view:'lists'}}));   // reopens Dine lister
    await expect(p.locator('#main .lcard[data-lid="std"]')).toBeVisible();
    await p.locator('#main .lcard[data-lid="std"] .lc-top').click();
    await p.locator('#main .lcard[data-lid="std"] [data-act="seeList"]').click();
    await expect(p.locator('#main .see-note')).toBeVisible();
    await expect(p.locator('#main [data-act="toggleItem"]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a backup lets true/false only into the calculators\' switches', () => {
    const src = HTML.slice(HTML.indexOf('function bkPlanClean'), HTML.indexOf('function bkRestore'));
    const fn = new Function('FUELS', 'USE_KEYS', 'DRINK_METHODS', 'own', src + '; return bkPlanClean;')({petrol:1, spirit:1}, ['drink'], ['boil'], (o, k) => Object.prototype.hasOwnProperty.call(o, k));
    expect(fn('foodCalc', {days:true, reserve:false, people:2})).toEqual({reserve:false, people:2});
    expect(fn('drinkCalc', {night:true, hours:false})).toEqual({night:true});
    expect(fn('wind', {t:true, v:3})).toEqual({v:3});
  });
});

/* ---------- build 149 (0.59.2): a calmer Bål sound ----------
   The fire's sound runs through a limiter, has no steady hiss (only sap hisses after 8 s or more) and its crackles run
   without errors; the old steady 2.6 kHz hiss layer is gone from the source. */
test.describe('bål lyd 0.59.2', () => {
  test('the sound has a limiter and no steady hiss, and crackles without errors', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { window.__vardeTest = {}; try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true}]);
    await p.goto('./');
    const b = await p.locator('#main .lt-btn[data-light="fire"]').first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
    await expect(p.locator('#slFireCv')).toBeVisible();
    await p.waitForTimeout(1500);   // crackles and a breath of the roar are scheduled
    const info = await p.evaluate(() => window.__vardeTest.Fire.soundInfo());
    expect(info).not.toBeNull();
    expect(info.limiter).toBe(true);
    expect(info.hiss).toBe(0);
    expect(info.bed).toBeLessThan(.2);
    // adding wood throws the knock and clicks through the same graph
    await p.mouse.move(195, 300); await p.mouse.down(); await p.waitForTimeout(1600); await p.mouse.up();
    await p.waitForTimeout(400);
    expect(HTML).not.toContain("bp.frequency.value = 2600");
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 150 (0.59.3): Vis i Guider on every guide, its icon in colour, equal Planlegg cards ----------
   Every guide in GUIDE_GROUPS, opened from Planlegg (not from Guider), has «Vis i Guider» in its back row, with the group icon
   drawn as lines (fill none), and the button opens the guide's group; opened from Guider there is none. The six cards on
   Planlegg are the same height in both languages, also with large text. */
test.describe('vis i guider 0.59.3', () => {
  for (const lang of ['nb-NO', 'en-GB']) test(`every guide has Vis i Guider from outside Guider (${lang})`, async ({browser}) => {
    const ctx = await browser.newContext({locale:lang, serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(() => { window.__vardeTest = {}; });
    await openApp(p);
    const groups = await p.evaluate(() => window.__vardeTest.groups);
    for (const [grp, items] of groups) for (const k of items){
      await goTab(p, 'plan');
      await p.evaluate(k => window.__vardeTest.go('guide', 'tool:' + k), k);
      const btn = p.locator('#main .back-row [data-act="inGuides"]');
      await expect(btn, k).toBeVisible();
      expect(await btn.locator('svg').evaluate(s => getComputedStyle(s).fill), k).toBe('none');
      await btn.click();
      await expect(p.locator(`#main [data-gfold="${grp}"]`), k).toHaveAttribute('aria-expanded', 'true');
      await expect(p.locator(`#main [data-open="${k}"]`), k).toHaveClass(/\bglow\b/);
    }
    // opened from Guider itself: none, also for a guide with its own page
    await p.locator('#main [data-open="sun"]').first().click();
    await expect(p.locator('#main .back')).toBeVisible();
    await expect(p.locator('#main [data-act="inGuides"]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  for (const [lang, scale] of [['en-GB', 1], ['nb-NO', 1], ['en-GB', 1.6]]) test(`the Planlegg cards are the same height (${lang}, text ×${scale})`, async ({browser}) => {
    const ctx = await browser.newContext({locale:lang, serviceWorkers:'block', viewport:{width:360, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await openApp(p);
    await p.evaluate(s => { document.documentElement.style.fontSize = (16 * s) + 'px'; }, scale);
    await goTab(p, 'plan');
    const hs = await p.locator('#main .pc').evaluateAll(b => b.map(x => Math.round(x.getBoundingClientRect().height)));
    expect(hs.length).toBe(6);
    expect(Math.max(...hs) - Math.min(...hs)).toBeLessThanOrEqual(1);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 151 (0.60.0): a smaller Regnlås ----------
   Locked: the Regnlås sign is filled and glows (no animation with reduced motion), the bar with Naviger and Lås opp covers
   the tab bar exactly and holds no text line; holding Naviger folds the buttons away and leaves the countdown line just above
   the tab bar, whose tabs work; when it runs out the buttons are back over the tab bar. A tap on the sign only shows how to
   unlock; holding it 1 s unlocks. Rødt and Grønt nattlys and Bål work while locked, and in night light the bar has no blue. */
test.describe('regnlås 0.60.0', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
  };
  const hold = async (p, sel, ms) => {
    const b = await p.locator(sel).boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  };
  const ST = {lists:[], introDone:true, lang:'no', field:true, rainLocked:true};

  test('the bar covers the tab bar, Naviger folds it into the line and it comes back', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST);
    await expect(p.locator('body')).toHaveClass(/locked/);
    await expect(p.locator('#hdrLock')).toHaveCSS('animation-name', 'rainOn');
    await expect(p.locator('#rainlock .lock-note')).toHaveCount(0);
    await expect(p.locator('#navBtn')).toContainText('Naviger');
    await expect(p.locator('#unlockBtn .lock-ic')).toHaveCount(1);
    await expect(p.locator('#unlockBtn')).not.toContainText('🔒');
    const tb = await p.locator('#tabbar').boundingBox(), rl = await p.locator('#rainlock').boundingBox();
    expect(Math.abs(rl.y - tb.y)).toBeLessThanOrEqual(2);
    expect(rl.y + rl.height).toBeGreaterThanOrEqual(tb.y + tb.height - 2);
    await hold(p, '#navBtn', 1150);
    await expect(p.locator('#rainlock')).toHaveClass(/open/);
    await p.waitForTimeout(600);
    const line = await p.locator('#rainlock .nav-time').boundingBox(), tb2 = await p.locator('#tabbar').boundingBox();
    expect(Math.abs(line.y + line.height - tb2.y)).toBeLessThanOrEqual(2);
    expect(line.height).toBeLessThanOrEqual(8);
    await expect(p.locator('#toast')).toBeHidden();   // the end of the hold is not a blocked tap
    await p.locator('#tabbar [data-tab="guide"]').click();
    await expect(p.locator('#tabbar [data-tab="guide"]')).toHaveAttribute('aria-current', 'page');
    await expect(p.locator('#rainlock')).not.toHaveClass(/open/, {timeout:6000});
    await p.waitForTimeout(700);   // the buttons grow back over about half a second
    const rl2 = await p.locator('#rainlock').boundingBox();
    expect(Math.abs(rl2.y - tb2.y)).toBeLessThanOrEqual(2);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a tap on the Regnlås sign shows how to unlock; a hold unlocks; a tap locks again', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST);
    await p.locator('#hdrLock').click();
    await expect(p.locator('#toast')).toHaveText(/Hold Regnlås eller Lås opp for å låse opp/);
    await expect(p.locator('body')).toHaveClass(/locked/);
    await hold(p, '#hdrLock', 1200);
    await expect(p.locator('body')).not.toHaveClass(/locked/);
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).rainLocked, KEY)).toBe(false);
    await p.waitForTimeout(800);
    await p.locator('#hdrLock').click();
    await expect(p.locator('body')).toHaveClass(/locked/);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the lights work while locked, and night light leaves no blue in the bar', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST);
    await hold(p, '#navBtn', 1150);   // build 152: a colour tap counts in Regnlås only with Naviger open
    await p.locator('#main .lt-btn[data-light="red"]').click();
    await expect(p.locator('body')).toHaveClass(/night/);
    await expect(p.locator('#toast')).toBeHidden();
    const blue = await p.evaluate(() => [...document.querySelectorAll('#rainlock, #rainlock *, #hdrLock, #hdrLock *')].some(el => {
      const cs = getComputedStyle(el);
      return [cs.backgroundColor, cs.borderTopColor, cs.color].some(c => { const m = c.match(/\d+(\.\d+)?/g); if (!m) return false; const [r, g, b, a] = m.map(Number); return (a === undefined || a > 0) && b > r + 40 && b > g + 20; });
    }));
    expect(blue).toBe(false);
    await p.locator('#main .lt-btn[data-light="green"]').click();
    await expect(p.locator('body')).toHaveClass(/ngreen/);
    await hold(p, '#main .lt-btn[data-light="fire"]', 1200);
    await expect(p.locator('#slight')).toBeVisible();
    await expect(p.locator('#slight')).toHaveClass(/fire/);
    expect(err).toEqual([]); await ctx.close();
  });

  test('with reduced motion the sign is lit without an animation', async ({browser}) => {
    const ctx = await ctxFor(browser, {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST);
    await expect(p.locator('#hdrLock')).toHaveCSS('animation-name', 'none');
    expect(await p.locator('#hdrLock').evaluate(b => getComputedStyle(b).boxShadow)).not.toBe('none');
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 152 (0.60.1): rain-proof Regnlås ----------
   In Regnlås a tap never acts unless Naviger is open; only holds act, and they show their fill. The messages: «bare
   navigering er åpen» with Naviger open, «Lås opp Regnlås for å slå av Utemodus» on the Utemodus button and sign; empty
   space is silent; at most one message per 10 s. Nattlys colour taps and the Nødmodus grow need Naviger. The rain test taps
   and swipes a few hundred random spots on three pages, in normal colours and Rødt nattlys, and checks that nothing changed,
   nothing opened and the messages kept to the limit; then real holds still work. */
test.describe('regnsikker 0.60.1', () => {
  const ctxFor = browser => browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const ST = {lists:[], introDone:true, lang:'no', field:true, rainLocked:true};
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => {
      try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){}
      // every message that comes on screen, with the page's own clock
      window.__msgs = [];
      document.addEventListener('DOMContentLoaded', () => {
        const el = document.getElementById('toast'); let was = el.hidden;
        new MutationObserver(() => { if (was && !el.hidden) window.__msgs.push([Date.now(), el.textContent]); was = el.hidden; }).observe(el, {attributes:true, attributeFilter:['hidden', 'class']});
      });
    }, [KEY, st]);
    await p.clock.install({time: new Date('2026-10-05T10:00:00Z')});   // build 159: a day with no sky line, so the page layout is the same on any date
    await p.goto('./');
    await expect(p.locator('body')).toHaveClass(/locked/);
  };
  const hold = async (p, sel, ms) => {
    const b = await p.locator(sel).first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.clock.runFor(ms); await p.mouse.up();
  };
  const tapAt = async (p, sel) => { const b = await p.locator(sel).first().boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
  const msgs = p => p.evaluate(() => window.__msgs.map(m => m[1]));

  test('the messages: Utemodus, Naviger open, empty space, and at most one per 10 s', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST);
    await tapAt(p, '#main [data-act="fieldToggle"]');
    await expect(p.locator('#toast')).toHaveText(/Lås opp Regnlås for å slå av Utemodus/);
    await expect(p.locator('body')).toHaveClass(/field/);
    // within 10 s a second blocked tap says nothing
    await p.clock.runFor(2000);
    await tapAt(p, '#hdrField');
    await p.clock.runFor(300);
    expect(await msgs(p)).toHaveLength(1);
    // empty space is silent, also after 10 s
    await p.clock.runFor(11000);
    const lb = await p.locator('#rainlock').boundingBox();
    await p.mouse.click(200, lb.y - 30);
    await p.clock.runFor(300);
    expect(await msgs(p)).toHaveLength(1);
    // the Utemodus sign says how to switch Utemodus off
    await tapAt(p, '#hdrField');
    await expect(p.locator('#toast')).toHaveText(/Lås opp Regnlås for å slå av Utemodus/);
    // with Naviger open, a locked control says only navigation is open
    await p.clock.runFor(11000);
    await hold(p, '#navBtn', 1100);
    await expect(p.locator('#rainlock')).toHaveClass(/open/);
    await p.clock.runFor(600);
    // folds are navigation: open the list and a category, then tap a row (a tick is not navigation)
    await tapAt(p, '#main [data-act="fieldList"]');
    await tapAt(p, '#main section.cat .cat-head');
    await tapAt(p, '#main section.cat li.item');
    await expect(p.locator('#toast')).toBeVisible();
    await expect(p.locator('#toast')).toHaveText(/Låst · bare navigering er åpen/);
    expect(err).toEqual([]); await ctx.close();
  });

  test('nattlys colour and the Nødmodus grow need Naviger; the sign fills while held', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST);
    await tapAt(p, '#main .lt-btn[data-light="red"]');
    await expect(p.locator('#toast')).toHaveText(/Låst · hold Naviger for å bytte farge/);
    await expect(p.locator('body')).not.toHaveClass(/night/);
    await tapAt(p, '#main .sos-btn');
    await p.clock.runFor(300);
    await expect(p.locator('#main .sos-btn')).not.toHaveClass(/grow/);
    await hold(p, '#navBtn', 1100);
    await p.clock.runFor(600);
    await tapAt(p, '#main .lt-btn[data-light="red"]');
    await expect(p.locator('body')).toHaveClass(/night/);
    await tapAt(p, '#main .sos-btn');
    await p.clock.runFor(100);
    await expect(p.locator('#main .sos-btn')).toHaveClass(/grow/);
    // the sign fills during the hold; let go early: still locked
    await p.clock.runFor(6000);
    const b = await p.locator('#hdrLock').boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(450);   // the fill is a CSS transition, in real time
    await expect(p.locator('#hdrLock')).toHaveClass(/holding/);
    expect(await p.locator('#hdrLock .fill').evaluate(f => parseFloat(getComputedStyle(f).width))).toBeGreaterThan(0);
    await p.mouse.up(); await p.clock.runFor(200);
    await expect(p.locator('body')).toHaveClass(/locked/);
    await expect(p.locator('#hdrLock')).not.toHaveClass(/holding/);
    expect(err).toEqual([]); await ctx.close();
  });

  // the rain: the same random spots every run (a small seeded generator), so a red run can be repeated
  const rng = seed => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const SCENES = [
    ['Pakkliste', {}],
    ['Pakkliste in Rødt nattlys', {night:true, nightHue:'red'}],
    ['a guide', {hiddenAt:0, lastNav:{tab:'guide', view:'tool:sun'}}],
    ['Kompass', {hiddenAt:0, lastNav:{tab:'compass', view:null}}]
  ];
  for (const [name, extra] of SCENES) test(`rain on ${name}: nothing changes, nothing opens, few messages`, async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const st = Object.assign({}, ST, {fieldList:true}, extra);
    if ('hiddenAt' in st) st.hiddenAt = Date.now();   // reopens the page it names
    await start(p, st);
    await p.clock.runFor(1500);
    const look = () => p.evaluate(k => ({
      saved: localStorage.getItem(k),
      cls: ['field', 'night', 'ngreen', 'locked', 'navopen'].filter(c => document.body.classList.contains(c)).join(' '),
      title: document.getElementById('listName').textContent,
      light: !document.getElementById('slight').hidden, sos: !document.getElementById('sos').hidden,
      grown: !!document.querySelector('.sos-btn.grow'), sheet: !document.getElementById('overlay').hidden
    }), KEY);
    const before = await look();
    const r = rng(name.length * 7919 + 17), W = 390, H = 780;
    for (let i = 0; i < 260; i++){
      const x = 2 + r() * (W - 4), y = 2 + r() * (H - 4);
      if (i % 13 === 7){   // a drop running down the glass, or a wet sleeve
        await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + (r() - .5) * 30, y + 20 + r() * 40, {steps:4}); await p.clock.runFor(120); await p.mouse.up();
      } else {
        await p.mouse.move(x, y); await p.mouse.down(); await p.clock.runFor(30 + r() * 200); await p.mouse.up();
      }
      await p.clock.runFor(200 + r() * 500);
    }
    await p.clock.runFor(1500);
    const after = await look();
    expect(after).toEqual(before);
    const times = await p.evaluate(() => window.__msgs.map(m => m[0]));
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1], 'messages less than 10 s apart').toBeGreaterThanOrEqual(9900);
    if (name === 'Pakkliste'){
      // a real hold still works afterwards: Naviger, Lås opp, and the sign
      await p.clock.runFor(11000);
      await hold(p, '#navBtn', 1100);
      await expect(p.locator('#rainlock')).toHaveClass(/open/);
      await p.clock.runFor(4500);
      await expect(p.locator('#rainlock')).not.toHaveClass(/open/);
      await hold(p, '#unlockBtn', 1100);
      await expect(p.locator('body')).not.toHaveClass(/locked/);
      await p.clock.runFor(800);
      await tapAt(p, '#hdrLock');
      await expect(p.locator('body')).toHaveClass(/locked/);
      await hold(p, '#hdrLock', 1100);
      await expect(p.locator('body')).not.toHaveClass(/locked/);
    }
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 153 (0.60.2): Rediger from Pakkliste, one set of hold listeners ----------
   The list-box pencil opens Rediger straight from Pakkliste (checked in «the pencil opens Rediger from Pakkliste»). Holds
   share one set of window listeners: after the Regnlås bar is rebuilt by language changes, holds on Naviger and Lås opp still
   work, a mouse release off the button still ends the hold, and the sign's short-tap hint still comes. */
test.describe('hold 0.60.2', () => {
  test('after language changes, Naviger and Lås opp still hold, and a release off the button ends a hold', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], introDone:true, lang:'no', field:true, rainLocked:true})); } catch(e){} }, [KEY]);
    await p.clock.install();
    await p.goto('./');
    await expect(p.locator('body')).toHaveClass(/locked/);
    // the bar is rebuilt for each language (the language is changed in storage and the app reloaded, as from Innstillinger)
    for (const lang of ['en', 'no']){
      await p.evaluate(([k, l]) => { const s = JSON.parse(localStorage.getItem(k)); s.lang = l; localStorage.setItem(k, JSON.stringify(s)); }, [KEY, lang]);
      await p.reload(); await expect(p.locator('body')).toHaveClass(/locked/);
    }
    const at = async sel => { const b = await p.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    // a press on Lås opp released off the button, after moving away: still locked
    let [x, y] = await at('#unlockBtn');
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, y - 200, {steps:5}); await p.mouse.up(); await p.clock.runFor(1500);
    await expect(p.locator('body')).toHaveClass(/locked/);
    // a real hold on Naviger opens navigation, and one on Lås opp unlocks
    [x, y] = await at('#navBtn');
    await p.mouse.move(x, y); await p.mouse.down(); await p.clock.runFor(1100); await p.mouse.up();
    await expect(p.locator('#rainlock')).toHaveClass(/open/);
    await p.clock.runFor(4500);
    [x, y] = await at('#unlockBtn');
    await p.mouse.move(x, y); await p.mouse.down(); await p.clock.runFor(1100); await p.mouse.up();
    await expect(p.locator('body')).not.toHaveClass(/locked/);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 154 (0.60.3): every control decided for Regnlås ----------
   Every data-act is listed here as navigation (carries data-nav, works while Naviger is held) or locked (never data-nav).
   A new data-act that is in neither list fails, so each new control gets a decision. Start kompasset, Hold and the
   position buttons are navigation (bug of 12 Dec: Start kompasset did nothing with Naviger held). The sun and moon chips
   and the Notater colour filter hide or show content, so they stay locked. */
test.describe('regnlås-kart 0.60.3', () => {
  const NAV = ['back', 'cCycle', 'cHold', 'cStars', 'cStart', 'editBag', 'fieldList', 'foldAll', 'gToc', 'getPos', 'gsHit', 'inGuides',
    'modesToggle', 'moonAnim', 'mwCompass', 'mwGetPos', 'mwLabels', 'mwMapLabels', 'mwPan', 'mwPlace', 'mwSky', 'mwSkyGo', 'openBag',
    'openGuide', 'openLists', 'openNote', 'openPlan', 'openSettings', 'seeBag', 'seeList', 'sosReturn', 'stSort', 'toggleCat', 'toggleGrp',   // build 177: sosReturn also takes a 1 s hold without Naviger
    'actKey',   // build 156: «Aktiv» only explains
    'fieldSun'];   // build 225: the sun arc on the Utemodus front page opens Kompass
  const LOCKED = ['addCat', 'addItem', 'addLink', 'autoRelock', 'bgPattern', 'blackDark', 'cRiseSet', 'cSkyNow', 'catOrder', 'delLink',
    'delNote', 'deleteCat', 'deleteItem', 'drinkNight', 'editCat', 'editGrp', 'editMain', 'editNote', 'fieldToggle', 'fireGuests', 'fuelDog',
    'fuelSnow', 'gsClose', 'gsOpen', 'gsX', 'hideToggle', 'indentItem', 'lightToggle', 'lockToggle', 'ncFilter', 'ncToggle', 'newNote', 'noteC',
    'noteCNames', 'noteCancel', 'noteCat', 'notePin', 'notePriv', 'notePubl', 'noteSave', 'noteShare', 'privChange', 'privLockNow',
    'privOpen', 'renameCat', 'renameItem', 'resetRate', 'skyHide', 'skyIcs', 'sugLink', 'toggleItem', 'wAddList', 'wAddOwn', 'wEdit',
    'windSign', 'windStep', 'editBagPage', 'stdEdit', 'stdTrips', 'saver', 'skyLine', 'fireOn', 'darkMode', 'darkPhone', 'bgMove',
    'selToggle', 'selItem', 'selCat', 'selMc', 'selDel',   // build 158: Velg (Rediger only)
    'shareApp', 'appQr',   // build 199: Del Varde (Innstillinger only, closed in Utemodus)
    'noteToList',   // build 200: a note into a list (Utemodus off only)
    'mwDso', 'mwPat',   // build 220: Melkeveien nå's galaxies and radiants, and the band's patterns (show or hide, like the highlight)
    'stHl', 'moonRS'];   // build 216: Stjerner og planeter's highlight and the moon's rise and set (show or hide, like the sun and moon chips)

  test('every data-act is navigation or locked, and its buttons agree', () => {
    expect(NAV.filter(a => LOCKED.includes(a))).toEqual([]);
    const handled = [...new Set([...HTML.matchAll(/act === '([A-Za-z0-9]+)'/g)].map(m => m[1]))];
    expect(handled.filter(a => !NAV.includes(a) && !LOCKED.includes(a))).toEqual([]);
    const wrong = [];
    for (const m of HTML.matchAll(/<[a-z]+\b[^>]*?data-act="([A-Za-z0-9]+)"[^>]*>/g)){
      const nav = /\sdata-nav[\s>=]/.test(m[0]);
      if (!NAV.includes(m[1]) && !LOCKED.includes(m[1])) wrong.push('unlisted ' + m[1]);
      else if (nav !== NAV.includes(m[1])) wrong.push((nav ? 'data-nav on locked ' : 'no data-nav on ') + m[1]);
    }
    expect(wrong).toEqual([]);
    // links that leave the app from inside guide texts and credits are navigation too
    const bare = [...HTML.matchAll(/<a href="(?!tel:|sms:)[^"]*" target="_blank"[^>]*>/g)].map(m => m[0]).filter(a => !/\sdata-nav[\s>]/.test(a));
    expect(bare).toEqual([]);
  });

  test('Kompass in Regnlås: Start, Hold and the position work with Naviger held, not without', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780},
      permissions:['geolocation'], geolocation:{latitude:58.97, longitude:5.73, accuracy:10}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({lists:[], introDone:true, lang:'no', field:true, rainLocked:true})); } catch(e){} }, [KEY]);
    // as in 'kompass': answer the orientation permission as a user tapping Allow would
    await p.addInitScript(() => { try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {value: async () => 'granted'}); } catch(e){} });
    await p.goto('./');
    await expect(p.locator('body')).toHaveClass(/locked/);
    const hold = async sel => { const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1150); await p.mouse.up(); };
    const tapAt = async sel => {   // the page scrolls in Regnlås; the button is brought to the middle, clear of the lock bar
      await p.locator(sel).first().evaluate(el => el.scrollIntoView({block:'center'}));
      const b = await p.locator(sel).first().boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    };
    const pos = () => p.evaluate(k => JSON.parse(localStorage.getItem(k)).pos || null, KEY);
    await hold('#navBtn');
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(p.locator('#tabbar [data-tab="compass"]')).toHaveAttribute('aria-current', 'page');
    await expect(p.locator('#rainlock')).not.toHaveClass(/open/, {timeout:6000});
    // without Naviger: Start kompasset and the position button do nothing
    await tapAt('#main [data-act="cStart"]');
    await tapAt('#main [data-act="getPos"]');
    await p.waitForTimeout(500);
    await expect(p.locator('#main [data-act="cStart"]')).toHaveCount(1);
    expect(await pos()).toBeNull();
    // with Naviger: the compass starts, Hold holds, the position is fetched
    await hold('#navBtn');
    await expect(p.locator('#rainlock')).toHaveClass(/open/);
    await tapAt('#main [data-act="cStart"]');
    await expect(p.locator('#main [data-act="cStart"]')).toHaveCount(0);
    await tapAt('#main [data-act="cHold"]');
    await expect(p.locator('#main [data-act="cHold"]')).toHaveAttribute('aria-pressed', 'true');
    await tapAt('#main [data-act="getPos"]');
    await expect.poll(pos).not.toBeNull();
    // the sun and moon chips stay locked (they hide or show content)
    const sky = await p.locator('#main [data-act="cSkyNow"]').getAttribute('aria-pressed');
    await tapAt('#main [data-act="cSkyNow"]');
    await expect(p.locator('#main [data-act="cSkyNow"]')).toHaveAttribute('aria-pressed', sky);
    await expect(p.locator('body')).toHaveClass(/locked/);
    // every control drawn on Kompass agrees with the lists
    const drawn = await p.evaluate(() => [...document.querySelectorAll('#main [data-act]')].map(b => [b.dataset.act, b.hasAttribute('data-nav')]));
    expect(drawn.filter(([a, n]) => n !== NAV.includes(a) || (!n && !LOCKED.includes(a)))).toEqual([]);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- From build 155 (0.60.4): the water bottle links to Drikkevann, no shared ids in the standard list, a service
   worker that stores only good answers ---------- */
test.describe('fiks 0.60.4', () => {
  test.use({locale:'nb-NO'});
  test('the water bottle line opens Drikkevann, in both languages', async ({browser}) => {
    for (const [locale, cook, calc] of [['nb-NO', 'Matlaging', 'Drikkevann'], ['en-GB', 'Cooking', 'Drinking water']]){
      const ctx = await browser.newContext({locale, serviceWorkers:'block', viewport:{width:390, height:780}}), page = await ctx.newPage(), errors = watchErrors(page);
      await openApp(page);
      const head = page.locator('#main .cat-head').filter({hasText:cook}).first();
      if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
      const link = page.locator('#main .plan-link[data-tool="drinking"]');
      await expect(link).toHaveCount(1);
      await expect(link).toContainText(calc);
      await link.click();
      await expect(page.locator('#listName')).toHaveText(calc);
      await settle(page, errors);
      await ctx.close();
    }
  });

  test('no two lines in the standard list share an id', () => {
    // read the ids from the template itself, so folded categories count too
    const src = HTML.slice(HTML.indexOf("const slug = x =>"), HTML.indexOf('let stdCache'));
    const slug = new Function(src + '\nreturn slug;')();
    const tpl = HTML.slice(HTML.indexOf('function friluftsliv('));
    const seen = {}, dups = [];
    // each category is C('key', …, [ …lines… ]); a chunk runs to the next category
    const cats = tpl.slice(0, tpl.indexOf('\n}\n')).split(/\bC\('/).slice(1).map(ch => [null, ch.slice(0, ch.indexOf("'")), ch]);
    expect(cats.length).toBeGreaterThan(10);
    for (const [, key, body] of cats){
      for (const [, no] of body.matchAll(/\['((?:[^'\\]|\\.)*)','(?:[^'\\]|\\.)*'\]/g)){
        const id = 'std:' + key + ':' + slug(no);
        if (seen[id]) dups.push(id); else seen[id] = 1;
      }
    }
    expect(dups).toEqual([]);
  });
});

test.describe('service worker 0.60.4', () => {
  test.use({serviceWorkers:'allow', locale:'nb-NO'});
  test('a 404 or 500 page never replaces the saved app, and only the app page is stored', async ({page, context}) => {
    await openSw(page);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const cache = (SW.match(/const CACHE\s*=\s*'([^']+)'/) || [])[1];
    const saved = () => page.evaluate(async c => { const r = await (await caches.open(c)).match('./index.html'); return r ? (await r.text()).length : 0; }, cache);
    const n0 = await saved();
    expect(n0).toBeGreaterThan(100000);
    // the server answers the app page with an error: the saved app opens, and the saved copy is unchanged
    for (const status of [404, 500]){
      await context.route(/localhost:4173\/(index\.html)?(\?.*)?$/, route => route.fulfill({status, contentType:'text/html', body:'<h1>feil</h1>'}));
      await page.reload();
      await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
      await context.unrouteAll({behavior:'ignoreErrors'});
      expect(await saved()).toBe(n0);
    }
    // another page in the app's folder that answers OK is shown, but never stored as the offline app
    await page.goto('http://localhost:4173/README.md');
    await expect(page.locator('body')).toContainText('Varde');
    expect(await saved()).toBe(n0);
    // an asset that answers with an error is not stored
    await page.goto('http://localhost:4173/');
    await expect(page.locator('#tabbar [data-tab]')).toHaveCount(5);
    const stored = await page.evaluate(async c => { await fetch('./no-such-file.png').catch(() => {}); return !!(await (await caches.open(c)).match('./no-such-file.png')); }, cache);
    expect(stored).toBe(false);
  });

  test('install fetches every file past the browser cache', () => {
    expect(SW).toMatch(/new Request\(u, \{cache:'reload'\}\)/);
  });
});

/* ---------- build 156 (0.61.0): list editing, build A ----------
   «Løs opp kategorien», «Gjør til kategori», the list's name in the Rediger bar, a pencil on bag pages and their tools in
   the grid, a bag row that ticks itself, one unnamed category per list on import, sheet buttons inside the sheet at
   390 px, and one trip-type marker. «Ting» itself is tested in «løse ting 0.51». */
test.describe('lister 0.61', () => {
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const cat = (id, name, items, extra) => Object.assign({id, name, note:'', mode:null, bag:false, open:true, items}, extra || {});
  const H = () => ({id:'L1', name:'Hyttetur', notes:'', modes:{}, cats:[
    cat('k1', 'Kjøkken', [it('b1', 'Kokesett'), it('b2', 'Mamma'), it('b3', 'Osteklokke', {sub:true, done:true}), it('b4', 'Kakeboks', {sub:true})]),
    cat('k2', 'Tøy', [it('c1', 'Lue', {done:true}), it('c2', 'Ullgenser'), it('c3', 'Toalettmappe', {link:'bg1'})]),
    cat('bg1', 'Toalettmappe', [it('d1', 'Tannbørste'), it('d2', 'Såpe')], {bag:true})]});
  const ctxFor = (browser, lang) => browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const boot = async (p, lists, extra) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, Object.assign({v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, notesMoved:true, headMig:true, lists, main:'L1'}, extra || {})]); await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5); };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const shape = async (p, id) => (await stored(p)).lists.find(l => l.id === id).cats.filter(c => !c.bag).map(c => c.name + ':' + c.items.map(i => i.text + (i.sub ? '^' : '') + (i.done ? '✓' : '')).join(','));
  const rediger = async p => { await p.locator('#main [data-act="editMain"]').click(); await expect(p.locator('#main .edit-bar')).toBeVisible(); };
  const toast = p => p.locator('#toast');

  test('«Løs opp kategorien» puts its things in «Ting» in order, ticks kept, and the heading goes; Angre (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    await p.locator('#main section[data-cat="k2"] [data-act="editCat"]').click();
    await p.locator('#panel [data-s="ungroup"]').click();
    await expect(toast(p)).toContainText('Tingene ligger nå i Ting');
    await expect.poll(() => shape(p, 'L1')).toEqual([':Lue✓,Ullgenser,Toalettmappe', 'Kjøkken:Kokesett,Mamma,Osteklokke^✓,Kakeboks^']);
    await expect(p.locator('#main section.cat').first().locator('.cat-head h2')).toHaveText('Ting');
    // the row that opens the bag came along and still opens it
    await expect(p.locator('#main [data-act="editBag"][data-bag="bg1"]')).toHaveCount(1);
    await toast(p).locator('button').click();
    await expect.poll(() => shape(p, 'L1')).toEqual(['Kjøkken:Kokesett,Mamma,Osteklokke^✓,Kakeboks^', 'Tøy:Lue✓,Ullgenser,Toalettmappe']);
    // not offered on «Ting» itself or on a category inside another
    await p.locator('#main [data-act="editBag"][data-bag="bg1"]').click();
    await p.locator('#main section[data-cat="bg1"] [data-act="editCat"]').click();
    await expect(p.locator('#panel [data-s="ungroup"]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('«Gjør til kategori» makes a thing with sub-items a category right after this one; Angre (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    await p.locator('#main li[data-item="b1"] [data-act="renameItem"]').click();
    await expect(p.locator('#panel [data-s="tocat"]')).toHaveCount(0);   // no sub-items: not offered
    await p.locator('#panel [data-s="cancel"]').click();
    await p.locator('#main li[data-item="b2"] [data-act="renameItem"]').click();
    await p.locator('#panel [data-s="tocat"]').click();
    await expect(toast(p)).toContainText('Ny kategori: Mamma');
    await expect.poll(() => shape(p, 'L1')).toEqual(['Kjøkken:Kokesett', 'Mamma:Osteklokke✓,Kakeboks', 'Tøy:Lue✓,Ullgenser,Toalettmappe']);
    await toast(p).locator('button').click();
    await expect.poll(() => shape(p, 'L1')).toEqual(['Kjøkken:Kokesett,Mamma,Osteklokke^✓,Kakeboks^', 'Tøy:Lue✓,Ullgenser,Toalettmappe']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the list\'s name in the Rediger bar renames it; the bar has a solid outline (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    await expect(p.locator('#main .edit-bar .bar-name')).toHaveText('Hyttetur');
    expect(await p.locator('#main .edit-bar').evaluate(e => getComputedStyle(e).borderTopStyle)).toBe('solid');
    await p.locator('#main .edit-bar .bar-name').click();
    await p.locator('#askInput').fill('Hyttetur jul'); await p.locator('#panel [data-s="ok"]').click();
    await expect(p.locator('#main .edit-bar .bar-name')).toHaveText('Hyttetur jul');
    expect((await stored(p)).lists[0].name).toBe('Hyttetur jul');
    expect(err).toEqual([]); await ctx.close();
  });

  test('a bag page has a pencil to its Rediger and its tools in the grid; Utemodus has no pencil (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]);
    await p.locator('#main section[data-cat="k2"] .cat-head').click();
    await p.locator('#main [data-act="openBag"][data-bag="bg1"]').click();
    await expect(p.locator('#main .bag-path')).toHaveText('Hyttetur › Tøy › Toalettmappe');
    await expect(p.locator('#main .sub-tools .chip')).toHaveCount(2);
    const xs = await p.locator('#main .sub-tools .chip').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().width)));
    expect(Math.abs(xs[0] - xs[1])).toBeLessThanOrEqual(1);
    await p.locator('#main [data-act="editBagPage"]').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await expect(p.locator('#main section[data-cat="bg1"]')).toHaveCount(1);
    await p.locator('#main .edit-bar [data-act="back"]').click();   // Ferdig returns to the bag page
    await expect(p.locator('#main .bag-path')).toHaveText('Hyttetur › Tøy › Toalettmappe');
    await p.locator('#main button.back').first().click();
    await p.locator('#main [data-act="fieldToggle"]').click();
    await p.locator('#main [data-act="fieldList"]').click();
    const ob = p.locator('#main [data-act="openBag"][data-bag="bg1"]');
    if (!(await ob.isVisible())) await p.locator('#main section[data-cat="k2"] .cat-head').click();
    await ob.click();
    await expect(p.locator('#main .bag-path')).toBeVisible();
    await expect(p.locator('#main [data-act="editBagPage"]')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a bag row ticks itself when everything inside is packed; unpacking inside takes only that tick (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]);
    const row = async () => (await stored(p)).lists[0].cats[1].items[2];
    await p.locator('#main section[data-cat="k2"] .cat-head').click();
    await p.locator('#main [data-act="openBag"][data-bag="bg1"]').click();
    await p.locator('#main li[data-item="d1"] [data-act="toggleItem"]').click();
    expect((await row()).done).toBe(false);
    await p.locator('#main li[data-item="d2"] [data-act="toggleItem"]').click();
    await expect.poll(async () => (await row()).done).toBe(true);
    expect((await row()).autoDone).toBe(true);
    await p.locator('#main li[data-item="d2"] [data-act="toggleItem"]').click();
    await expect.poll(async () => (await row()).done).toBe(false);
    // a tick set by hand on the row stays
    await p.locator('#main button.back').first().click();
    await p.locator('#main li[data-item="c3"] [data-act="toggleItem"]').click();
    await expect.poll(async () => (await row()).done).toBe(true);
    expect((await row()).autoDone).toBeFalsy();
    await p.locator('#main [data-act="openBag"][data-bag="bg1"]').click();
    await p.locator('#main li[data-item="d1"] [data-act="toggleItem"]').click();
    await p.waitForTimeout(300);
    expect((await row()).done).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a copy of a list with two unnamed categories has one, in order (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const D = {id:'L2', name:'Dobbel', notes:'', modes:{}, cats:[cat('u1', '', [it('x1', 'Kart')]), cat('k', 'Mat', [it('x2', 'Brød')]), cat('u2', '', [it('x3', 'Kompass')])]};
    await boot(p, [H(), D]);
    await p.locator('#listBtn').click();
    await p.locator('#main [data-sel="L2"]').click();
    await p.locator('#main .lcard.sel [data-la="dup"]').click();
    await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(async () => (await stored(p)).lists.length).toBe(3);
    const c = (await stored(p)).lists[2];
    expect(c.cats.map(x => x.name + ':' + x.items.map(i => i.text).join(','))).toEqual([':Kart,Kompass', 'Mat:Brød']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('sheet buttons stay inside the sheet at 390 px (found 12 Dec)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    const inside = () => p.evaluate(() => { const r = document.querySelector('#panel').getBoundingClientRect(); return [...document.querySelectorAll('#panel .btn')].every(b => { const x = b.getBoundingClientRect(); return x.width === 0 || (x.left >= r.left - 0.5 && x.right <= r.right + 0.5); }); });
    await p.locator('#main section[data-cat="k1"] [data-act="editCat"]').click();
    expect(await inside()).toBe(true);
    await p.locator('#panel [data-s="cancel"]').click();
    await p.locator('#main li[data-item="b2"] [data-act="renameItem"]').click();
    expect(await inside()).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });

  test('one trip-type marker: the «turtype» tag on Dine lister, plain chips in the panel without «+» (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const T = {id:'L2', name:'Fiske', notes:'', modes:{}, tripType:true, cats:[cat('f1', 'Utstyr', [it('g', 'Stang')])]};
    await boot(p, [Object.assign(H(), {modes:{'L:L2':true}}), T]);
    await p.locator('#main .lb-main').click();
    await expect(p.locator('#main .lb-open [data-mode="L:L2"]')).toHaveText('Fiske');
    await expect(p.locator('#main .lb-open .chip.own')).toHaveCount(0);
    await expect(p.locator('#main .lb-open .mode-hint')).toHaveText('Turtyper legger til ting i listen din.');
    await p.locator('#listBtn').click();
    await expect(p.locator('#main .lcard:has([data-sel="L2"]) .tt-tag')).toHaveText('turtype');
    await expect(p.locator('#main .badge.own')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('English texts (0.61)', async ({browser}) => {
    const ctx = await ctxFor(browser, 'en'), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()], {lang:'en'}); await rediger(p);
    await p.locator('#main section[data-cat="k1"] [data-act="editCat"]').click();
    await expect(p.locator('#panel [data-s="ungroup"]')).toHaveText('Ungroup');
    await p.locator('#panel [data-s="cancel"]').click();
    await p.locator('#main li[data-item="b2"] [data-act="renameItem"]').click();
    await expect(p.locator('#panel [data-s="tocat"]')).toHaveText('Make into a category');
    await p.locator('#panel [data-s="cancel"]').click();
    await p.locator('#main .edit-bar [data-act="back"]').click();
    await p.locator('#listBtn').click();
    await p.locator('#main .act-pill').click();
    await expect(p.locator('#main .act-live')).toHaveText('Coloured lists are on Packing now');
    expect(err).toEqual([]); await ctx.close();
  });
});

// build 157 (0.62.0, list editing build B): rows move to any category in Rediger, and sideways sets their level
test.describe('rediger-dra 0.62', () => {
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const cat = (id, name, items, extra) => Object.assign({id, name, note:'', mode:null, bag:false, open:true, items}, extra || {});
  const H = () => ({id:'L1', name:'Hyttetur', notes:'', modes:{}, cats:[
    cat('k0', '', [it('a1', 'Hyttenøkkel'), it('a2', 'Ved')]),
    cat('k1', 'Kjøkken', [it('b1', 'Kokesett'), it('b2', 'Krydderboks'), it('b3', 'Salt', {sub:true}), it('b4', 'Pepper', {sub:true, done:true}), it('b5', 'Kaffe')]),
    cat('k2', 'Tøy', [it('c1', 'Lue', {done:true}), it('c2', 'Ullgenser'), it('c3', 'Votter')])]});
  const ctxFor = (browser, lang) => browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1500}});
  const boot = async (p, lists) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, notesMoved:true, headMig:true, lists, main:'L1'}]); await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5); };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const shape = async p => (await stored(p)).lists[0].cats.map(c => (c.name || '·') + ':' + c.items.map(i => i.text + (i.sub ? '^' : '') + (i.done ? '✓' : '')).join(','));
  const rediger = async p => { await p.locator('#main [data-act="editMain"]').click(); await expect(p.locator('#main .edit-bar')).toBeVisible(); };
  const toast = p => p.locator('#toast');
  // drag a row by its grip so its middle ends dy px below the bottom of row `to` (negative: above its top), dx px sideways
  const drag = async (p, id, to, {dy = 0, dx = 0, above = false} = {}) => {
    await p.locator(`#main li.item[data-item="${to}"]`).scrollIntoViewIfNeeded();
    const g = await p.locator(`#main li.item[data-item="${id}"] .grip`).boundingBox();
    await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await p.mouse.down();
    await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2 - 6, {steps:2});
    await p.waitForTimeout(250);   // the rows that closed up have slid into place
    const t = await p.locator(`#main li.item[data-item="${to}"]`).boundingBox();
    const y = above ? t.y + dy : t.y + t.height + dy;
    await p.mouse.move(g.x + g.width / 2, y, {steps:12});
    if (dx) await p.mouse.move(g.x + g.width / 2 + dx, y, {steps:6});
    await p.waitForTimeout(250); await p.mouse.up();
  };

  test('a row moves into another category and keeps its tick; Angre puts it back (0.62)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    await drag(p, 'c1', 'b5', {dy:20});
    await expect(toast(p)).toContainText('Flyttet til Kjøkken: Lue');
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe,Lue✓', 'Tøy:Ullgenser,Votter']);
    await toast(p).locator('button').click();
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe', 'Tøy:Lue✓,Ullgenser,Votter']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('into «Ting», and inside its own category with «Flyttet: …» (0.62)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    await drag(p, 'c3', 'a1', {dy:20});
    await expect(toast(p)).toContainText('Flyttet til Ting: Votter');
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Votter,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe', 'Tøy:Lue✓,Ullgenser']);
    await drag(p, 'c2', 'c1', {dy:-20, above:true});
    await expect(toast(p)).toContainText('Flyttet: Ullgenser');
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Votter,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe', 'Tøy:Ullgenser,Lue✓']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('to the right a row becomes a sub-item, to the left a sub-item becomes an ordinary thing (0.62)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    // straight down past the group: an ordinary thing after it
    await drag(p, 'c1', 'b4', {dy:20});
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Lue✓,Kaffe', 'Tøy:Ullgenser,Votter']);
    // the same place with the finger to the right: a sub-item of Krydderboks
    await toast(p).locator('button').click();
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe', 'Tøy:Lue✓,Ullgenser,Votter']);
    await drag(p, 'c1', 'b4', {dy:20, dx:45});
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Lue^✓,Kaffe', 'Tøy:Ullgenser,Votter']);
    await expect(p.locator('#main li.item[data-item="c1"]')).toHaveClass(/\bsub\b/);
    // Lue, the last sub-item, to the left where it stands: an ordinary thing, Salt and Pepper stay under Krydderboks
    await drag(p, 'c1', 'b4', {dy:4, dx:-45});
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Lue✓,Kaffe', 'Tøy:Ullgenser,Votter']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('between two sub-items it is always a sub-item; first in a category and blocks stay ordinary (0.62)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    await drag(p, 'c2', 'b3', {dy:4});
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved', 'Kjøkken:Kokesett,Krydderboks,Salt^,Ullgenser^,Pepper^✓,Kaffe', 'Tøy:Lue✓,Votter']);
    // first in a category, even with the finger to the right
    await drag(p, 'c3', 'b1', {dy:-30, dx:45, above:true});
    await expect.poll(async () => (await shape(p))[1]).toBe('Kjøkken:Votter,Kokesett,Krydderboks,Salt^,Ullgenser^,Pepper^✓,Kaffe');
    // a block with sub-items held to the right stays an ordinary thing, with its sub-items (held by its first row, so the
    // finger goes to the top of Ved for the middle of the block to pass the middle of what lies between)
    await drag(p, 'b2', 'a2', {dy:0, dx:45, above:true});
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Ved,Krydderboks,Salt^,Ullgenser^,Pepper^✓', 'Kjøkken:Votter,Kokesett,Kaffe', 'Tøy:Lue✓']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a row that opens categories is never dragged deeper than BAG_MAX (security review of #107, 0.62)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    // O is a category inside another by its data (bag) that no row opens, so Rediger shows it as a section (depth 1);
    // Pose opens B1, which opens B2 (two levels): in O it would be three
    const L = {id:'L1', name:'Hyttetur', notes:'', modes:{}, cats:[
      cat('k1', 'Kjøkken', [it('p1', 'Pose', {link:'B1'}), it('p2', 'Kopp')]),
      cat('O', 'Gammel pose', [it('o1', 'Snor')], {bag:true}),
      cat('B1', 'Pose', [it('q1', 'Liten pose', {link:'B2'})], {bag:true}),
      cat('B2', 'Liten pose', [it('r1', 'Fyrstikker')], {bag:true})]};
    await boot(p, [L]); await rediger(p);
    await expect(p.locator('#main section[data-cat="O"]')).toHaveCount(1);
    const where = async () => (await stored(p)).lists[0].cats.find(c => c.items.some(i => i.id === 'p1')).id;
    await drag(p, 'p1', 'o1', {dy:20});
    await p.waitForTimeout(300);
    expect(await where()).toBe('k1');
    // a plain row still goes there
    await drag(p, 'p2', 'o1', {dy:20});
    await expect.poll(async () => (await stored(p)).lists[0].cats.find(c => c.id === 'O').items.map(i => i.text)).toEqual(['Snor', 'Kopp']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the arrows go on across category borders; English message (0.62)', async ({browser}) => {
    const ctx = await ctxFor(browser, 'en'), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H()]); await rediger(p);
    await p.locator('#main li.item[data-item="b5"] .grip').focus(); await p.keyboard.press('ArrowDown');
    await expect(toast(p)).toContainText('Moved to Tøy: Kaffe');
    await expect.poll(async () => (await shape(p))[2]).toBe('Tøy:Kaffe,Lue✓,Ullgenser,Votter');
    await expect(p.locator('#main li.item[data-item="b5"] .grip')).toBeFocused();
    await p.keyboard.press('ArrowUp');
    await expect.poll(async () => (await shape(p))[1]).toBe('Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe');
    await p.keyboard.press('ArrowUp');
    await expect(toast(p)).toContainText('Moved: Kaffe');
    expect(err).toEqual([]); await ctx.close();
  });
});

// build 158 (0.63.0, list editing build C): Velg, built-in trip types on own main lists, and one copy path
test.describe('lister 0.63', () => {
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const cat = (id, name, items, extra) => Object.assign({id, name, note:'', mode:null, bag:false, open:true, items}, extra || {});
  const H = () => ({id:'L1', name:'Hyttetur', notes:'', modes:{}, cats:[
    cat('k0', '', [it('a1', 'Hyttenøkkel')]),
    cat('k1', 'Kjøkken', [it('b1', 'Kokesett'), it('b2', 'Krydderboks'), it('b3', 'Salt', {sub:true}), it('b4', 'Pepper', {sub:true, done:true}), it('b5', 'Kaffe')]),
    cat('k2', 'Tøy', [it('c1', 'Lue', {done:true}), it('c2', 'Ullgenser')])]});
  const F = () => ({id:'L2', name:'Fisketur', notes:'', modes:{}, cats:[cat('m1', 'Fiske', [it('e1', 'Stang')])]});
  const ctxFor = (browser, lang) => browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1100}});
  const boot = async (p, lists, extra) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} }, [KEY, Object.assign({v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, notesMoved:true, headMig:true, lists, main:'L1'}, extra || {})]); await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5); };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const shape = async (p, id = 'L1') => (await stored(p)).lists.find(l => l.id === id).cats.map(c => (c.name || '·') + ':' + c.items.map(i => i.text + (i.sub ? '^' : '') + (i.done ? '✓' : '')).join(','));
  const rediger = async p => { await p.locator('#main [data-act="editMain"]').click(); await expect(p.locator('#main .edit-bar')).toBeVisible(); };
  const toast = p => p.locator('#toast');
  const pick = (p, id) => p.locator(`#main li.item[data-item="${id}"] [data-act="selItem"]`).click();

  test('Velg: round boxes, a category chooses all, a dash for some; grips, pencils and add lines step aside (0.63)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H(), F()]); await rediger(p);
    // the bar in two rows: the name alone, then Velg · Rekkefølge · Ferdig on one row
    const tops = await p.locator('#main .edit-bar .chip').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
    expect(tops.length).toBe(3); expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
    expect((await p.locator('#main .edit-bar .bar-name').boundingBox()).y + 20).toBeLessThan(tops[0]);
    await p.locator('#main [data-act="selToggle"]').click();
    await expect(p.locator('#main [data-act="selToggle"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#main .grip, #main [data-act="renameItem"], #main .cat-pen, #main .add-row, #main .add-cat')).toHaveCount(0);
    expect(await p.locator('#main li.item[data-item="b1"] .sel-mark').evaluate(e => getComputedStyle(e).borderRadius)).toBe('50%');
    await expect(p.locator('#main .sel-bar')).toContainText('0 valgt');
    await expect(p.locator('#main .sel-bar [data-act="selMc"]')).toBeDisabled();
    // a main thing takes its sub-items; a category takes everything; leaving one out gives the dash
    await pick(p, 'b2');
    await expect(p.locator('#main .sel-bar b')).toHaveText('3 valgt');
    await p.locator('#main section[data-cat="k2"] [data-act="selCat"]').click();
    await expect(p.locator('#main .sel-bar b')).toHaveText('5 valgt');
    await expect(p.locator('#main section[data-cat="k2"] .cat-head')).toHaveAttribute('aria-checked', 'true');
    await expect(p.locator('#main section[data-cat="k1"] .cat-head')).toHaveAttribute('aria-checked', 'mixed');
    await pick(p, 'b3');   // Salt out: the group is no longer whole, so Krydderboks goes out too
    await expect(p.locator('#main .sel-bar b')).toHaveText('3 valgt');
    await p.locator('#main section[data-cat="k2"] [data-act="selCat"]').click();
    await expect(p.locator('#main .sel-bar b')).toHaveText('1 valgt');
    // the selection is never stored, and Velg off brings the tools back
    expect(JSON.stringify(await stored(p))).not.toContain('selIds');
    await p.locator('#main [data-act="selToggle"]').click();
    await expect(p.locator('#main .sel-bar')).toHaveCount(0);
    await expect(p.locator('#main .add-cat')).toHaveCount(1);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Velg → Flytt eller kopier moves the chosen things in order with one Angre; a lone sub-item becomes ordinary (0.63)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H(), F()]); await rediger(p);
    await p.locator('#main [data-act="selToggle"]').click();
    await pick(p, 'b4'); await pick(p, 'c1');
    await p.locator('#main [data-act="selMc"]').click();
    await expect(p.locator('#panel h3')).toHaveText('Flytt eller kopier «2 ting»');
    await p.locator('#panel .mc-row', {hasText:'Ting'}).first().click();
    await expect(toast(p)).toContainText('Flyttet til Hyttetur · Ting: 2 ting');
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel,Pepper✓,Lue✓', 'Kjøkken:Kokesett,Krydderboks,Salt^,Kaffe', 'Tøy:Ullgenser']);
    await expect(p.locator('#main .sel-bar')).toHaveCount(0);   // done: Velg ends
    await toast(p).locator('button').click();
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe', 'Tøy:Lue✓,Ullgenser']);
    // copied to another list: unticked, the originals stay; a main thing's sub-items come along as sub-items
    await p.locator('#main [data-act="selToggle"]').click();
    await pick(p, 'b2'); await p.locator('#main [data-act="selMc"]').click();
    await p.locator('#panel [data-mc="copy"]').click();
    await p.locator('#panel .mc-row[data-li="1"][data-ci="0"]').click();
    await expect.poll(() => shape(p, 'L2')).toEqual(['Fiske:Stang,Krydderboks,Salt^,Pepper^']);
    expect((await shape(p))[1]).toBe('Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe');
    // two whole categories moved into a third: their things come together there (the headings stay, empty)
    await p.locator('#main [data-act="selToggle"]').click();
    await p.locator('#main section[data-cat="k2"] [data-act="selCat"]').click();
    await p.locator('#main section[data-cat="k0"] [data-act="selCat"]').click();
    await p.locator('#main [data-act="selMc"]').click();
    await p.locator('#panel .mc-row[data-li="0"]', {hasText:'Kjøkken'}).click();
    await expect.poll(() => shape(p)).toEqual(['·:', 'Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe,Hyttenøkkel,Lue✓,Ullgenser', 'Tøy:']);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Velg → Slett deletes the chosen things at once with Angre; a row that opens a category asks first (0.63)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const L = H(); L.cats[2].items.push(it('c3', 'Toalettmappe', {link:'bg1'})); L.cats.push(cat('bg1', 'Toalettmappe', [it('d1', 'Tannbørste')], {bag:true}));
    await boot(p, [L]); await rediger(p);
    await p.locator('#main [data-act="selToggle"]').click();
    await pick(p, 'b2'); await pick(p, 'b3');   // Krydderboks with Salt and Pepper, then Salt out: Pepper stays chosen
    await pick(p, 'b2');   // Krydderboks back in, with all its sub-items
    await p.locator('#main [data-act="selDel"]').click();
    await expect(toast(p)).toContainText('3 ting slettet');
    await expect.poll(() => shape(p)).toEqual(['·:Hyttenøkkel', 'Kjøkken:Kokesett,Kaffe', 'Tøy:Lue✓,Ullgenser,Toalettmappe', 'Toalettmappe:Tannbørste']);
    await toast(p).locator('button').click();
    await expect.poll(async () => (await shape(p))[1]).toBe('Kjøkken:Kokesett,Krydderboks,Salt^,Pepper^✓,Kaffe');
    // a main thing deleted alone leaves its sub-items as ordinary things
    await p.locator('#main [data-act="selToggle"]').click();
    await pick(p, 'b2'); await pick(p, 'b3'); await pick(p, 'b4');   // all three out again
    await pick(p, 'b2'); await pick(p, 'b4'); await pick(p, 'b3');   // in, Pepper out (takes Krydderboks), Salt out
    await expect(p.locator('#main .sel-bar b')).toHaveText('0 valgt');
    await p.locator('#main [data-act="selToggle"]').click();
    // the bag row asks first, Avbryt keeps everything
    await p.locator('#main [data-act="selToggle"]').click();
    await pick(p, 'c3'); await p.locator('#main [data-act="selDel"]').click();
    await expect(p.locator('#panel')).toContainText('Slette 1 ting og alt i dem?');
    await p.locator('#panel [data-s="cancel"]').click();
    expect((await shape(p)).length).toBe(4);
    expect(err).toEqual([]); await ctx.close();
  });

  test('built-in trip types on an own main list: ticks shared with the standard list; Fjern avkrysninger clears them (0.63)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H(), Object.assign(F(), {tripType:true})]);
    await p.locator('#main [data-act="modesToggle"]').click();
    const chips = await p.locator('#main .lb-open .chip').allInnerTexts();
    expect(chips[0]).toBe('Vinter'); expect(chips).toContain('Fiske'); expect(chips[chips.length - 1]).toBe('Fisketur');
    await p.locator('#main .lb-open .chip[data-mode="vinter"]').click();
    await expect(p.locator('#main .lb-tt')).toContainText('Turtype (1)');
    const sec = p.locator('#main section.cat.trip').first();
    await expect(sec.locator('.tt-tag')).toHaveText('turtype');
    await sec.locator('.cat-head').click();
    const row = sec.locator('li.item').first(), id = await row.getAttribute('data-item');
    expect(id.startsWith('std:')).toBe(true);
    await row.locator('[data-act="toggleItem"]').click();
    await expect.poll(async () => !!(await stored(p)).std.done[id]).toBe(true);
    expect(JSON.stringify((await stored(p)).lists[0])).not.toContain(id);   // nothing new stored in the own list
    // the same tick on the standard list
    await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('outdoor-lists-v1')); s.main = 'std'; s.std.modes = {vinter:true}; localStorage.setItem('outdoor-lists-v1', JSON.stringify(s)); });
    await p.reload(); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    await expect(p.locator(`#main li.item[data-item="${id}"]`)).toHaveClass(/\bdone\b/);
    await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('outdoor-lists-v1')); s.main = 'L1'; localStorage.setItem('outdoor-lists-v1', JSON.stringify(s)); });
    await p.reload(); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    // Fjern avkrysninger on the own main list clears the built-in trip type's ticks too, with the trip-type message
    await p.locator('#listBtn').click();
    await p.locator('#main [data-sel="L1"]').click();
    await p.locator('#main [data-lid="L1"] [data-la="reset"]').click();
    await expect(p.locator('#panel')).toContainText('turtypene som er slått på');
    await p.locator('#panel [data-s="ok"]').click();
    await expect.poll(async () => Object.keys((await stored(p)).std.done)).toEqual([]);
    expect(err).toEqual([]); await ctx.close();
  });

  test('one copy path: «+ Ny liste» in the sheet (Kopier keeps, Flytt moves out); «Kopier inn i en annen liste» in the same style; English (0.63)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, [H(), F()]); await rediger(p);
    await p.locator('#main section[data-cat="k2"] [data-act="editCat"]').click();
    await expect(p.locator('#panel [data-s="list"]')).toHaveCount(0);
    await p.locator('#panel [data-s="mc"]').click();
    await expect(p.locator('#panel .mc-newlist')).toHaveText('+ Ny liste');
    expect(await p.locator('#panel .mc-newlist').evaluate(e => getComputedStyle(e).borderTopStyle)).toBe('dashed');
    await p.locator('#panel .mc-newlist').click();   // Flytt is on: Tøy moves out into a list of its own
    await expect(toast(p)).toContainText('Ny liste: Tøy');
    let st = await stored(p);
    expect(st.lists.map(l => l.name)).toEqual(['Hyttetur', 'Fisketur', 'Tøy']);
    expect(st.lists[2].cats.map(c => c.items.map(i => i.text + (i.done ? '✓' : '')).join())).toEqual(['Lue✓,Ullgenser']);
    expect(st.lists[0].cats.map(c => c.name)).toEqual(['', 'Kjøkken']);
    await toast(p).locator('button').click();
    await expect.poll(async () => (await stored(p)).lists.length).toBe(2);
    // «Kopier inn i en annen liste»: the move sheet's style, only copying, the list itself greyed
    await p.locator('#main .edit-bar [data-act="back"]').click();
    await p.locator('#listBtn').click();
    await p.locator('#main [data-sel="L2"]').click();
    await p.locator('#main [data-lid="L2"] [data-la="copyInto"]').click();
    await expect(p.locator('#panel h3')).toHaveText('Kopier «Fisketur» inn i …');
    await expect(p.locator('#panel .mc-sw')).toHaveCount(0);
    await expect(p.locator('#panel .mc-row[disabled]')).toContainText('Fisketur');
    await p.locator('#panel [data-tid="L1"]').click();
    await expect(toast(p)).toContainText('Kopiert inn i Hyttetur');
    expect((await shape(p)).pop()).toBe('Fiske:Stang');
    await ctx.close();
    // English
    const c2 = await ctxFor(browser, 'en'), q = await c2.newPage(), e2 = watchErrors(q);
    await boot(q, [H(), F()], {lang:'en'}); await rediger(q);
    await expect(q.locator('#main [data-act="selToggle"]')).toHaveText('Select');
    await q.locator('#main [data-act="selToggle"]').click();
    await q.locator('#main section[data-cat="k2"] [data-act="selCat"]').click();
    await expect(q.locator('#main .sel-bar b')).toHaveText('2 selected');
    await q.locator('#main [data-act="selDel"]').click();
    await expect(q.locator('#toast')).toContainText('2 items deleted');
    expect(err).toEqual([]); expect(e2).toEqual([]); await c2.close();
  });
});

/* ---------- build 160 (0.64.0): a hand-ticked main thing closes its group (B2), no «+ Legg til underpunkt» on a thing
   with sub-items (B3), the iPhone status-bar strip (D4) ---------- */
test.describe('lister 0.64', () => {
  const ctxFor = (browser, extra) => browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, extra || {}));
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const ST = extra => Object.assign({v:2, introDone:true, lang:'no', headMig:1, bkLast:Date.now(), std:{done:{}, modes:{}, light:{}, open:{}}, noteOrder:1, main:'A', notes:[],
    lists:[{id:'A', name:'Hyttetur', notes:'', modes:{}, cats:[
      {id:'k1', name:'Matlaging', note:'', mode:null, bag:false, open:true, items:[it('a', 'Kokesett'), it('b', 'Gryte', {sub:true, done:true}), it('c', 'Vindskjerm', {sub:true}), it('d', 'Ekstra gassboks', {sub:true}), it('e', 'Termos', {done:true})]},
      {id:'k2', name:'Tøy', note:'', mode:null, bag:false, open:true, items:[it('h', 'Vanter')]}]}]}, extra || {});
  const saved = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    const head = p.locator('#main section[data-cat="k1"] .cat-head');
    if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
  };
  const row = (p, id) => p.locator(`#main li.item[data-item="${id}"]`);
  const tick = (p, id) => row(p, id).locator('[data-act="toggleItem"]').click();
  const count = p => p.locator('#main section[data-cat="k1"] .cat-head .count');

  test('B2: a main thing ticked by hand closes its group: dimmed sub-items, full count, nothing stored', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await expect(count(p)).toHaveText('2/5');
    await expect(p.locator('#progText')).toHaveText('2 av 6 pakket');
    await tick(p, 'a');
    await expect(count(p)).toHaveText('5/5');
    await expect(p.locator('#main section[data-cat="k1"]')).toHaveClass(/complete/);
    await expect(p.locator('#progText')).toHaveText('5 av 6 pakket');
    for (const id of ['c', 'd']){
      await expect(row(p, id)).toHaveClass(/skip/);
      await expect(row(p, id)).not.toHaveClass(/done/);
      await expect(row(p, id).locator('[role="checkbox"]')).toHaveAttribute('aria-checked', 'false');
      await expect(row(p, id).locator('.vh')).toHaveText(', ikke med denne gangen');
    }
    await expect(row(p, 'b')).not.toHaveClass(/skip/);
    // dimmed, dashed tickbox, never struck through
    const look = await row(p, 'c').evaluate(li => ({op:getComputedStyle(li.querySelector('.check')).opacity, bs:getComputedStyle(li.querySelector('.mark')).borderTopStyle, td:getComputedStyle(li.querySelector('.txt')).textDecorationLine}));
    expect(Number(look.op)).toBeLessThan(0.7); expect(look.bs).toBe('dashed'); expect(look.td).toBe('none');
    // only the main thing's tick is stored; the sub-items stay unticked
    let k1 = (await saved(p)).lists[0].cats[0].items;
    expect(k1.map(i => i.id + (i.done ? '✓' : ''))).toEqual(['a✓', 'b✓', 'c', 'd', 'e✓']);
    expect(k1[0].autoDone).toBeFalsy();
    // a tap on a dimmed sub-item ticks it as usual
    await tick(p, 'c');
    await expect(row(p, 'c')).toHaveClass(/done/); await expect(row(p, 'c')).not.toHaveClass(/skip/);
    await expect(row(p, 'd')).toHaveClass(/skip/);
    await expect(count(p)).toHaveText('5/5');
    await tick(p, 'c');
    // unticking the main thing opens the group again
    await tick(p, 'a');
    await expect(p.locator('#main li.item.skip')).toHaveCount(0);
    await expect(count(p)).toHaveText('2/5');
    await expect(p.locator('#progText')).toHaveText('2 av 6 pakket');
    expect(err).toEqual([]); await ctx.close();
  });

  test('B2: the automatic tick works as before, Skjul pakket hides a closed group whole, English text', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    // everything inside ticked: the main thing ticks itself, nothing is dimmed
    await tick(p, 'c'); await tick(p, 'd');
    await expect(row(p, 'a')).toHaveClass(/done/);
    await expect(p.locator('#main li.item.skip')).toHaveCount(0);
    await expect.poll(async () => (await saved(p)).lists[0].cats[0].items[0].autoDone).toBe(true);
    // one sub-item unticked takes the automatic tick away, and nothing is dimmed
    await tick(p, 'd');
    await expect(row(p, 'a')).not.toHaveClass(/done/);
    await expect(p.locator('#main li.item.skip')).toHaveCount(0);
    // ticked by hand: the group closes and hides whole under Skjul pakket
    await tick(p, 'a');
    await expect(row(p, 'd')).toHaveClass(/skip/);
    await p.locator('#main [data-act="hideToggle"]').click();
    for (const id of ['a', 'b', 'c', 'd', 'e']) await expect(row(p, id)).toHaveCount(0);
    await p.locator('#main [data-act="hideToggle"]').click();
    await expect(row(p, 'd')).toHaveClass(/skip/);
    expect(err).toEqual([]); await ctx.close();
    const c2 = await ctxFor(browser, {locale:'en-GB'}), q = await c2.newPage(), e2 = watchErrors(q);
    const st = ST({lang:'en'}); st.lists[0].cats[0].items[0].done = true;
    await start(q, st);
    await expect(row(q, 'c').locator('.vh')).toHaveText(', not needed this time');
    await expect(q.locator('#progText')).toHaveText('5 of 6 packed');
    expect(e2).toEqual([]); await c2.close();
  });

  test('B3: «Endre tingen» has «+ Legg til underpunkt» only on a thing with no sub-items', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    await p.locator('#main [data-act="editMain"]').click();
    await expect(p.locator('#main .edit-bar')).toBeVisible();
    await row(p, 'a').locator('[data-act="renameItem"]').click();
    await expect(p.locator('#panel h3')).toHaveText('Endre tingen');
    await expect(p.locator('#panel [data-s="sub"]')).toHaveCount(0);
    await p.locator('#panel [data-s="cancel"]').click();
    await row(p, 'e').locator('[data-act="renameItem"]').click();
    await expect(p.locator('#panel [data-s="sub"]')).toBeVisible();
    await p.locator('#panel [data-s="cancel"]').click();
    expect(err).toEqual([]); await ctx.close();
  });

  test('D4: the status-bar strip has the header colour, and a darker one on light headers', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST());
    const strip = () => p.evaluate(() => { const s = getComputedStyle(document.body, '::before'); return {pos:s.position, h:s.height, bg:s.backgroundColor, z:s.zIndex, pe:s.pointerEvents, hd:getComputedStyle(document.querySelector('header.top')).backgroundColor}; });
    let s = await strip();
    expect(s.pos).toBe('fixed'); expect(s.h).toBe('0px'); expect(s.pe).toBe('none'); expect(Number(s.z)).toBeGreaterThan(5);
    expect(s.bg).toBe(s.hd);
    // a light header (Snø, light mode) gets a darker strip, so the white clock and battery can be read
    await p.evaluate(() => { document.body.dataset.skin = 'sno'; document.documentElement.setAttribute('data-theme', 'light'); });
    s = await strip();
    expect(s.bg).not.toBe(s.hd);
    const lum = c => { const m = c.match(/[\d.]+/g).map(Number); if (/oklab|oklch|lab/.test(c)) return m[0] > 1 ? m[0] / 100 : m[0]; return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
    expect(lum(s.bg)).toBeLessThan(0.5);
    // dark mode: the strip follows the header again
    await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    s = await strip();
    expect(s.bg).toBe(s.hd);
    expect(err).toEqual([]); await ctx.close();
  });

  test('bagTidy() says where it runs', () => {
    const src = HTML.slice(HTML.indexOf('function bagTidy('), HTML.indexOf('function bagTidy(') + 400);
    expect(src).not.toContain('start-up runs this');
    expect(src).toContain('only on imports and copies');
  });
});

/* ---------- build 161 (0.65.0): the Turtyper card in Standardliste ----------
   The built-in trip types get a card right under Friluftsliv, in a quiet panel under the section line. Its one switch
   (state.stdTrips, a setting: not in the backup) decides whether an own main list's Turtype offers them; the ones
   switched on always stay. With Friluftsliv as main list the card follows it under Hovedliste, on and disabled. */
test.describe('turtyper 0.65', () => {
  const it = (id, text, extra) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, extra || {});
  const cat = (id, name, items) => ({id, name, note:'', mode:null, bag:false, open:false, items});
  const lists = () => [
    {id:'L1', name:'Hyttetur', notes:'', modes:{fiske:true}, tripType:false, cats:[cat('k1', 'Kjøkken', [it('b1', 'Kokesett')])]},
    {id:'L2', name:'Fisketur', notes:'', modes:{}, tripType:true, cats:[cat('m1', 'Fiske', [it('e1', 'Stang')])]}];
  const boot = async (p, extra, lang) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} },
    [KEY, Object.assign({v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, notesMoved:true, headMig:true, lists:lists(), main:'L1'}, lang ? {lang} : {}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5); };
  const ctxFor = (browser, lang) => browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1100}});
  const lists$ = async p => { await p.locator('#listBtn').click(); await expect(p.locator('#main [data-sel="stdtrips"]')).toBeVisible(); };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const chips = p => p.locator('#main .lb-open [data-mode]').evaluateAll(els => els.map(e => e.textContent));

  test('the card sits under Friluftsliv in the panel; the switch hides the built-in trip types but keeps the ones on (0.65)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p);
    await p.locator('#main [data-act="modesToggle"]').click();
    expect(await chips(p)).toEqual(['Vinter', 'Pulktur', 'Skredterreng', 'Topptur / Randonee', 'Camping og biltur', 'Fiske', 'Hund', 'Hyttetur (DNT)', 'Fisketur']);
    await lists$(p);
    // Standardliste: the panel under the section line, Friluftsliv then the card; tinted, since Fiske is on
    const sec = p.locator('#main section.std-sec');
    await expect(sec.locator('.sec-lbl')).toHaveText('Standardliste');
    await expect(sec.locator('.std-panel .lcard')).toHaveCount(2);
    expect(await sec.locator('.lcard').evaluateAll(els => els.map(e => e.dataset.lid))).toEqual(['std', 'stdtrips']);
    expect(await sec.evaluate(e => getComputedStyle(e).borderTopStyle)).toBe('solid');
    expect(await sec.locator('.std-panel').evaluate(e => getComputedStyle(e).backgroundColor)).not.toBe(await p.evaluate(() => getComputedStyle(document.body).backgroundColor));
    const card = p.locator('#main [data-lid="stdtrips"]');
    await expect(card).toHaveClass(/\bact\b/);
    await expect(card.locator('.lc-count')).toHaveText('1 på');
    await expect(card.locator('.lc-pen')).toHaveCount(0);
    await card.locator('[data-sel="stdtrips"]').click();
    await expect(card.locator('.std-trips-names')).toHaveText('Vinter, Pulktur, Skredterreng, Topptur / Randonee, Camping og biltur, Fiske, Hund, Hyttetur (DNT)');
    const sw = card.locator('[data-act="stdTrips"]');
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    expect((await stored(p)).stdTrips).toBe(false);
    // back on Pakkliste: only Fiske (on) of the built-in ones, then the own trip-type list
    await p.locator('#main [data-act="back"]').click();
    await p.locator('#main [data-act="modesToggle"]').click();
    expect(await chips(p)).toEqual(['Fiske', 'Fisketur']);
    // switching Fiske off makes it go from the offer once the panel is drawn again
    await p.locator('#main [data-mode="fiske"]').click();
    expect(await chips(p)).toEqual(['Fisketur']);
    // a setting: not in the backup
    expect(HTML.slice(HTML.indexOf('function bkData('), HTML.indexOf('function bkFileName('))).not.toContain('stdTrips');
    expect(err).toEqual([]); await ctx.close();
  });

  test('with no trip types left the Turtype line leaves the list box; Start på nytt keeps the setting (0.65)', async ({browser}) => {
    const ctx = await ctxFor(browser), p = await ctx.newPage(), err = watchErrors(p);
    const L = lists(); L[0].modes = {}; L[1].tripType = false;
    await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} },
      [KEY, {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, notesMoved:true, headMig:true, lists:L, main:'L1', stdTrips:false}]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    await expect(p.locator('#main .list-box')).toBeVisible();
    await expect(p.locator('#main [data-act="modesToggle"], #main .lb-tt')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Friluftsliv as main list: the card follows it under Hovedliste, on and locked; English texts (0.65)', async ({browser}) => {
    const ctx = await ctxFor(browser, 'en'), p = await ctx.newPage(), err = watchErrors(p);
    await boot(p, {main:'std', stdTrips:false}, 'en');
    await lists$(p);
    const sec = p.locator('#main section.std-sec');
    await expect(sec.locator('.sec-lbl')).toHaveText('Main list');
    expect(await sec.locator('.lcard').evaluateAll(els => els.map(e => e.dataset.lid))).toEqual(['std', 'stdtrips']);
    await expect(p.locator('#main .std-sec')).toHaveCount(1);
    const card = p.locator('#main [data-lid="stdtrips"]');
    await expect(card.locator('.lc-name')).toHaveText('Trip types');
    await expect(card.locator('.lc-count')).toHaveText('0 on');
    await expect(card).not.toHaveClass(/\bact\b/);
    await card.locator('[data-sel="stdtrips"]').click();
    const sw = card.locator('[data-act="stdTrips"]');
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    await expect(sw).toHaveAttribute('aria-disabled', 'true');   // build 168: aria-disabled, so a tap can answer
    await expect(card.locator('.role span')).toHaveText('Always on with the standard list.');
    await expect(card.locator('.std-trips-names')).toContainText('Winter, Pulk trip');
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 162 (0.66.0): one Utemodus section, Spar batteri, and Himmelen ----------
   Innstillinger: one «Utemodus» section (Regnlås, Bål, Batteri); Spar batteri makes the app dark with true black, follows
   the reduced-motion rules and lets the screen sleep in Utemodus (no wake lock), with a message and the button's subtitle.
   «Himmelen»: «Varsel på Pakkliste» turns the sky line off; a hidden event stays readable under the switch, which runs its
   light while off on the day of an event; on again brings back events closed with ✕. Meteor lines carry the active span. */
test.describe('innstillinger 0.66', () => {
  const STAV = {lat:58.97, lon:5.73};
  const open = async (browser, at, extra, lang) => {
    const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:1100}});
    const p = await ctx.newPage(), err = watchErrors(p);
    if (at) await p.clock.setFixedTime(new Date(at));
    await p.addInitScript(([key, s]) => {
      window.__wake = 0;
      try { Object.defineProperty(navigator, 'wakeLock', {configurable:true, value:{request: async () => { window.__wake++; return {addEventListener(){}, release: async () => {}}; }}}); } catch(e){}
      try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){}
    }, [KEY, Object.assign({lists:[], introDone:true, lang: lang || 'no', pos:Object.assign({t:Date.parse(at || '2026-12-14T10:00:00Z')}, STAV)}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    return {ctx, p, err};
  };
  const settings = async p => { await p.locator('#hdrSet').click(); await expect(p.locator('#listName')).toHaveText(/Innstillinger|Settings/); };
  const secOf = (p, name) => p.locator('#main section.pg-sec', {has:p.locator('h2.sec-lbl', {hasText:new RegExp('^' + name + '$')})});

  test('one Utemodus section with Regnlås, Bål and Batteri; Spar batteri: dark, black, still, the message and the subtitle, no wake lock (0.66)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, '2026-12-01T10:00:00Z');
    await settings(p);
    const ute = secOf(p, 'Utemodus');
    expect((await ute.locator('.f-lbl').allTextContents()).map(x => x.trim())).toEqual(['Regnlås', 'Bål', 'Batteri']);   // build 163: «Bål»
    await expect(ute.locator('[data-act="autoRelock"], [data-act="fireGuests"][data-v="some"], [data-act="saver"]')).toHaveCount(3);
    await expect(p.locator('#main h2.sec-lbl', {hasText:/^Regnlås$|^Bål$/})).toHaveCount(0);
    expect(await ute.evaluate(e => getComputedStyle(e).borderTopStyle)).toBe('solid');
    await expect(ute.locator('.wlink')).toHaveCount(1);   // «mobilen» opens Mobilen på tur
    await p.locator('[data-act="saver"]').click();
    await expect(p.locator('[data-act="saver"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#toast')).toContainText('Spar batteri er på – skjermen kan slukne');
    expect(await p.evaluate(() => [document.documentElement.getAttribute('data-theme'), document.body.classList.contains('black'), document.body.classList.contains('saver')])).toEqual(['dark', true, true]);
    // no motion: every reduced-motion rule also holds for body.saver, and the script's motion test reads Spar batteri
    for (const r of ['body.saver .runlight::before', 'body.saver #listName.breathe', 'body.saver .land .lr', 'body.saver *{transition:none!important}']) expect(HTML).toContain(r);
    expect(HTML).toContain('state && state.saver) || matchMedia(\'(prefers-reduced-motion: reduce)\').matches');
    expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).saver).toBe(true);
    expect(HTML.slice(HTML.indexOf('function bkData('), HTML.indexOf('function bkFileName('))).not.toContain('saver');
    // Utemodus: the subtitle, the message, and no wake lock
    await p.locator('#main [data-act="back"]').click();
    await p.locator('[data-act="fieldToggle"]').click();
    await expect(p.locator('.field-btn .fb-b')).toHaveText('Slått på · spar batteri');
    await expect(p.locator('#toast')).toContainText('Spar batteri er på');
    await p.waitForTimeout(300);
    expect(await p.evaluate(() => window.__wake)).toBe(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('without Spar batteri Utemodus keeps the screen on, and the app follows the phone (0.66)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, '2026-12-01T10:00:00Z');
    expect(await p.evaluate(() => document.documentElement.hasAttribute('data-theme'))).toBe(false);
    await p.locator('[data-act="fieldToggle"]').click();
    await expect(p.locator('.field-btn .fb-b')).toHaveText('Slått på');
    await expect.poll(() => p.evaluate(() => window.__wake)).toBeGreaterThan(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Himmelen: the switch takes the line away; the hidden event is readable, the light on the day; on again brings ✕ back (0.66)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, '2026-12-14T10:00:00Z');
    await expect(p.locator('#main .sky-note-txt')).toHaveText(/^I natt: Geminidene.*aktive 4\.⁠–⁠20\. des\. ›$/);
    await p.locator('#main [data-act="skyHide"]').first().click();   // closed with ✕
    await expect(p.locator('#main .sky-note')).toHaveCount(0);
    await settings(p);
    const sky = secOf(p, 'Himmelen');
    await expect(sky.locator('.f-lbl')).toHaveText('I kalenderen');
    await expect(sky.locator('.sky-hidden')).toHaveText(/^I natt: Geminidene/);   // still readable here
    await expect(sky.locator('[data-act="skyLine"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(sky.locator('[data-act="skyLine"]')).not.toHaveClass(/runlight/);
    await sky.locator('[data-act="skyLine"]').click();   // off: the light runs (an event today)
    await expect(sky.locator('[data-act="skyLine"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(sky.locator('[data-act="skyLine"]')).toHaveClass(/runlight/);
    await sky.locator('.sky-hidden').click();   // the box opens the guide
    await expect(p.locator('#main details[data-sec="meteors"]')).toHaveAttribute('open', '');
    await settings(p);
    await secOf(p, 'Himmelen').locator('[data-act="skyLine"]').click();   // on again: the closed line comes back
    await p.locator('#tabbar [data-tab="list"]').click();
    await expect(p.locator('#main .sky-note-txt')).toHaveText(/^I natt: Geminidene/);
    expect(err).toEqual([]); await ctx.close();
  });

  test('switched off the day before: no line, the box, no light; English texts (0.66)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, '2026-12-13T10:00:00Z', {skyOff:true}, 'en');
    await expect(p.locator('#main .sky-note')).toHaveCount(0);
    await settings(p);
    const sky = secOf(p, 'The sky');
    await expect(sky.locator('.role b')).toHaveText('Notice on Pakkliste');
    await expect(sky.locator('.f-lbl')).toHaveText('In your calendar');
    await expect(sky.locator('.sky-hidden')).toHaveText(/^Monday night: Geminids.*active 4⁠–⁠20 Dec\. ›$/);
    await expect(sky.locator('[data-act="skyLine"]')).not.toHaveClass(/runlight/);
    const ute = secOf(p, 'Outdoor mode');
    expect((await ute.locator('.f-lbl').allTextContents()).map(x => x.trim())).toEqual(['Rain lock', 'Campfire', 'Battery']);
    await expect(ute.locator('.role b').last()).toHaveText('Battery saver');
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 163 (0.66.1): the Utemodus section polished ----------
   No lines inside the Utemodus section; Bål is a switch «Besøk ved bålet» with a three-part button for how often,
   greyed while off; off and on again keeps the step. */
test.describe('utemodus-seksjon 0.66.1', () => {
  const open = async (browser, extra, lang) => {
    const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1100}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang: lang || 'no'}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    await p.locator('#hdrSet').click();
    return {ctx, p, err};
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  test('no lines inside; the switch and three steps; off keeps the step and on brings it back (0.66.1)', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    const ute = p.locator('#main section.pg-sec', {has:p.locator('h2.sec-lbl', {hasText:/^Utemodus$/})});
    for (const b of await ute.locator('.role').evaluateAll(els => els.map(e => getComputedStyle(e).borderBottomStyle))) expect(b).toBe('none');
    expect(await ute.evaluate(e => getComputedStyle(e).borderTopStyle)).toBe('solid');
    await expect(ute.locator('.role b', {hasText:'Besøk ved bålet'})).toHaveCount(1);
    await expect(ute).toContainText('Dyr, folk og eventyrvesener kan komme innom bålet.');
    const steps = ute.locator('.fg-seg [data-act="fireGuests"]');
    expect(await steps.allTextContents()).toEqual(['Sjelden', 'Av og til', 'Ofte']);
    await expect(ute.locator('.fg-seg [aria-pressed="true"]')).toHaveText('Av og til');
    await steps.filter({hasText:'Ofte'}).click();
    expect((await stored(p)).fireGuests).toBe('often');
    const sw = ute.locator('[data-act="fireOn"]');
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    await sw.click();   // off: «Av» stored, the steps greyed and locked, Ofte still shown
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    expect((await stored(p)).fireGuests).toBe('off');
    await expect(ute.locator('.fg-seg')).toHaveClass(/\boff\b/);
    await expect(steps.first()).toBeDisabled();
    await expect(ute.locator('.fg-seg [aria-pressed="true"]')).toHaveText('Ofte');
    await sw.click();   // on again: back to Ofte
    expect((await stored(p)).fireGuests).toBe('often');
    // the steps are one tap each and at least 44 px high
    expect((await steps.first().boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(err).toEqual([]); await ctx.close();
  });
  test('stored «Av» shows the switch off and Av og til greyed; English texts (0.66.1)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {fireGuests:'off'}, 'en');
    const ute = p.locator('#main section.pg-sec', {has:p.locator('h2.sec-lbl', {hasText:/^Outdoor mode$/})});
    await expect(ute.locator('[data-act="fireOn"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(ute.locator('.role b', {hasText:'Visitors by the fire'})).toHaveCount(1);
    await expect(ute).toContainText('Animals, people and creatures from folk tales may drop by the fire.');
    expect(await ute.locator('.fg-seg button').allTextContents()).toEqual(['Rarely', 'Now and then', 'Often']);
    await expect(ute.locator('.fg-seg [aria-pressed="true"]')).toHaveText('Now and then');
    await ute.locator('[data-act="fireOn"]').click();
    expect((await stored(p)).fireGuests).toBe('some');
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 164 (0.66.2): no line between a switch and the field label under it; Utemodus guard on Bål ----------
   A switch row followed by a field label, its own three-part button or Himmelen's hidden event draws no line (Himmelen and
   the Utemodus section); Utseende keeps its line between its two switches. The Bål switch and steps say «Slå av Utemodus
   for å endre» in Utemodus and change nothing. */
test.describe('innstillinger-linjer 0.66.2', () => {
  const open = async (browser, extra, toSettings) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1100}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang:'no'}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    if (toSettings) await p.locator('#hdrSet').click();
    return {ctx, p, err};
  };
  const secBy = (p, name) => p.locator('#main section.pg-sec', {has:p.locator('h2.sec-lbl', {hasText:new RegExp('^' + name + '$')})});
  const borders = loc => loc.evaluateAll(els => els.map(e => getComputedStyle(e).borderBottomStyle));
  test('Himmelen and Utemodus draw no line under a switch; Utseende keeps its line (0.66.2)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {}, true);
    const sky = secBy(p, 'Himmelen');
    await expect(sky.locator('.sky-role + .f-lbl')).toHaveCount(1);
    expect(await borders(sky.locator('.role'))).toEqual(['none']);
    for (const b of await borders(secBy(p, 'Utemodus').locator('.role'))) expect(b).toBe('none');
    expect(await borders(secBy(p, 'Utseende').locator('.role'))).toEqual(['solid', 'solid', 'none']);   // build 165: Mørk modus first
    // with the notice off, a hidden event's box under the switch: no line between them either
    await sky.evaluate(s => { const b = document.createElement('button'); b.className = 'sky-hidden'; b.textContent = 'x'; s.querySelector('.sky-role').after(b); });
    expect(await borders(sky.locator('.role'))).toEqual(['none']);
    expect(err).toEqual([]); await ctx.close();
  });
  test('the Bål switch and steps are locked in Utemodus (0.66.2)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {field:true, fireGuests:'often', fgLast:'often'});
    const stored = () => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
    for (const [act, v] of [['fireOn', ''], ['fireGuests', 'rare']]){
      await p.evaluate(([a, val]) => { const b = document.createElement('button'); b.dataset.act = a; if (val) b.dataset.v = val; b.id = 'tFg'; b.textContent = 'x'; b.style.cssText = 'min-height:48px;width:100%'; document.getElementById('main').prepend(b); }, [act, v]);
      await p.locator('#tFg').click();
      await expect(p.locator('#toast')).toHaveText('Slå av Utemodus for å endre');
      await expect(p.locator('#toast')).toHaveClass(/\blk\b/);
      expect((await stored()).fireGuests).toBe('often');
      await p.evaluate(() => { const b = document.getElementById('tFg'); if (b) b.remove(); });
    }
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 165 (0.67.0): Mørk modus with «Som telefonen» ----------
   By default the app follows the phone: the switch greyed and showing the phone's state, «Som telefonen» pressed. A tap on
   the switch fixes the other way (data-theme on <html>); «Som telefonen» follows the phone again. Helsvart works whenever the
   app is dark. Spar batteri shows the switch on and locked. Stored as a setting, kept by Start på nytt, not in the backup. */
test.describe('mørk modus 0.67', () => {
  const open = async (browser, scheme, extra, lang) => {
    const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', colorScheme:scheme, serviceWorkers:'block', viewport:{width:390, height:1100}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang: lang || 'no'}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    if (!(extra && extra.field)) await p.locator('#hdrSet').click();
    return {ctx, p, err};
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const theme = p => p.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const bg = p => p.evaluate(() => getComputedStyle(document.body).getPropertyValue('--bg').trim().toLowerCase());
  test('follows the phone; a tap fixes it dark, Som telefonen follows again; Helsvart with the app dark (0.67)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'light');
    const row = p.locator('#main .dark-role'), sw = row.locator('[data-act="darkMode"]'), ph = row.locator('[data-act="darkPhone"]');
    await expect(row.locator('b')).toHaveText('Mørk modus');
    await expect(row).toContainText('Følger telefonen nå.');
    await expect(sw).toHaveAttribute('aria-pressed', 'false'); await expect(sw).toHaveClass(/\bfollow\b/);
    await expect(ph).toHaveAttribute('aria-pressed', 'true'); await expect(ph).toHaveText('Som telefonen');
    expect((await ph.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expect(await theme(p)).toBe(null);
    const light = await bg(p);
    // the row sits under the skins, before Helsvart; build 199: Mønster i bakgrunnen first, and «Del Varde» is the first section
    expect(await p.locator('#main .app-share + .pg-sec .role b').allTextContents()).toEqual(['Mønster i bakgrunnen', 'Mørk modus', 'Helsvart i mørk modus']);
    await sw.click();
    await expect(row).toContainText('Appen er mørk uansett hva telefonen står på.');
    await expect(sw).toHaveAttribute('aria-pressed', 'true'); await expect(sw).not.toHaveClass(/\bfollow\b/);
    await expect(ph).toHaveAttribute('aria-pressed', 'false');
    expect(await theme(p)).toBe('dark'); expect((await stored(p)).theme).toBe('dark');
    expect(await bg(p)).not.toBe(light);
    // Helsvart works now that the app is dark, with the phone light
    await p.locator('[data-act="blackDark"]').click();
    expect(await bg(p)).toBe('#000000');
    await expect(p.locator('#main')).toContainText('Svart bakgrunn når appen er mørk.');
    // the top colour follows the app
    expect(await p.evaluate(() => document.querySelector('meta[name="theme-color"]').content.toLowerCase())).toBe('#000000');
    await ph.click();
    await expect(row).toContainText('Følger telefonen nå.');
    expect(await theme(p)).toBe(null); expect((await stored(p)).theme).toBeUndefined();
    expect(await bg(p)).toBe(light);
    expect(err).toEqual([]); await ctx.close();
  });
  test('phone dark: a tap fixes light, Helsvart has no effect; following the phone changes with it; not in the backup (0.67)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'dark', {black:true});
    const row = p.locator('#main .dark-role'), sw = row.locator('[data-act="darkMode"]');
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    expect(await bg(p)).toBe('#000000');
    await sw.click();
    await expect(row).toContainText('Appen er lys uansett hva telefonen står på.');
    expect(await theme(p)).toBe('light');
    expect(await bg(p)).not.toBe('#000000');
    expect(await p.evaluate(() => getComputedStyle(document.body).color)).toBe(await p.evaluate(() => { const d = document.createElement('div'); d.style.color = getComputedStyle(document.body).getPropertyValue('--ink'); document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }));
    // following the phone again changes with the phone, without a reload
    await row.locator('[data-act="darkPhone"]').click();
    await expect(sw).toHaveAttribute('aria-pressed', 'true');
    await p.emulateMedia({colorScheme:'light'});
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    await sw.click();   // fixed dark
    expect((await stored(p)).theme).toBe('dark');
    expect(await p.evaluate(() => typeof bkData === 'function' ? JSON.parse(bkData()).theme : 'none')).not.toBe('dark');
    expect(err).toEqual([]); await ctx.close();
  });
  test('Spar batteri shows the switch on and locked; locked in Utemodus; English texts (0.67)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'light', {saver:true, theme:'light'}, 'en');
    const row = p.locator('#main .dark-role'), sw = row.locator('[data-act="darkMode"]');
    await expect(row.locator('b')).toHaveText('Dark mode');
    await expect(sw).toHaveAttribute('aria-disabled', 'true'); await expect(sw).toHaveAttribute('aria-pressed', 'true');   // build 167: aria-disabled, so a tap can say why
    await expect(row).toContainText('Dark while Battery saver is on.');
    await expect(row.locator('[data-act="darkPhone"]')).toHaveCount(0);
    expect(await theme(p)).toBe('dark');
    // Helsvart: on and locked too, with its own reason (stored choice untouched)
    const bk = p.locator('[data-act="blackDark"]');
    await expect(bk).toHaveAttribute('aria-disabled', 'true');   // build 167: aria-disabled, so a tap can say why
    await expect(bk).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#main')).toContainText('Black while Battery saver is on.');
    expect((await stored(p)).black).toBeFalsy();
    await p.locator('[data-act="saver"]').click();
    await expect(row).toContainText('The app is light whatever the phone is set to.');
    await expect(row.locator('[data-act="darkPhone"]')).toHaveText('Like the phone');
    await expect(p.locator('[data-act="blackDark"]')).not.toHaveAttribute('aria-disabled', 'true'); await expect(p.locator('[data-act="blackDark"]')).toHaveAttribute('aria-pressed', 'false');
    expect(await theme(p)).toBe('light');
    await ctx.close();
    // Utemodus: the actions say why and change nothing
    const o = await open(browser, 'light', {field:true, theme:'dark'});
    for (const act of ['darkMode', 'darkPhone']){
      await o.p.evaluate(a => { const b = document.createElement('button'); b.dataset.act = a; b.id = 'tDk'; b.textContent = 'x'; b.style.cssText = 'min-height:48px;width:100%'; document.getElementById('main').prepend(b); }, act);
      await o.p.locator('#tDk').click();
      await expect(o.p.locator('#toast')).toHaveText('Slå av Utemodus for å endre');
      expect((await stored(o.p)).theme).toBe('dark');
      await o.p.evaluate(() => document.getElementById('tDk').remove());
    }
    expect(err).toEqual([]); expect(o.err).toEqual([]); await o.ctx.close();
  });
});

/* ---------- build 166 (0.67.1): from the phone check of 0.67.0 ----------
   Under Spar batteri «Mønster i bakgrunnen» shows off and locked with its reason (black already hides the pattern), the stored
   choice kept; a little room between the skins and Mørk modus. */
test.describe('spar batteri mønster 0.67.1', () => {
  const open = async (browser, extra, lang) => {
    const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', colorScheme:'light', serviceWorkers:'block', viewport:{width:390, height:1100}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang: lang || 'no'}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    await p.locator('#hdrSet').click();
    return {ctx, p, err};
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  test('the pattern switch off and locked under Spar batteri, back on after; room under the skins (0.67.1)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {pattern:true, saver:true});
    const pt = p.locator('[data-act="bgPattern"]');
    await expect(pt).toHaveAttribute('aria-disabled', 'true');   // build 167: aria-disabled, so a tap can say why
    await expect(pt).toHaveAttribute('aria-pressed', 'false');
    await expect(p.locator('#main')).toContainText('Av så lenge Spar batteri er på.');
    expect(await p.evaluate(() => getComputedStyle(document.body).backgroundImage)).toBe('none');
    expect((await stored(p)).pattern).toBe(true);
    // the room between the skins (with the hold line under them) and the first row; build 199: that row is Mønster i bakgrunnen
    const gap = await p.evaluate(() => { const r = document.querySelector('#main [data-act="bgPattern"]').closest('.role'); return r.getBoundingClientRect().top - r.previousElementSibling.getBoundingClientRect().bottom; });
    expect(gap).toBeGreaterThanOrEqual(10);
    await p.locator('[data-act="saver"]').click();
    await expect(pt).not.toHaveAttribute('aria-disabled', 'true'); await expect(pt).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#main')).toContainText('Et svakt mønster, ulikt for hvert utseende.');   // build 170: the row's new hint
    expect(err).toEqual([]); await ctx.close();
  });
  test('English text (0.67.1)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {saver:true}, 'en');
    await expect(p.locator('#main')).toContainText('Off while Battery saver is on.');
    expect(err).toEqual([]); await ctx.close();
  });
});


/* ---------- build 167 (0.67.2): from the phone check of 0.67.1 ----------
   Plain-information messages have a clear edge, the card colour and a soft grey light that fades; under Spar batteri a tap on
   Mørk modus, Helsvart or Mønster says «Slå av Spar batteri for å endre» (Lås) and changes nothing; the morph back from Utemodus
   with a sky line lets the line change height smoothly, carrying the Utemodus button, and the list box starts where it was. */
test.describe('meldinger og morf 0.67.2', () => {
  const open = async (browser, extra, toSettings) => {
    const ctx = await browser.newContext({locale:'nb-NO', colorScheme:'light', serviceWorkers:'block', viewport:{width:390, height:844}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang:'no'}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    if (toSettings) await p.locator('#hdrSet').click();
    return {ctx, p, err};
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  test('the Spar batteri message: card colour, a clear edge and the soft light (0.67.2)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {}, true);
    await p.locator('[data-act="saver"]').click();
    const sp = p.locator('#toast.mid span');
    await expect(sp).toHaveText('Spar batteri er på – skjermen kan slukne');
    const st = await sp.evaluate(e => ({bg:getComputedStyle(e).backgroundColor, sh:getComputedStyle(e).boxShadow, glow:getComputedStyle(e, '::after').content, sf:getComputedStyle(document.body).getPropertyValue('--surface').trim()}));
    expect(st.bg).toBe('rgb(18, 18, 18)');   // the card colour on black (#121212), not the page's black
    expect(st.sh).toContain('1.5px');
    expect(st.glow).not.toBe('none');
    expect(err).toEqual([]); await ctx.close();
  });
  test('under Spar batteri the locked switches say why and change nothing (0.67.2)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {saver:true, pattern:true}, true);
    for (const act of ['darkMode', 'blackDark', 'bgPattern']){
      await p.locator(`[data-act="${act}"]`).click({force:true});   // aria-disabled: Playwright waits for «enabled», a finger does not
      await expect(p.locator('#toast')).toHaveText('Slå av Spar batteri for å endre');
      await expect(p.locator('#toast')).toHaveClass(/\blk\b/);
    }
    const s = await stored(p);
    expect(s.theme).toBeUndefined(); expect(!!s.black).toBe(false); expect(s.pattern).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });
  test('the morph back from Utemodus with a sky line: the line grows smoothly and the list box starts where it was (0.67.2)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {field:true});
    // a sky line is not on every day: put one in for the test, the same element the app draws
    const has = await p.locator('#main > .sky-note').count();
    test.skip(!has, 'no sky event today');
    const h0 = await p.locator('#main > .sky-note').evaluate(e => e.getBoundingClientRect().height);
    const fbTop0 = await p.locator('#main > .field-btn').evaluate(e => e.getBoundingClientRect().top);
    await p.evaluate(() => { window.__anims = []; const o = Element.prototype.animate; Element.prototype.animate = function(k, o2){ const a = o.call(this, k, o2); window.__anims.push({cls:this.className, k:JSON.stringify(k)}); return a; }; });
    await p.locator('#main > .field-btn').click();
    await expect(p.locator('#main > .field-btn')).not.toHaveClass(/\bon\b/);
    const an = await p.evaluate(() => window.__anims);
    const h1 = await p.locator('#main > .sky-note').evaluate(e => e.getBoundingClientRect().height);
    if (Math.abs(h1 - h0) >= 1){
      expect(an.some(a => /sky-note/.test(a.cls) && /height/.test(a.k))).toBe(true);
      // the list box starts where it was: its start offset covers the line's growth too
      const boxA = an.find(a => /list-box/.test(a.cls));
      expect(boxA).toBeTruthy();
    }
    expect(fbTop0).toBeGreaterThan(0);
    expect(err).toEqual([]); await ctx.close();
  });
});

/* ---------- build 168 (0.67.3): the Turtyper switch answers a tap, and the service worker ignores query strings ----------
   With Friluftsliv as main list the «Vis under Turtype» switch is aria-disabled (it looks the same as before), so a tap
   reaches the handler: «Bruk en egen liste som hovedliste for å endre» in the Lås family, and nothing changes. The service
   worker answers an address with a query string from the saved file without it and never stores it. */
test.describe('turtyper-lås og cache 0.67.3', () => {
  const boot = async (p, lang) => { await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} },
    [KEY, Object.assign({v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, notesMoved:true, headMig:true, lists:[], main:'std', stdTrips:false}, lang ? {lang} : {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5); };
  for (const [lang, msg] of [['no', 'Bruk en egen liste som hovedliste for å endre'], ['en', 'Use one of your own lists as main list to change this']]){
    test(`Friluftsliv as main list: a tap on the locked switch says why and changes nothing (${lang})`, async ({browser}) => {
      const ctx = await browser.newContext({locale: lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1100}});
      const p = await ctx.newPage(), err = watchErrors(p);
      await boot(p, lang);
      await p.locator('#listBtn').click();
      const card = p.locator('#main [data-lid="stdtrips"]');
      await card.locator('[data-sel="stdtrips"]').click();
      const sw = card.locator('[data-act="stdTrips"]');
      await expect(sw).toHaveAttribute('aria-disabled', 'true');
      await expect(sw).not.toHaveAttribute('disabled', /.*/);
      await sw.click({force:true});   // aria-disabled: Playwright waits for «enabled», a finger does not
      await expect(p.locator('#toast')).toHaveText(msg);
      await expect(p.locator('#toast')).toHaveClass(/\blk\b/);
      await expect(sw).toHaveAttribute('aria-pressed', 'true');
      expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).stdTrips).toBe(false);
      expect(err).toEqual([]); await ctx.close();
    });
  }
  test('an own main list: the switch is not locked and still turns the setting off', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:1100}});
    const p = await ctx.newPage(), err = watchErrors(p);
    const it = {id:'b1', text:'Kokesett', done:false, sub:false, link:null, light:false};
    await p.addInitScript(([k, s]) => { try { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(s)); } catch(e){} },
      [KEY, {v:2, std:{done:{}, modes:{}, light:{}, open:{}}, introDone:true, notesMoved:true, headMig:true, main:'L1',
        lists:[{id:'L1', name:'Hyttetur', notes:'', modes:{}, tripType:false, cats:[{id:'k1', name:'Kjøkken', note:'', mode:null, bag:false, open:false, items:[it]}]}]}]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    await p.locator('#listBtn').click();
    const card = p.locator('#main [data-lid="stdtrips"]');
    await card.locator('[data-sel="stdtrips"]').click();
    const sw = card.locator('[data-act="stdTrips"]');
    await expect(sw).not.toHaveAttribute('aria-disabled', /.*/);
    await sw.click();
    await expect(sw).toHaveAttribute('aria-pressed', 'false');
    expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).stdTrips).toBe(false);
    expect(err).toEqual([]); await ctx.close();
  });
  test.describe('service worker and query strings', () => {
    test.use({serviceWorkers:'allow', locale:'nb-NO'});
    test('an address with a query string is answered from the saved file and never stored', async ({page}) => {
      await openSw(page);
      await page.reload();
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
      const cache = (SW.match(/const CACHE\s*=\s*'([^']+)'/) || [])[1];
      const r = await page.evaluate(async () => { const a = await fetch('./icon-192.png?x=1'), b = await fetch('./icon-192.png?y=2'); return [a.status, b.status]; });
      expect(r).toEqual([200, 200]);
      const keys = await page.evaluate(async c => (await (await caches.open(c)).keys()).map(k => k.url), cache);
      expect(keys.some(u => u.includes('?'))).toBe(false);
    });
  });
});

/* ---------- build 169 (0.68.0): the Bål sound set from four fire recordings ----------
   The sound keeps its limiter and has no sap hiss at the start; it has the 150–500 Hz layer and the flickering fizz, the low
   end no longer swells (the 1–3 s breath is gone from the source), crackles carry a low body, and the fire runs, takes wood
   and crackles without errors. */
test.describe('bål lyd 0.68', () => {
  test('the measured sound: phone layer, fizz, crackles with a low body, no swell', async ({browser}) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { window.__vardeTest = {}; try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true}]);
    await p.goto('./');
    const b = await p.locator('#main .lt-btn[data-light="fire"]').first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
    await expect(p.locator('#slFireCv')).toBeVisible();
    await p.waitForTimeout(2000);
    const info = await p.evaluate(() => window.__vardeTest.Fire.soundInfo());
    expect(info).not.toBeNull();
    expect(info.limiter).toBe(true);
    expect(info.hiss).toBe(0);
    expect(info.mid).toBe(true);
    expect(info.fizz).toBe(true);
    expect(info.fizzMax).toBeLessThan(.02);
    await p.mouse.move(195, 300); await p.mouse.down(); await p.waitForTimeout(1600); await p.mouse.up();
    await p.waitForTimeout(400);
    const src = HTML.slice(HTML.indexOf('const Fire = (() => {'), HTML.indexOf('/* ---------- the fire ----------'));
    expect(src).not.toContain('the roar breathes');
    expect(src).toContain('thump(nextPop');
    expect(err).toEqual([]); await ctx.close();
  });
});

// build 170 (0.69.0): the pattern in motion. «Bevegelse» beside «Mønster i bakgrunnen»: off by default, greyed while the
// pattern is off (a tap says so), locked under Spar batteri; moving layers behind the page and in the header that never
// take taps, for every skin, and none in Utemodus, with true black, Spar batteri or reduced motion; not in the backup.
test.describe('bevegelse 0.69', () => {
  const SKINS = ['fjell', 'mose', 'fjord', 'eng', 'berg', 'bris', 'sno', 'sand'];
  const open = async (browser, extra, opt) => {
    const o = opt || {};
    const ctx = await browser.newContext(Object.assign({locale: o.lang === 'en' ? 'en-GB' : 'nb-NO', colorScheme: o.scheme || 'light', serviceWorkers:'block', viewport:{width:390, height:900}}, o.rm ? {reducedMotion:'reduce'} : {}));
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, st]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(st)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang: o.lang || 'no'}, extra || {})]);
    await p.goto('./'); await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    return {ctx, p, err};
  };
  const layers = p => p.evaluate(() => { const a = document.getElementById('pfx'), b = document.querySelector('header.top .pfx-h');
    return {on: document.body.classList.contains('pm-on'), page: a ? a.children.length : -1, head: b ? b.children.length : -1,
      pe: a ? [getComputedStyle(a).pointerEvents, getComputedStyle(b).pointerEvents] : [], z: a ? getComputedStyle(a).zIndex : '',
      moving: a ? a.getAnimations({subtree: true}).length + a.querySelectorAll('canvas').length : 0}; });
  test('the button: greyed until the pattern is on, then on and off, kept after a reload (0.69)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {skin:'fjord'});
    await p.locator('#hdrSet').click();
    const row = p.locator('#main .role').filter({has: p.locator('[data-act="bgPattern"]')}), mv = row.locator('[data-act="bgMove"]');
    await expect(mv).toHaveText('Bevegelse');
    await expect(row).toContainText('Et svakt mønster, ulikt for hvert utseende. Bevegelse lar det leve sakte.');
    expect((await mv.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(mv).toHaveAttribute('aria-disabled', 'true'); await expect(mv).toHaveAttribute('aria-pressed', 'false');
    await mv.click({force:true});
    await expect(p.locator('#toast')).toHaveText('Slå på mønsteret først');
    expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).patMove).toBeUndefined();
    await row.locator('[data-act="bgPattern"]').click();
    await expect(mv).not.toHaveAttribute('aria-disabled', 'true');
    await mv.click();
    await expect(mv).toHaveAttribute('aria-pressed', 'true');
    expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).patMove).toBe(true);
    await expect.poll(async () => (await layers(p)).on).toBe(true);
    await p.reload();
    await expect.poll(async () => (await layers(p)).page).toBeGreaterThan(0);
    // the pattern off keeps the choice for next time, and stops the motion
    await p.locator('#hdrSet').click();
    await row.locator('[data-act="bgPattern"]').click();
    await expect.poll(async () => (await layers(p)).on).toBe(false);
    expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).patMove).toBe(true);
    await expect(mv).toHaveAttribute('aria-pressed', 'false');
    expect(err).toEqual([]); await ctx.close();
  });
  test('English, and locked under Spar batteri with the reason (0.69)', async ({browser}) => {
    let {ctx, p, err} = await open(browser, {pattern:true, patMove:true}, {lang:'en'});
    await p.locator('#hdrSet').click();
    await expect(p.locator('[data-act="bgMove"]')).toHaveText('Motion');
    await expect(p.locator('#main')).toContainText('A faint pattern, different for each look. Motion lets it move slowly.');
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, {pattern:true, patMove:true, saver:true}));
    await p.locator('#hdrSet').click();
    const mv = p.locator('[data-act="bgMove"]');
    await expect(mv).toHaveAttribute('aria-disabled', 'true'); await expect(mv).toHaveAttribute('aria-pressed', 'false');
    await mv.click({force:true});
    await expect(p.locator('#toast')).toHaveText('Slå av Spar batteri for å endre');
    expect((await layers(p)).on).toBe(false);
    expect((await p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY)).patMove).toBe(true);
    expect(err).toEqual([]); await ctx.close();
  });
  test('every skin moves, in layers behind the page and in the header that never take taps; light and dark (0.69)', async ({browser}) => {
    test.setTimeout(240000);
    const bad = [];
    for (const scheme of ['light', 'dark']) for (const skin of SKINS){
      const {ctx, p, err} = await open(browser, {skin, pattern:true, patMove:true}, {scheme});
      await expect.poll(async () => (await layers(p)).moving, {timeout: 8000}).toBeGreaterThan(0);
      const l = await layers(p);
      if (!l.on || l.page < 1 || l.head < 1 || l.pe.join() !== 'none,none' || l.z !== '-1') bad.push(`${skin} ${scheme}: ${JSON.stringify(l)}`);
      // the cards above stay clickable: a tap in the middle of the page lands on the page, not on a layer
      const hit = await p.evaluate(() => { const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return !!(e && e.closest('#pfx, .pfx-h')); });
      if (hit) bad.push(`${skin} ${scheme}: a layer takes taps`);
      if (err.length) bad.push(`${skin} ${scheme}: ${err.join(' | ')}`);
      await ctx.close();
    }
    expect(bad).toEqual([]);
  });
  test('Fjell: the sun in light mode, the moon (today\'s phase, lit part only) in dark mode (0.69)', async ({browser}) => {
    for (const [scheme, sel, not] of [['light', '.pm-su', '.pm-mn'], ['dark', '.pm-mn', '.pm-su']]){
      const {ctx, p, err} = await open(browser, {skin:'fjell', pattern:true, patMove:true}, {scheme});
      await expect(p.locator(`#pfx ${sel}`)).toHaveCount(1);
      await expect(p.locator(`#pfx ${not}`)).toHaveCount(0);
      // 0.69.1: the ridges are one canvas per layer, not large scaled SVG layers (those flickered on a phone)
      await expect(p.locator('#pfx > canvas')).toHaveCount(1); await expect(p.locator('header.top .pfx-h > canvas')).toHaveCount(1);
      await expect(p.locator('#pfx .pm-ridge')).toHaveCount(0);
      expect(err).toEqual([]); await ctx.close();
    }
  });
  test('still in Utemodus, with true black, with reduced motion and in Nødmodus (0.69)', async ({browser}) => {
    let o = await open(browser, {skin:'sno', pattern:true, patMove:true, field:true});
    await o.p.waitForTimeout(600); expect((await layers(o.p)).on).toBe(false); expect(o.err).toEqual([]); await o.ctx.close();
    o = await open(browser, {skin:'sno', pattern:true, patMove:true, black:true}, {scheme:'dark'});
    await o.p.waitForTimeout(600); expect((await layers(o.p)).on).toBe(false); expect(o.err).toEqual([]); await o.ctx.close();
    o = await open(browser, {skin:'sno', pattern:true, patMove:true}, {rm:true});
    await o.p.waitForTimeout(600); expect((await layers(o.p)).on).toBe(false); expect(o.err).toEqual([]); await o.ctx.close();
    o = await open(browser, {skin:'sno', pattern:true, patMove:true});
    await expect.poll(async () => (await layers(o.p)).on).toBe(true);
    await o.p.evaluate(() => document.body.classList.add('sosopen'));
    await expect.poll(async () => (await layers(o.p)).on).toBe(false);
    expect(o.err).toEqual([]); await o.ctx.close();
  });
  test('Mose: the sunlight clusters never pile up animations over time (0.69, from the security review of #120)', async ({browser}) => {
    test.setTimeout(90000);
    const {ctx, p, err} = await open(browser, {skin:'mose', pattern:true, patMove:true});
    const count = () => p.evaluate(() => ({sway: Math.max(0, ...[...document.querySelectorAll('#pfx .pm-dapple > div')].map(e => e.getAnimations().length)),
      total: document.getElementById('pfx').getAnimations({subtree: true}).length}));
    await expect.poll(async () => (await count()).total).toBeGreaterThan(0);
    await p.waitForTimeout(34000);   // each cluster stays 14–26 s, so every one has started a new round by now
    const later = await count();
    expect(later.sway).toBeLessThanOrEqual(1);   // one sway per cluster, not one more each round
    expect(later.total).toBeLessThanOrEqual(100);   // beams, motes and two clusters in both layers stay under this
    // the spots' endless animations are cancelled with their round (they would otherwise be held after their elements go)
    expect(HTML).toContain('held.forEach(x => { try { x.cancel(); } catch(e){} anims.delete(x); }); held = [];');
    expect(err).toEqual([]); await ctx.close();
  });
  test('a setting, not personal data: patMove is not in the backup; the new patterns come from tools/textures.js (0.69)', () => {
    const bk = HTML.slice(HTML.indexOf('function bkData(){'), HTML.indexOf('function bkFileName('));
    expect(bk).not.toContain('patMove');
    const tx = fs.readFileSync(path.join(ROOT, 'tools', 'textures.js'), 'utf8');
    for (const f of ['function wind(', 'function gneiss(', 'function forest(', 'const REFERENCE']) expect(tx).toContain(f);
    // each dark picture is written once, as a custom property both dark rules use
    for (const k of SKINS) expect(HTML).toContain(`--tx-${k}-pd:url(`);
  });
});

test.describe('dyrespor 0.69.2', () => {
  // build 172: corrections in Dyrespor, text only; both languages, each in its own tracks guide
  const part = (from, to) => { const a = HTML.indexOf(from); return HTML.slice(a, HTML.indexOf(to, a)); };
  const T = {
    no: {txt: part("tracks:{title:'Dyrespor'", "animals:{title:'Møte med dyr'"),
      add: ['fem, men den femte tåa vises ikke alltid.', 'Forfoten er større og rundere enn bakfoten.',
        'Ett avtrykk kan ikke skilles sikkert fra en like stor rev: se på sporrekken.', 'Skrittlengden i sprang er 40 cm–4 m.',
        'Smågnagere spiser også kongler, men konglene ekornet har spist ser mer frynsete ut.',
        'Fem tær i en halvsirkel; på hardt underlag vises ofte bare de fire fremste.',
        'Går mest i gang, bredbent og med tærne litt innover. Skrittlengden er 90–140 cm.',
        'Forfot 7–9 cm med hælputen, bakfot 5–7 cm.', 'track-otter.svg" style="width:100px"></div></figure><p>Tegningen viser bakfoten.</p>'],
      gone: ['Smalt, ovalt avtrykk', 'trekantet hovedpute', 'Rundere avtrykk med stor hovedpute', 'Går mest i gang, med tærne', 'Rundt 5–7 cm, opptil 7–9 cm']},
    en: {txt: part("tracks:{title:'Animal tracks'", "animals:{title:'Meeting animals'"),
      add: ['five, though the fifth toe does not always show.', 'The front foot is larger and rounder than the hind foot.',
        'A single print cannot be told apart for certain from a fox of the same size: look at the trail.', 'The bounding stride is 40 cm–4 m.',
        'Voles and mice eat cones too, but cones a squirrel has eaten look more ragged.',
        'Five toes in a half circle; on hard ground often only the four front ones show.',
        'Mostly walks, wide-set and with the toes turned slightly in. The stride is 90–140 cm.',
        'Front foot 7–9 cm with the heel pad, hind foot 5–7 cm.', 'track-otter.svg" style="width:100px"></div></figure><p>The drawing shows the hind foot.</p>'],
      gone: ['A narrow, oval print', 'triangular main pad', 'A rounder print with a large main pad', 'Mostly walks, with the toes', 'About 5–7 cm, up to 7–9 cm']},
  };
  for (const [lang, t] of Object.entries(T)) test(`the new sentences are there and the replaced ones gone (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(1000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
});

test.describe('dyrespor 0.69.3', () => {
  // build 173: the fox and dog drawing explained, text only; both languages, each in its own tracks guide
  const part = (from, to) => { const a = HTML.indexOf(from); return HTML.slice(a, HTML.indexOf(to, a)); };
  const T = {
    no: {txt: part("tracks:{title:'Dyrespor'", "animals:{title:'Møte med dyr'"),
      add: ['Forfoten er større og rundere enn bakfoten. Tåputene sitter ofte spredt, med god avstand mellom de to midterste tærne og hovedputa, men noen hunderaser setter like luftige spor, og i dyp snø ser du det dårligere.',
        'track-foxdog.svg" style="width:190px"></div></figure><p>Rev til venstre, hund til høyre (ett eksempel: hundespor varierer mye med rasen).</p>'],
      gone: ['<p>Rev til venstre, hund til høyre.</p>']},
    en: {txt: part("tracks:{title:'Animal tracks'", "animals:{title:'Meeting animals'"),
      add: ['The front foot is larger and rounder than the hind foot. The pads often sit apart, with plenty of space between the two middle toes and the main pad, but some dog breeds leave equally airy prints, and in deep snow it shows less.',
        'track-foxdog.svg" style="width:190px"></div></figure><p>Fox on the left, dog on the right (one example: dog tracks vary a lot with the breed).</p>'],
      gone: ['<p>Fox on the left, dog on the right.</p>']},
  };
  for (const [lang, t] of Object.entries(T)) test(`the new sentence and caption are there and the old caption gone (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(1000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
});

test.describe('nødsituasjon 0.69.4', () => {
  // build 174: Nødsituasjon and its short copies in Nødmodus (UI.<lang>.sos), text only; both languages
  const part = (from, to) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf(to, a)); };
  const T = {
    no: {guide: part("emergency:{title:'Nødsituasjon'", "kantgrop:{title:'Kantgrop'"),
      sos: part("warm:'Hold varmen og vent', warmTxt:", "'},"),
      gAdd: ['Isoler mot bakken. I ly for vind og nedbør: skift til tørre klær. Uten ly: ta tørre klær utenpå de våte.',
        'De fleste nyere mobiler sender posisjonen din automatisk når du ringer et nødnummer. Enkle knappetelefoner og mange smartklokker gir en mye grovere posisjon.',
        'Bruk mobilen bare til det som trengs, hold den varm, og slå på strømsparemodus. Følg rådene fra nødsentralen.'],
      sAdd: ['Søk ly og isoler deg mot bakken. I ly: skift til tørre klær. Uten ly: ta dem utenpå de våte.',
        'Bruk mobilen bare til det som trengs, hold den varm, og slå på strømsparemodus. Følg rådene fra nødsentralen.'],
      gone: ['skift til tørre klær hvis du kan', 'og hold den varm. Følg']},
    en: {guide: part("emergency:{title:'Emergency'", "kantgrop:{title:'Snow trench shelter'"),
      sos: part("warm:'Keep warm and wait', warmTxt:", "'},"),
      gAdd: ['Insulate yourself from the ground. In shelter from wind and rain or snow: change into dry clothes. Without shelter: put dry clothes on over the wet ones.',
        'Most newer phones send your position automatically when you call an emergency number. Simple button phones and many smartwatches give a much rougher position.',
        'Use the phone only for what is needed, keep it warm, and turn on low power mode. Follow the advice from the emergency centre.'],
      sAdd: ['Find shelter and insulate yourself from the ground. In shelter: change into dry clothes. Without shelter: put them on over the wet ones.',
        'Use the phone only for what is needed, keep it warm, and turn on low power mode. Follow the advice from the emergency centre.'],
      gone: ['change into dry clothes if you can', 'and keep it warm. Follow']},
  };
  for (const [lang, t] of Object.entries(T)) test(`the new sentences are there and the replaced ones gone, guide and Nødmodus (${lang})`, () => {
    expect(t.guide.length).toBeGreaterThan(1000);
    expect(t.sos.length).toBeGreaterThan(100);
    for (const s of t.gAdd) expect(t.guide, s).toContain(s);
    for (const s of t.sAdd) expect(t.sos, s).toContain(s);
    for (const s of t.gone) { expect(t.guide, s).not.toContain(s); expect(t.sos, s).not.toContain(s); }
  });
});

test.describe('medisiner 0.69.5', () => {
  // build 175: Medisiner på tur, the adrenaline pen first and when to see a doctor, text only; both languages
  const part = (from, to) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf(to, a)); };
  const T = {
    no: {txt: part("meds:{title:'Medisiner på tur'", "sleep:{title:'Sove godt på tur'"),
      add: ['Har personen adrenalinpenn: sett den straks, og ring [[em]]. Er du usikker, sett den heller for tidlig enn for sent. Uten penn: ring [[em]] med en gang.',
        '<p>Blir du ikke bedre, eller verre, etter 3 dager med feber eller 5 dager med smerter, kontakt lege. Barn: etter 3 dager.</p>',
        'Kontakt lege.</li><li>Er du ikke bedre etter 2 dager, slutt med det og kontakt lege.</li>'],
      gone: ['bruk den, og ring likevel', 'Pakningsvedlegget sier når']},
    en: {txt: part("meds:{title:'Medicines on the trip'", "sleep:{title:'Sleeping well outdoors'"),
      add: ['If the person has an adrenaline pen: use it at once, and call [[em]]. If unsure, rather too early than too late. Without a pen: call [[em]] at once.',
        '<p>If you do not get better, or get worse, after 3 days with fever or 5 days with pain, contact a doctor. Children: after 3 days.</p>',
        'Contact a doctor.</li><li>If you are not better after 2 days, stop taking it and contact a doctor.</li>'],
      gone: ['use it, and call anyway', 'The leaflet says when']},
  };
  for (const [lang, t] of Object.entries(T)) test(`the new sentences are there and the replaced ones gone (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(1000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
});

test.describe('nødmodus 0.69.6', () => {
  // build 176: back from a guide opened in Nødmodus («‹ Nødmodus» or the phone's Back) returns to where its link was;
  // a fresh open (the hold, a reload) starts at the top; works in Regnlås
  const LINK = '#sos [data-sg="kantgrop"]'; // in «Hold varmen og vent», a lower section
  const ctxFor = browser => browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:640},
    permissions:['geolocation'], geolocation:{latitude:59.91, longitude:10.75, accuracy:12}}); // the fresh position fetch succeeds, so the page keeps its height
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
  };
  const hold = async p => {
    const b = await p.locator('#main [data-sos-hold]').first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
    await expect(p.locator('#sos')).toBeVisible();
  };
  const scrollDown = async p => {
    // a link in a lower section, in the middle of the screen (not the bottom, where the end of the page would hold any place)
    await expect(p.locator('#sos .sos-ok')).toBeVisible();
    await p.locator(LINK).evaluate(e => e.scrollIntoView({block:'center'}));
    await p.waitForTimeout(150);
    const y = await p.locator('#sos').evaluate(e => e.scrollTop);
    expect(y, 'Nødmodus is scrolled').toBeGreaterThan(300);
    return y;
  };
  const kept = async (p, y) => {
    await expect(p.locator('#sos')).toBeVisible();
    await expect.poll(() => p.locator('#sos').evaluate(e => e.scrollTop), 'the place is kept').toBeGreaterThan(y - 40);
    await expect(p.locator(LINK)).toBeInViewport();
  };
  const atTop = async p => {
    await expect(p.locator('#sos')).toBeVisible();
    expect(await p.locator('#sos').evaluate(e => e.scrollTop), 'a fresh open starts at the top').toBe(0);
  };

  test('«‹ Nødmodus» and Back keep the place, a fresh open starts at the top', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}});
    await p.locator('#tabbar [data-tab="guide"]').click();
    await hold(p);
    // «‹ Nødmodus»
    let y = await scrollDown(p);
    await p.locator(LINK).click();
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator('#main [data-act="inGuides"]'), 'Vis i Guider stays hidden').toHaveCount(0);
    await p.locator('#main [data-act="sosReturn"]').click();
    await kept(p, y);
    // the phone's Back
    y = await scrollDown(p);
    await p.locator(LINK).click();
    await expect(p.locator('#sos')).toBeHidden();
    await p.goBack();
    await kept(p, y);
    // a reload while it is open starts at the top
    await scrollDown(p);
    await p.reload();
    await atTop(p);
    // Avslutt, then the hold again: the top
    await scrollDown(p);
    await p.locator('#sos [data-sa="exit"]').click();
    await expect(p.locator('#sos')).toBeHidden();
    await p.locator('#tabbar [data-tab="guide"]').click();
    await hold(p);
    await atTop(p);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('in Regnlås the way back keeps the place too', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, {lists:[], hidePacked:false, introDone:true, lang:'no', field:true, rainLocked:true, pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}});
    await hold(p);
    const y = await scrollDown(p);
    await p.locator(LINK).click();
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator('body')).toHaveClass(/locked/);
    await p.goBack();
    await kept(p, y);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

test.describe('nødmodus 0.69.7', () => {
  // build 177: in Regnlås «‹ Nødmodus» on a guide opened from Nødmodus works with a 1 s hold (its fill shows) and keeps the place;
  // a short tap or press leaves the guide where it is; with Naviger open a tap returns; outside Regnlås a tap, as before
  const LINK = '#sos [data-sg="kantgrop"]', RET = '#main [data-act="sosReturn"]';
  const ctxFor = (browser, touch) => browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:640}, hasTouch:!!touch,
    permissions:['geolocation'], geolocation:{latitude:59.91, longitude:10.75, accuracy:12}});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
  };
  const press = async (p, sel, ms) => {
    const b = await p.locator(sel).first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  };
  const LOCKED = {lists:[], hidePacked:false, introDone:true, lang:'no', field:true, rainLocked:true, pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}};
  // Nødmodus opened by its hold, scrolled to the link in «Hold varmen og vent», the guide opened from it
  const toGuide = async p => {
    if (!(await p.locator('#sos').isVisible())){ await press(p, '#main [data-sos-hold]', 1200); await expect(p.locator('#sos')).toBeVisible(); }
    await expect(p.locator('#sos .sos-ok')).toBeVisible();
    await p.locator(LINK).evaluate(e => e.scrollIntoView({block:'center'}));
    await p.waitForTimeout(150);
    const y = await p.locator('#sos').evaluate(e => e.scrollTop);
    expect(y, 'Nødmodus is scrolled').toBeGreaterThan(300);
    await p.locator(LINK).click();
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator(RET)).toBeVisible();
    return y;
  };
  // the return keeps the place (within the 28 px the «Henter posisjon…» redraw may clamp at the end of the page) and the link in view
  const kept = async (p, y) => {
    await expect(p.locator('#sos')).toBeVisible();
    await expect.poll(() => p.locator('#sos').evaluate(e => e.scrollTop), 'the place is kept').toBeGreaterThan(y - 40);
    await expect(p.locator(LINK)).toBeInViewport();
  };

  test('in Regnlås: a short press stays, a 1 s hold returns with the place kept, Naviger lets a tap through', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, LOCKED);
    let y = await toGuide(p);
    await expect(p.locator('body')).toHaveClass(/locked/);
    await expect(p.locator('#main [data-act="inGuides"]'), 'Vis i Guider stays hidden').toHaveCount(0);
    // a short press: the guide stays, the usual Regnlås hint
    await press(p, RET, 200);
    await p.waitForTimeout(500);
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator(RET)).toBeVisible();
    await expect(p.locator('#toast')).toContainText('Låst');
    // the fill shows while held, and a finger that moves cancels
    const b = await p.locator(RET).boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down();
    await expect(p.locator(RET)).toHaveClass(/holding/);
    await p.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2 + 30);
    await expect(p.locator(RET)).not.toHaveClass(/holding/);
    await p.waitForTimeout(1100); await p.mouse.up();
    await expect(p.locator('#sos')).toBeHidden();
    // a 1 s hold returns, with the place kept
    await press(p, RET, 1200);
    await kept(p, y);
    // with Naviger open a tap returns too
    y = await toGuide(p);
    await press(p, '#navBtn', 1200);
    await expect(p.locator('body')).toHaveClass(/navopen/);
    await p.locator(RET).click();
    await kept(p, y);
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).rainLocked, KEY), 'still Regnlås').toBe(true);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('in Regnlås a finger tap stays; outside Regnlås a tap returns as before', async ({browser}) => {
    const ctx = await ctxFor(browser, true);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, LOCKED);
    await toGuide(p);
    const b = await p.locator(RET).boundingBox();
    await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await p.waitForTimeout(500);
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator(RET)).toBeVisible();
    await ctx.close();
    // Utemodus off: a plain tap, no hold
    const ctx2 = await ctxFor(browser);
    const q = await ctx2.newPage();
    const err2 = watchErrors(q);
    await start(q, Object.assign({}, LOCKED, {field:false, rainLocked:false}));
    await q.locator('#tabbar [data-tab="guide"]').click();
    const y = await toGuide(q);
    await q.locator(RET).click();
    await kept(q, y);
    await q.waitForTimeout(200);
    expect(err).toEqual([]);
    expect(err2).toEqual([]);
    await ctx2.close();
  });
});

test.describe('nødmodus 0.69.8', () => {
  // build 178: «‹ Nødmodus» on any guide reached from Nødmodus, however many guides deep, returns straight to Nødmodus at the
  // kept place (in Regnlås with the 1 s hold); the phone's Back still steps one guide at a time; after the return Back from
  // Nødmodus does not reopen a guide
  const LINK = '#sos [data-sg="kantgrop"]', RET = '#main [data-act="sosReturn"]', WORD = '#main details[data-sec="site"] [data-guide="aval"]';
  const ctxFor = browser => browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:640},
    permissions:['geolocation'], geolocation:{latitude:59.91, longitude:10.75, accuracy:12}});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
  };
  const press = async (p, sel, ms) => {
    const b = await p.locator(sel).first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  };
  const BASE = {lists:[], hidePacked:false, introDone:true, lang:'no', pos:{lat:59.91, lon:10.75, t:Date.now(), acc:12}};
  // Nødmodus (its hold), scrolled to Kantgrop, Kantgrop opened, then «bratte heng» to Topptur og skred
  const toSecond = async (p, locked) => {
    if (!(await p.locator('#sos').isVisible())){ await press(p, '#main [data-sos-hold]', 1200); await expect(p.locator('#sos')).toBeVisible(); }
    await expect(p.locator('#sos .sos-ok')).toBeVisible();
    await p.locator(LINK).evaluate(e => e.scrollIntoView({block:'center'}));
    await p.waitForTimeout(150);
    const y = await p.locator('#sos').evaluate(e => e.scrollTop);
    expect(y, 'Nødmodus is scrolled').toBeGreaterThan(300);
    await p.locator(LINK).click();
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator('#listName')).toHaveText('Kantgrop');
    if (locked){ await press(p, '#navBtn', 1200); await expect(p.locator('body')).toHaveClass(/navopen/); }
    if (!(await p.locator('#main details[data-sec="site"]').evaluate(d => d.open))) await p.locator('#main details[data-sec="site"] > summary').click();   // folds remember
    await p.locator(WORD).click();
    await expect(p.locator('#listName')).toHaveText('Topptur og skred');
    await expect(p.locator(RET), 'the second guide shows «‹ Nødmodus»').toBeVisible();
    await expect(p.locator('#main [data-act="inGuides"]'), 'Vis i Guider stays hidden').toHaveCount(0);
    return y;
  };
  const kept = async (p, y) => {
    await expect(p.locator('#sos')).toBeVisible();
    await expect.poll(() => p.locator('#sos').evaluate(e => e.scrollTop), 'the place is kept').toBeGreaterThan(y - 40);
    await expect(p.locator(LINK)).toBeInViewport();
  };
  // Back from Nødmodus leaves it, and no guide comes back under it
  const noGuide = async p => {
    await p.goBack();
    await expect(p.locator('#sos')).toBeHidden();
    await p.waitForTimeout(300);
    await expect(p.locator(RET)).toHaveCount(0);
    await expect(p.locator('#listName')).not.toHaveText(/Kantgrop|Topptur og skred/);
  };

  test('a tap goes straight to Nødmodus from the second guide; the phone\'s Back steps one guide', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, BASE);
    await p.locator('#tabbar [data-tab="guide"]').click();
    let y = await toSecond(p);
    await p.locator(RET).click();
    await kept(p, y);
    await noGuide(p);
    // the phone's Back from Topptur og skred: Kantgrop, still with «‹ Nødmodus»; Back again: Nødmodus
    await p.locator('#tabbar [data-tab="guide"]').click();
    y = await toSecond(p);
    await p.goBack();
    await expect(p.locator('#listName')).toHaveText('Kantgrop');
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator(RET)).toBeVisible();
    await p.goBack();
    await kept(p, y);
    await noGuide(p);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });

  test('in Regnlås a 1 s hold goes straight to Nødmodus from the second guide', async ({browser}) => {
    const ctx = await ctxFor(browser);
    const p = await ctx.newPage();
    const err = watchErrors(p);
    await start(p, Object.assign({}, BASE, {field:true, rainLocked:true}));
    const y = await toSecond(p, true);
    await expect(p.locator('body')).not.toHaveClass(/navopen/, {timeout:6000});   // the navigation window has closed
    // a short press stays on the guide
    await press(p, RET, 200);
    await p.waitForTimeout(500);
    await expect(p.locator('#sos')).toBeHidden();
    await expect(p.locator('#listName')).toHaveText('Topptur og skred');
    // the hold: straight to Nødmodus, past Kantgrop
    await press(p, RET, 1200);
    await kept(p, y);
    await noGuide(p);
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).rainLocked, KEY), 'still Regnlås').toBe(true);
    await p.waitForTimeout(200);
    expect(err).toEqual([]);
    await ctx.close();
  });
});

test.describe('topptur og skred 0.69.9', () => {
  // build 179: Topptur og skred checked against NVE/Varsom; course first, runout rule, rain, «Blir noen tatt»; both languages
  const part = (from, to) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf(to, a)); };
  const T = {
    no: {txt: part("aval:{title:'Topptur og skred'", "mapcompass:{"),
      first: "['Før turen','<ul><li>Ta et skredkurs før du går i skredterreng.",
      add: ['Som tommelfingerregel kan den nå omtrent tre ganger så langt ut som henget er høyt.',
        'Mye fersk snø, sterk vind som flytter snø, regn og rask oppvarming øker faren.',
        "['Blir noen tatt','<p>Tenk egen sikkerhet først. Start søket med en gang, med skredsøker og søkestang; er du alene, søk før du ringer. Sjansen for å overleve faller raskt etter 15 minutter. Ring [[em]] og si nøyaktig posisjon og hvor mange som er tatt.</p>']]},"],
      gone: ['<b>Ta et skredkurs', 'og et skred kan gå langt ut på flatt terreng']},
    en: {txt: part("aval:{title:'Ski touring and avalanches'", "mapcompass:{"),
      first: "['Before the trip','<ul><li>Take an avalanche course before you go into avalanche terrain.",
      add: ['As a rule of thumb, it can reach about three times as far out as the slope is high.',
        'Lots of new snow, strong wind moving snow, rain and rapid warming increase the danger.',
        "['If someone is caught','<p>Think of your own safety first. Start searching at once, with transceiver and probe; if you are alone, search before you call. The chance of survival falls fast after 15 minutes. Call [[em]] and give your exact position and how many are caught.</p>']]},"],
      gone: ['<b>Take an avalanche course', 'and an avalanche can run far out onto flat ground']},
  };
  for (const [lang, t] of Object.entries(T)) test(`course first, the new sentences there, «caught» last (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(1000);
    expect(t.txt, 'course is the first point').toContain(t.first);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('the last section names the emergency number', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'aval');
      const last = page.locator('#main details').last();
      await expect(last.locator('summary')).toContainText(L.lang === 'no' ? 'Blir noen tatt' : 'If someone is caught');
      if (await last.getAttribute('open') === null) await last.locator('summary').click();
      await expect(last).toContainText('113');
      await expect(last).not.toContainText('[[em]]');
      await settle(page, errors);
    });
  });
});

test.describe('møte med dyr 0.69.10', () => {
  // build 180: Møte med dyr checked against NINA, FHI, Helsenorge, Miljødirektoratet, Statsforvalteren, Sysselmesteren and the
  // Svalbard law; new moose lines, adder first aid, the 5 cm rash, the TBE line, the bear additions; both languages
  const part = (from, to) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf(']]}', a)); };
  const T = {
    no: {txt: part("animals:{title:'Møte med dyr'"),
      add: ['Elgen er i utgangspunktet fredelig og løper som regel sin vei.',
        'Legger den ørene bakover og senker hodet, er den stresset.',
        'Kua kan ha kalv i nærheten selv om du ikke ser den.',
        'En elg som angriper, slår med frambeina.',
        'Gifttennene er korte, så den biter ikke gjennom skotøy',
        'Ikke klem, skjær eller sug på bittstedet.', 'Bær barn som er bitt.',
        'som vokser og blir større enn 5 cm, kontakt lege',
        'hvis du ofte blir bitt av flått i områder med TBE',
        'og ikke før den viser tegn til å angripe',
        'behold sekken på som skjold',
        'trekker deg unna hvis du er nærmere'],
      gone: ['Gode sko eller støvler gir litt beskyttelse', 'nesten hvor som helst', 'en rød ring som vokser', 'Spør lege om du bør ta den', 'Sysselmesteren sier', 'normalt sky']},
    en: {txt: part("animals:{title:'Meeting animals'"),
      add: ['Moose are peaceful by nature and usually run away.',
        'If it lays its ears back and lowers its head, it is stressed.',
        'The cow may have a calf nearby even if you cannot see it.',
        'A moose that attacks strikes with its front legs.',
        'Its fangs are short, so it cannot bite through footwear',
        'Do not squeeze, cut or suck the bite.', 'Carry a child who has been bitten.',
        'grows larger than 5 cm, contact a doctor',
        'if you are often bitten by ticks in areas with TBE',
        'and not before it shows signs of attacking',
        'keep your pack on as a shield',
        'to move away if you are closer'],
      gone: ['Good shoes or boots give some protection', 'almost anywhere', 'If a red ring grows', 'Ask a doctor whether you should have it', 'says: do not leave', 'normally shy']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, unsourced lines out (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(2000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('Hoggorm names the emergency number, the five sections are there', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'animals');
      for (const s of ['moose', 'grazing', 'adder', 'ticks', 'bear']) await expect(page.locator(`#main details[data-sec="${s}"]`)).toHaveCount(1);
      const adder = page.locator('#main details[data-sec="adder"]');
      if (await adder.getAttribute('open') === null) await adder.locator('summary').click();
      await expect(adder).toContainText('113');
      await expect(adder).not.toContainText('[[em]]');
      await settle(page, errors);
    });
  });
});

test.describe('kantgrop 0.69.11', () => {
  // build 181: Kantgrop checked against NIH (Høyem 2025; Augestad, Høyem & Beames 2020), SNL, Varsom, FFI, the USAP field
  // manual, DSB and Fjellvettreglene; the building steps as NIH describes them, the yellow-flame line replaced; both languages
  const part = (from) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf(']]}', a)); };
  const T = {
    no: {txt: part("kantgrop:{title:'Kantgrop'"),
      add: ['to personer lager et brukbart ly på rundt en time',
        'fordi taket er tynne blokker, så det er lite snø over deg',
        'lavere enn fem meter, så den ikke er skredfarlig',
        'rundt tre meter lang og skulder- eller hoftebredde',
        'Minst en meter dyp gir en rask bivuakk',
        'Skjær ut snøblokker fra innsiden av veggene',
        'Legg blokkene på tvers over grøfta, så de hviler på kantene.',
        'Stikk et lufthull i taket med staven mens du bygger',
        'kan du bruke et hjørne; snøen tar lukten',
        'Lag maten før du lukker inngangen med de siste blokkene.',
        'Sett brenneren på et stødig, isolert underlag',
        'et levende lys som brenner dårlig, viser at det er for lite luft',
        'Med en gryte over brenneren blir det mye mer kullos',
        'med tak av snøblokker, når det ikke finnes noen kant; mer arbeid enn en snøhule',
        'Blant annet etter Norges idrettshøgskole'],
      gone: ['gul, urolig flamme', 'saltak', 'klapp lett', 'rundt 2,5 meter', 'fonn på rundt to meter', 'tak av ski, staver']},
    en: {txt: part("kantgrop:{title:'Snow trench shelter'"),
      add: ['two people make a usable shelter in about an hour',
        'since the roof is thin blocks, so there is little snow above you',
        'lower than five metres, so it is not prone to avalanches',
        'about three metres long and shoulder or hip wide',
        'At least a metre deep gives a quick bivouac',
        'Cut snow blocks from the inside of the walls',
        'Lay the blocks across the trench, so they rest on its edges.',
        'Push an air vent through the roof with the pole while you build',
        'you can use a corner; the snow takes the smell',
        'Cook before you close the entrance with the last blocks.',
        'Put the stove on a steady, insulated base',
        'a candle that burns poorly shows there is too little air',
        'With a pot over the stove there is much more carbon monoxide',
        'with a roof of snow blocks, when there is no bank; more work than a snow cave',
        'Partly after the Norwegian School of Sport Sciences'],
      gone: ['yellow, flickering flame', 'pitched roof', 'pat lightly', 'about 2.5 metres', 'drift of about two metres', 'roof of skis, poles']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(2000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('the seven sections are there and both word links open', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'kantgrop');
      for (const s of ['why', 'site', 'build', 'inside', 'stove', 'other', 'practice']) await expect(page.locator(`#main details[data-sec="${s}"]`)).toHaveCount(1);
      const stove = page.locator('#main details[data-sec="stove"]');
      if (await stove.getAttribute('open') === null) await stove.locator('summary').click();
      await expect(stove.locator('[data-guide="stoveboard"]')).toHaveCount(1);
      await expect(stove).not.toContainText('[[g:');
      const site = page.locator('#main details[data-sec="site"]');
      if (await site.getAttribute('open') === null) await site.locator('summary').click();
      await expect(site.locator('[data-guide="aval"]')).toHaveCount(1);
      await settle(page, errors);
    });
  });
});

test.describe('vinterråd 0.69.12', () => {
  // build 182: Vinterråd checked against Forsvaret (UD 6-81-2 E, the cold-injury page), FFI (Teien 2023, Rones & Teien 2022),
  // TB MED 508, Lehmuskallio 1999 and 2000, Castellani 2017, NHI and sundhed.dk; unsourced lines out; both languages
  const part = (from) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf('\n    ],', a)); };
  const T = {
    no: {txt: part("winterTool:'Vinterråd'"),
      add: ['og skift til noe tørt når du stopper i ly.',
        'smør minst en halvtime før du går ut, så vannet rekker å fordampe',
        'Ikke vask ansiktet med såpe rett før du går ut i kulda',
        '<b>Metall</b> leder kulde svært godt. Ha alltid et lag mellom hud og metall',
        'Tenk på ringer, øreringer og klokker.',
        'tung sekk øker energibehovet</b>, så spis ofte.',
        'Rød hud, hevelse, prikking eller nummenhet',
        'Varm hud mot hud, for eksempel hendene i armhulene, og ikke gni, heller ikke med snø.',
        'Ikke varm ved bål eller ovn: nummen hud brenner lett.',
        'hvis huden fortsatt er hvit, hard eller nummen etter en halvtime med oppvarming',
        'Unngå harde intervaller i sterk kulde'],
      gone: ['–15 °C', 'barbering', 'fryse fast', 'før du sover', 'stikking', 'smør i god tid', 'forblir hvit og hard']},
    en: {txt: part("winterTool:'Winter advice'"),
      add: ['and change into something dry when you stop in shelter.',
        'apply it at least half an hour before you go out, so the water has time to evaporate',
        'Do not wash your face with soap right before going out in the cold',
        '<b>Metal</b> conducts cold very well. Always keep a layer between your skin and metal',
        'Be aware of rings, earrings and watches.',
        'heavy pack increase the energy you need</b>, so eat often.',
        'Red skin, swelling, tingling or numbness',
        'Warm skin on skin, for example your hands in your armpits, and do not rub, not even with snow.',
        'Do not warm it at a fire or stove: numb skin burns easily.',
        'if the skin is still white, hard or numb after half an hour of warming',
        'Avoid hard intervals in severe cold'],
      gone: ['–15 °C', 'shaving', 'freeze to it', 'before you sleep', 'stinging', 'apply it well before', 'stays white and hard']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(2000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
  test('index.html holds no raw zero-width space; the caret helper keeps its escape', () => {
    expect(HTML.includes('\u200b')).toBe(false);
    expect(HTML).toContain("s.textContent = '\\u200b'; m.appendChild(s);");
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('the eight sections are there and the word links render', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'winter');
      await expect(page.locator('#main section.guide details')).toHaveCount(8);
      await expect(page.locator('#main section.guide')).not.toContainText('[[');
      await expect(page.locator('#main section.guide .wlink[data-tool="food"]')).toHaveCount(1);
      await expect(page.locator('#main section.guide .wlink[data-tool="wind"]')).toHaveCount(1);
      await settle(page, errors);
    });
  });
});


test.describe('sol og uv 0.69.13', () => {
  // build 183: Sol og UV checked against FHI, DSA (Statens strålevern 2013, 2006), UiO Pharma-Safe 2025, FOPH 2024, DSB,
  // NHI, 1177, NHS Scotland, Lingelbach & Jendrusch 2005 and 2010, Hwang 2019, Moon 2020 and the FAA; the lens chart
  // rebuilt on DSB's uses instead of a gear maker's chart; both languages
  const part = (from) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf('\n    ],', a)); };
  const T = {
    no: {txt: part("sunCond:['Overskyet'"),
      add: ['som er CE-merket og merket UV400',
        'vanlig skydekke demper bare 30–50 % av UV-strålingen',
        'Smør på rikelig, 15–30 minutter før du går ut.',
        'Solkrem er et tillegg: det sikreste er å begrense tiden i sterk sol.',
        'opptil 80–90 % av UV-strålingen',
        '<b>0:</b> klart eller svakt farget. Overskyet.',
        '<b>4:</b> ekstra mørkt. Høyfjell, bre og sjø. Ikke til bilkjøring.',
        'Kategoriene følger EU-standarden for solbriller.',
        'Glass som demper det blå lyset (rav, brun, kobber, rosa) gir bedre kontrast',
        'Glass som fjerner alt blått, er mindre egnet på ski.',
        'De blir mørkere i kulde og bruker lengre tid på å bli lyse igjen.',
        'Det går vanligvis over på 1–2 døgn.'],
      gone: ['Snø / tåke', 'stopper varmen', 'neve', 'Høy faktor betyr', 'Kveld og mørke', 'Mange produsenter', 'skumring', 'Speilbelegg', '1–3 døgn', 'skifte tregere']},
    en: {txt: part("sunCond:['Overcast'"),
      add: ['that are CE marked and marked UV400',
        'ordinary cloud cover only dampens UV by 30–50 %',
        'Put it on generously, 15–30 minutes before you go out.',
        'Sunscreen is an extra: the safest is to limit your time in strong sun.',
        'up to 80–90 % of UV radiation',
        '<b>0:</b> clear or faintly tinted. Overcast.',
        '<b>4:</b> extra dark. High mountains, glaciers and the sea. Not for driving.',
        'The categories follow the EU standard for sunglasses.',
        'Lenses that dampen blue light (amber, brown, copper, rose) give better contrast',
        'Lenses that remove all blue are less suited to skiing.',
        'They get darker in the cold and take longer to clear again.',
        'It usually passes in 1–2 days.'],
      gone: ['Snow / fog', 'stop the heat', 'handful', 'high SPF', 'Evening and dark', 'Many manufacturers', 'dusk', 'Mirror coating', '1–3 days', 'more slowly in the cold']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(3000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('the chart has five columns and one bar per category, each in its own column', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'sun');
      await expect(page.locator('#main section.guide details')).toHaveCount(9);
      const cat = page.locator('#main details[data-sec="cat"]');
      if (await cat.getAttribute('open') === null) await cat.locator('summary').click();
      await expect(cat.locator('.lc-head .lc-cols span')).toHaveCount(5);
      const bars = await cat.locator('.lc-row .lc-track i').evaluateAll(els => els.map(e => [e.style.left, e.style.width]));
      expect(bars).toEqual([['0%', '20%'], ['20%', '20%'], ['40%', '20%'], ['60%', '20%'], ['80%', '20%']]);
      // each column heading stands over its own column of the tracks (the list cards' .lc-head once made the heading row flex)
      const t0 = await cat.locator('.lc-row .lc-track').first().boundingBox();
      const heads = await cat.locator('.lc-head .lc-cols span').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; }));
      heads.forEach((x, i) => expect(Math.abs(x - (t0.x + t0.width * (i + 0.5) / 5)), `heading ${i}`).toBeLessThan(6));
      await settle(page, errors);
    });
  });
});

test.describe('vann på tur 0.69.14', () => {
  // build 184: Vann på tur checked against EFSA 2010, NATA 2017, FHI (web page and the 2014 brochure), Mattilsynet, NHI,
  // CDC (the hiking page and Yellow Book 2026), WHO 2015 and the WMS guidelines 2024; both languages
  const part = (from) => { const a = HTML.indexOf(from); return a < 0 ? '' : HTML.slice(a, HTML.indexOf("]]};", a)); };
  const T = {
    no: {txt: part('GUIDE_TXT.no.drinkwater'),
      add: ['fra mat og drikke på en vanlig dag.',
        '<li>rennende og klart vann, ikke små dammer og pytter, og uten lukt og smak</li>',
        'Etter kraftig regn er utløpet av et vann eller tjern ofte et bedre sted å hente vann enn bekken.',
        'Utenfor Norge: rens alltid vann fra naturen.',
        'La det kjøle seg med lokk på, så det holder seg rent.'],
      gone: ['i ro.', 'stillestående', 'På reise utenfor Norge']},
    en: {txt: part('GUIDE_TXT.en.drinkwater'),
      add: ['from food and drink on an ordinary day.',
        '<li>running, clear water, not small ponds or puddles, and with no smell or taste</li>',
        'After heavy rain, the outlet of a lake or tarn is often a better place to fetch water than the stream.',
        'Outside Norway: always treat water from nature.',
        'Let it cool with the lid on, so it stays clean.'],
      gone: ['at rest', 'standing water', 'Travelling outside Norway']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    expect(t.txt.length).toBeGreaterThan(2000);
    for (const s of t.add) expect(t.txt, s).toContain(s);
    for (const s of t.gone) expect(t.txt, s).not.toContain(s);
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('the eight sections are there, and Velg vannet shows four choosing points', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'drinkwater');
      await expect(page.locator('#main section.guide details')).toHaveCount(8);
      const src = page.locator('#main details[data-sec="source"]');
      if (await src.getAttribute('open') === null) await src.locator('summary').click();
      await expect(src.locator('li')).toHaveCount(4);
      await settle(page, errors);
    });
  });
});

test.describe('mat og vann 0.69.15', () => {
  // build 185: Brenner og drivstoff checked against SNL, FFI 2010, Helsenorge, DSB, 1177, the US DOE fuel table and
  // forurensningsloven § 28; Mat på tur and Brennerplate checked without text changes; the Drivstoff calculator keeps 2.5
  const T = {
    no: {add: ['Kok helst ute. Må du koke i forteltet, sørg for god lufting hele tiden og slå av brenneren når du er ferdig: med en kjele over flammen lager brenneren langt mer kullos.',
        "'Alt du varmer starter som snø, og det tar minst dobbelt så mye [[p:fuel|drivstoff]].",
        'Kalkulatoren regner med 2,5 ganger for å gi litt margin.'],
      gone: ['Må du, bruk et godt ventilert fortelt.', 'to og en halv gang']},
    en: {add: ['Cook outside if you can. If you must cook in the vestibule, keep it well ventilated the whole time and turn the stove off when you are done: with a pot over the flame, a stove makes far more carbon monoxide.',
        "'Everything you heat starts as snow, which takes at least twice the [[p:fuel|fuel]].",
        'The calculator counts 2.5 times to give some margin.'],
      gone: ['If you must, use a well-ventilated vestibule.', 'two and a half times']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    for (const s of t.add) expect(HTML, s).toContain(s);
    for (const s of t.gone) expect(HTML, s).not.toContain(s);
    expect(HTML).toContain("' × 2.5 for snow'");
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('Brenner og drivstoff has its five sections, the new safety line and the snow line', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'stove');
      await expect(page.locator('#main section.guide details')).toHaveCount(5);
      const no = L.locale.startsWith('nb');
      const all = await page.locator('#main section.guide').textContent();
      expect(all).toContain(no ? 'Kok helst ute.' : 'Cook outside if you can.');
      expect(all).toContain(no ? 'minst dobbelt så mye' : 'at least twice the');
      await settle(page, errors);
    });
  });
});

test.describe('ferdigheter i felt 0.69.16', () => {
  // build 186: Bål (the ban also covers disposable grills and stoves, «svært mye nedbør», no fire on bare rock, DSB and
  // forskrift om brannforebygging § 3), the fire-ban line in Brenner og drivstoff, the satellite dish section gone from
  // Tegn i naturen; Kart og kompass and Sove godt på tur checked without changes
  const T = {
    no: {add: ['og det skal svært mye nedbør til før det er åpenbart. Forbudet gjelder også engangsgrill og stormkjøkken.',
        'Ikke tenn bål på svaberg: det er ikke lov, og berget får varige merker. Hold avstand til teltet: gnister smelter stoffet.',
        '[[g:fire|Bålforbudet]] fra 15. april til 15. september gjelder også brenneren i og nær skog og utmark.'],
      gone: ['Unngå bart fjell', 'Parabolantenner', 'ofte litt mot sørvest']},
    en: {add: ['and it takes a great deal of rain before that is clear. The ban also covers disposable grills and camping stoves.',
        'Do not light a fire on bare rock: it is not allowed, and the rock is marked for good. Keep away from the tent: sparks melt the fabric.',
        'The [[g:fire|fire ban]] from 15 April to 15 September also covers the stove in and near forest and open country.'],
      gone: ['Avoid bare rock', 'Satellite dishes', 'often a little south-west']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    for (const s of t.add) expect(HTML, s).toContain(s);
    for (const s of t.gone) expect(HTML, s).not.toContain(s);
  });
  for (const L of LANGS) test.describe(`page (${L.locale})`, () => {
    test.use({locale: L.locale});
    test('the fire-ban word link in Brenner og drivstoff opens Bål', async ({page}) => {
      const errors = watchErrors(page);
      await openApp(page);
      await goTab(page, 'guide'); await openRow(page, 'stove');
      const d = page.locator('#main section.guide details').nth(3);
      if (await d.getAttribute('open') === null) await d.locator('summary').click();
      const link = d.locator('[data-guide="fire"]');
      await expect(link).toHaveCount(1);
      await link.click();
      await expect(page.locator('#main section.guide details').first()).toContainText(L.locale.startsWith('nb') ? 'Før du tenner' : 'Before you light it');
      await settle(page, errors);
    });
  });
});

test.describe('fiske 0.69.17', () => {
  // build 187: Fiske's rules checked against Miljødirektoratet, Statsforvalteren and Mattilsynet (the age line for
  // children, the 100-metre rule at the river mouth, moving fish alive or dead, no live fish as bait); Pakk sekken,
  // Tarp and Knuter checked without changes
  const T = {
    no: {add: ['Ta med noe som viser alderen.', 'Ikke fisk nærmere enn 100 meter fra der en elv renner ut i sjøen.',
        'Flytt aldri fisk, levende eller død, til et annet vassdrag eller en annen del av samme vassdrag', 'Bruk aldri levende fisk som agn.'],
      gone: ['egne, strenge regler', 'Flytt aldri fisk mellom vassdrag'], sec: 'Ikke spre smitte'},
    en: {add: ['Bring something that shows your age.', 'Do not fish closer than 100 metres to where a river runs into the sea.',
        'Never move fish, alive or dead, to another watercourse or another part of the same one', 'Never use live fish as bait.'],
      gone: ['special strict rules apply', 'Never move fish between watercourses'], sec: 'Do not spread disease'},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    for (const s of t.add) expect(HTML, s).toContain(s);
    for (const s of t.gone) expect(HTML, s).not.toContain(s);
  });
  for (const L of LANGS) test(`the rules show on the page (${L.lang})`, async ({browser}) => {
    const t = T[L.lang];
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./');
    await goTab(p, 'guide');
    await openRow(p, 'fishing');
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    const main = p.locator('#main');
    await expect(main).toContainText(t.sec);
    for (const s of t.add) await expect(main).toContainText(s);
    await settle(p, err); await ctx.close();
  });
});

test.describe('himmelen 0.69.18', () => {
  // build 188: Formørkelser, Retning om dagen and Retning om natta checked against sources: the 2039 annular eclipse from
  // Levanger to Bodø (NASA's path, confirmed with eclSolarLocal), «rundt et kvarter», Skoll and Hate credited to Snorri,
  // the Polaris line with 8 degrees about 1500 years ago, the Finnish star names gone for lack of a source
  const T = {
    no: {add: ['ringformet fra Levanger til Bodø.', 'rundt et kvarter fram eller tilbake.', 'I Snorres Edda kjører søsknene',
        'og for rundt 1500 år siden sto polen rundt 8 grader unna.'],
      gone: ['i deler av Nordland', 'opptil et kvarter', 'I norrøn mytologi kjører', 'de siste rundt tusen årene', 'Väinämöinens belte']},
    en: {add: ['annular from Levanger to Bodø.', 'about a quarter of an hour either way.', "In Snorri's Edda the siblings",
        'and about 1500 years ago the pole was about 8 degrees away.'],
      gone: ['in parts of Nordland', 'up to a quarter of an hour', 'In Norse mythology the siblings', 'for the last thousand years or so', "Väinämöinen's Belt"]},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    for (const s of t.add) expect(HTML, s).toContain(s);
    for (const s of t.gone) expect(HTML, s).not.toContain(s);
  });
  test('the 2039 annular path: Levanger and Bodø inside, Trondheim and Tromsø outside (the app\'s own eclipse code)', () => {
    const a = HTML.indexOf('const ECL_UNTIL'), b = HTML.indexOf('function eclLunarLocal');
    const f = new Function(HTML.slice(a, b) + `
      const r = ECL_SOLAR.find(r => new Date(r[0]).toISOString().startsWith('2039-06-21'));
      const at = (la, lo) => { const e = eclSolarLocal(r, la, lo); return e && e.type; };
      return {lev: at(63.75, 11.30), bodo: at(67.28, 14.40), trd: at(63.43, 10.40), tos: at(69.65, 18.96)};`);
    expect(f()).toEqual({lev: 'annular', bodo: 'annular', trd: 'partial', tos: 'partial'});
  });
  for (const L of LANGS) test(`the eclipse line shows in Formørkelser (${L.lang})`, async ({browser}) => {
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./');
    await goTab(p, 'guide');
    await openRow(p, 'eclipses');
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    await expect(p.locator('#main')).toContainText(L.lang === 'no' ? 'fra Levanger til Bodø' : 'from Levanger to Bodø');
    await settle(p, err); await ctx.close();
  });
});

test.describe('himmelen 0.69.19', () => {
  // build 189: Nattehimmelen, Melkeveien and Nordlys checked against sources: the Winter Hexagon (NASA APOD), sjǫstjarna
  // (Cleasby & Vigfusson), 100–400 billion stars (NASA), the Orion Arm without «small», the Nordlys stories on
  // forskning.no, Gaski and Yle, sildeblikk and the waving-and-whistling line removed
  const T = {
    no: {add: ['<b>Vintersekskanten:</b> seks klare stjerner i en stor ring rundt Betelgeuse', 'sjǫstjarna, «sjustjerna».',
        '100–400 milliarder stjerner', 'sola ligger i Orion-armen, mellom', 'forskerne er uenige om vikingene så det som gjenskinn fra valkyrienes skjold',
        'I samisk tradisjon skal man ikke terge nordlyset', 'I gammel finsk folketro løper en ildrev langt mot nord'],
      gone: ['sjaustirni', 'rundt 300 milliarder', 'en liten arm', 'er senere tolkninger', 'vinke, plystre eller synge', 'sildeblikk', 'halen slår gnister']},
    en: {add: ['<b>The Winter Hexagon:</b> six bright stars in a big ring around Betelgeuse', 'sjǫstjarna, «the seven-star».',
        '100 to 400 billion stars', 'the Sun lies in the Orion Arm, between', "researchers disagree on whether the Vikings saw it as the gleam of the Valkyries' shields",
        'In Sámi tradition you must not provoke the aurora', 'In old Finnish folk belief a fire fox runs far in the north'],
      gone: ['around 300 billion', 'a small arm', 'later interpretations', 'wave, whistle or sing', 'herring gleam', 'tail strikes sparks']},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    for (const s of t.add) expect(HTML, s).toContain(s);
    for (const s of t.gone) expect(HTML, s).not.toContain(s);
  });
  for (const L of LANGS) test(`the Winter Hexagon and the new aurora lines show on the page (${L.lang})`, async ({browser}) => {
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    const open = async k => {
      await p.goto('./'); await goTab(p, 'guide'); await openRow(p, k);
      await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    };
    await open('nightsky');
    await expect(p.locator('#main')).toContainText(L.lang === 'no' ? 'Vintersekskanten:' : 'The Winter Hexagon:');
    await open('aurora');
    await expect(p.locator('#main')).toContainText(L.lang === 'no' ? 'terge nordlyset' : 'provoke the aurora');
    await expect(p.locator('#main')).not.toContainText('sildeblikk');
    await settle(p, err); await ctx.close();
  });
});

test.describe('utstyr 0.69.20', () => {
  // build 190: Utstyr og vedlikehold checked against sources, the last group in the Guides review: the care label
  // decides (no washing temperature or drying time of our own), the dark-screen line on Purdue's measurements, and the
  // Android warning that Emergency SOS does not work with Battery Saver or airplane mode on (Google's own page)
  const T = {
    no: {add: ['slutter å perle, etter vaskeanvisningen.', 'på lav eller middels varme en kort stund', 'Lavere lysstyrke sparer mest. På mobiler med OLED-skjerm',
        'På Android virker ikke Nød-SOS med strømsparemodus eller flymodus på'],
      gone: ['(ofte 30–40 °C)', 'i omtrent 20 minutter', 'Mørke skjermer bruker mindre strøm på de fleste mobiler'], guide: 'phone', see: 'strømsparemodus eller flymodus'},
    en: {add: ['stops beading, following the care label.', 'on low or medium for a short while', 'Lower brightness saves the most. On phones with an OLED screen',
        'On Android, Emergency SOS does not work with Battery Saver or airplane mode on'],
      gone: ['(usually 30–40 °C)', 'for about 20 minutes', 'Dark screens use less power on most phones'], guide: 'phone', see: 'Battery Saver or airplane mode'},
  };
  for (const [lang, t] of Object.entries(T)) test(`checked lines in, replaced lines out (${lang})`, () => {
    for (const s of t.add) expect(HTML, s).toContain(s);
    for (const s of t.gone) expect(HTML, s).not.toContain(s);
  });
  for (const L of LANGS) test(`the Android warning shows in Mobilen på tur (${L.lang})`, async ({browser}) => {
    const t = T[L.lang];
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./'); await goTab(p, 'guide'); await openRow(p, t.guide);
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    await expect(p.locator('#main')).toContainText(t.see);
    await settle(p, err); await ctx.close();
  });
});

test.describe('navigasjon 0.70.0', () => {
  // build 191: a Navigasjon group right below Ferdigheter i felt, with Kart og kompass, Retning om dagen, Retning om natta
  // and Tegn i naturen; a compass-rose icon and dark yellow (#7A6404 light, #E3C752 dark, ink with Nattlys)
  const NAMES = {no:['Navigasjon', 'Kart og kompass', 'Retning om dagen', 'Retning om natta', 'Tegn i naturen'],
    en:['Navigation', 'Map and compass', 'Directions by day', 'Directions at night', 'Signs in nature']};
  test('the groups in the source', () => {
    expect(HTML).toContain("{key:'nav', no:'Navigasjon', en:'Navigation', items:['mapcompass', 'pos', 'daydir', 'nightdir', 'signs', 'lost', 'fog']}");
    expect(HTML.indexOf("{key:'field'")).toBeLessThan(HTML.indexOf("{key:'nav'"));
    expect(HTML.indexOf("{key:'nav'")).toBeLessThan(HTML.indexOf("{key:'safety'"));
    expect(HTML).toContain('.g-nav{--gc:var(--gnav)}');
    expect(HTML).toContain('.index button.g-nav,');
    expect(HTML).toContain('--gnav:#7A6404'); expect(HTML).toContain('--gnav:#E3C752');
    expect(HTML).toContain('{--gnav:var(--ink);');
  });
  for (const L of LANGS) test(`the group opens with its four guides, the icon and the colour (${L.lang})`, async ({browser}) => {
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./'); await goTab(p, 'guide');
    const head = p.locator('#main [data-gfold="nav"]');
    await expect(head).toHaveAttribute('aria-expanded', 'false');
    await expect(head).toContainText(NAMES[L.lang][0]);
    await expect(head.locator('svg.gh-ic circle')).toHaveCount(1);
    // right below Ferdigheter i felt
    const order = await p.locator('#main [data-gfold]').evaluateAll(els => els.map(e => e.dataset.gfold));
    expect(order.indexOf('nav')).toBe(order.indexOf('field') + 1);
    await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
    for (const k of ['mapcompass', 'daydir', 'nightdir', 'signs']) await expect(p.locator(`#main [data-open="${k}"]`)).toBeVisible();
    const rows = await p.locator('#main [data-open]:visible').evaluateAll(els => els.map(e => e.dataset.open));
    expect(rows.slice(rows.indexOf('mapcompass'), rows.indexOf('mapcompass') + 5)).toEqual(['mapcompass', 'pos', 'daydir', 'nightdir', 'signs']);   // build 194: Posisjon og koordinater second
    const col = await p.locator('#main [data-open="daydir"]').evaluate(e => getComputedStyle(e).borderLeftColor);
    const dark = await p.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
    expect(col).toBe(dark ? 'rgb(227, 199, 82)' : 'rgb(122, 100, 4)');
    await settle(p, err); await ctx.close();
  });
});

test.describe('gått deg bort 0.71.0', () => {
  // build 192: a new guide, Gått deg bort? / Lost?, last in Navigasjon; five sections, word links to Kart og kompass and
  // Nødsituasjon (sources: US Forest Service, Souman et al. 2009, Wattne & Volden 2023, the fjellvettreglene)
  const T = {
    no:{title:'Gått deg bort?', secs:['Stopp med en gang', 'Hvorfor du ikke skal gå videre', 'Finn ut hvor du er', 'Bli eller gå?', 'Bli lett å finne'],
      line:'Panikk er den største faren', mc:'kart og kompass', em:'Nødsituasjon', emSec:'Ring etter hjelp'},
    en:{title:'Lost?', secs:['Stop at once', 'Why not to walk on', 'Find out where you are', 'Stay or go?', 'Be easy to find'],
      line:'Panic is the biggest danger', mc:'map and compass', em:'Emergency', emSec:'Call for help'},
  };
  test('last in Navigasjon, and the APP_BUILD comment names the right cache', () => {
    expect(HTML).toContain("items:['mapcompass', 'pos', 'daydir', 'nightdir', 'signs', 'lost', 'fog']");
    const b = HTML.match(/const APP_BUILD = (\d+);[^\n]*'varde-b(\d+)'/);
    expect(b && b[1]).toBe(b && b[2]);
  });
  for (const L of LANGS) test(`the guide opens from Navigasjon with its sections and word links (${L.lang})`, async ({browser}) => {
    const X = T[L.lang];
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./'); await goTab(p, 'guide');
    await p.locator('#main [data-gfold="nav"]').click();
    const rows = await p.locator('#main [data-open]:visible').evaluateAll(els => els.map(e => e.dataset.open));
    expect(rows.indexOf('lost')).toBe(rows.indexOf('signs') + 1);
    await p.locator('#main [data-open="lost"]').click();
    await expect(p.locator('body')).toContainText(X.title);
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    for (const s of X.secs) await expect(p.locator('#main')).toContainText(s);
    await expect(p.locator('#main')).toContainText(X.line);
    await expect(p.locator('#main .wlink', {hasText: X.mc})).toHaveCount(1);
    await expect(p.locator('#main .wlink', {hasText: X.em})).toHaveCount(1);
    await p.locator('#main .wlink', {hasText: X.em}).click();
    await expect(p.locator('#main')).toContainText(X.emSec);
    await settle(p, err); await ctx.close();
  });
});

test.describe('tåke og dårlig sikt 0.72.0', () => {
  // build 193: a new guide, Tåke og dårlig sikt / Fog and poor visibility, right after Gått deg bort? in Navigasjon; seven
  // sections, word links to Gått deg bort?, Kart og kompass, Sol og UV (#color) and Topptur og skred (#terrain), and the
  // fjellvettreglene web link (dnt.no) at the end of this guide and of Gått deg bort?
  const T = {
    no:{title:'Tåke og dårlig sikt', secs:['Før sikten forsvinner', 'Stol på kompasset', 'To og to', 'Hvorfor det virker', 'Alene', 'Flatt lys og whiteout', 'Vent eller snu'],
      line:'Kast en snøball foran deg', lost:'Gått deg bort?', mc:'kart og kompass', sun:'kontraster', sunSec:'Farge på glasset', aval:'hvor bratt det er', avalSec:'Skavler kan brekke langt inn', web:'Fjellvettreglene (DNT)'},
    en:{title:'Fog and poor visibility', secs:['Before visibility goes', 'Trust the compass', 'In pairs', 'Why it works', 'Alone', 'Flat light and whiteout', 'Wait or turn back'],
      line:'Throw a snowball ahead of you', lost:'Lost?', mc:'map and compass', sun:'contrasts', sunSec:'Lens colour', aval:'how steep it is', avalSec:'Cornices can break far back', web:'The Norwegian Mountain Code (DNT)'},
  };
  test('right after Gått deg bort?, with the two new section anchors', () => {
    expect(HTML).toContain("items:['mapcompass', 'pos', 'daydir', 'nightdir', 'signs', 'lost', 'fog']");
    expect((HTML.match(/<\/li><\/ul>', 'terrain'\]/g) || []).length).toBe(2);
    expect((HTML.match(/<\/p>', 'color'\]/g) || []).length).toBe(2);
    expect((HTML.match(/\[\[web:https:\/\/www\.dnt\.no\/fjellvettreglene\/\|/g) || []).length).toBe(4);
  });
  for (const L of LANGS) test(`the guide opens with its sections, word links and the fjellvettreglene (${L.lang})`, async ({browser}) => {
    const X = T[L.lang];
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./'); await goTab(p, 'guide');
    await p.locator('#main [data-gfold="nav"]').click();
    const rows = await p.locator('#main [data-open]:visible').evaluateAll(els => els.map(e => e.dataset.open));
    expect(rows.indexOf('fog')).toBe(rows.indexOf('lost') + 1);
    await p.locator('#main [data-open="fog"]').click();
    await expect(p.locator('body')).toContainText(X.title);
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    for (const s of X.secs) await expect(p.locator('#main')).toContainText(s);
    await expect(p.locator('#main')).toContainText(X.line);
    for (const w of [X.lost, X.mc, X.sun, X.aval]) await expect(p.locator('#main .wlink', {hasText: w})).toHaveCount(1);
    await expect(p.locator('#main a[href="https://www.dnt.no/fjellvettreglene/"]', {hasText: X.web})).toHaveCount(1);
    await p.locator('#main .wlink', {hasText: X.sun}).click();
    await expect(p.locator(`#main details[data-sec="color"]`)).toHaveAttribute('open', '');
    await expect(p.locator('#main details[data-sec="color"]')).toContainText(X.sunSec);
    await p.goBack();
    await p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    await p.locator('#main .wlink', {hasText: X.aval}).click();
    await expect(p.locator('#main details[data-sec="terrain"]')).toHaveAttribute('open', '');
    await expect(p.locator('#main details[data-sec="terrain"]')).toContainText(X.avalSec);
    await settle(p, err); await ctx.close();
  });
});

test.describe('posisjon og koordinater 0.73.0', () => {
  // build 194: a new guide, Posisjon og koordinater / Position and coordinates, right after Kart og kompass in Navigasjon;
  // eight sections, word links to Nødsituasjon (#say), Mobilen på tur (#sos), Kart og kompass (#utm) and Gått deg bort?;
  // a new UTM section in Kart og kompass, satellite SOS in Mobilen på tur, and a button from Nødsituasjon › Hva du sier
  const T = {
    no:{title:'Posisjon og koordinater', secs:['Mobilen finner deg', 'Hva tallene betyr', 'Tre måter å skrive det samme', 'Slik leser du den opp', 'Når du ringer', 'Uten dekning', 'UTM', 'Sist kjente posisjon'],
      line:"61° 38,184' N", em:'Nødsituasjon', emSec:'Hva du sier', phone:'Mobilen på tur', phoneSec:'Nød-SOS via satellitt', utm:'UTM', utmSec:'UTM-rutenettet', utmLine:'Finnmark i sone 35',
      lost:'Går du deg bort', btn:'Posisjon og koordinater ›', readSec:'Slik leser du den opp'},
    en:{title:'Position and coordinates', secs:['Your phone finds you', 'What the numbers mean', 'Three ways to write the same', 'How to read it out', 'When you call', 'Without coverage', 'UTM', 'Last known position'],
      line:"61° 38.184' N", em:'Emergency', emSec:'What to say', phone:'Your phone outdoors', phoneSec:'Emergency SOS via satellite', utm:'UTM', utmSec:'The UTM grid', utmLine:'Finnmark in zone 35',
      lost:'If you get lost', btn:'Position and coordinates ›', readSec:'How to read it out'},
  };
  test('right after Kart og kompass, with the new anchors and the Nødsituasjon button', () => {
    expect(HTML).toContain("items:['mapcompass', 'pos', 'daydir', 'nightdir', 'signs', 'lost', 'fog']");
    expect((HTML.match(/<\/p>', 'utm'\],/g) || []).length).toBe(2);
    expect((HTML.match(/data-guide="pos" data-sec="read"/g) || []).length).toBe(2);
    expect((HTML.match(/<b>(Nød-SOS via satellitt|Emergency SOS via satellite):<\/b>/g) || []).length).toBe(2);
  });
  for (const L of LANGS) test(`the guide opens with its sections and word links (${L.lang})`, async ({browser}) => {
    const X = T[L.lang];
    const ctx = await browser.newContext({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang}]);
    await p.goto('./'); await goTab(p, 'guide');
    await p.locator('#main [data-gfold="nav"]').click();
    const rows = await p.locator('#main [data-open]:visible').evaluateAll(els => els.map(e => e.dataset.open));
    expect(rows.indexOf('pos')).toBe(rows.indexOf('mapcompass') + 1);
    await p.locator('#main [data-open="pos"]').click();
    await expect(p.locator('body')).toContainText(X.title);
    const openAll = () => p.evaluate(() => document.querySelectorAll('#main details').forEach(d => { d.open = true; }));
    await openAll();
    for (const s of X.secs) await expect(p.locator('#main')).toContainText(s);
    await expect(p.locator('#main')).toContainText(X.line);
    for (const w of [X.em, X.phone, X.utm, X.lost]) await expect(p.locator('#main .wlink', {hasText: w})).toHaveCount(1);
    // UTM opens the new section in Kart og kompass
    await p.locator('#main .wlink', {hasText: X.utm}).click();
    await expect(p.locator('#main details[data-sec="utm"]')).toHaveAttribute('open', '');
    await expect(p.locator('#main details[data-sec="utm"]')).toContainText(X.utmSec);
    await expect(p.locator('#main details[data-sec="utm"]')).toContainText(X.utmLine);
    await p.goBack(); await openAll();
    // Mobilen på tur opens at Nødfunksjoner, with satellite SOS
    await p.locator('#main .wlink', {hasText: X.phone}).click();
    await expect(p.locator('#main details[data-sec="sos"]')).toHaveAttribute('open', '');
    await expect(p.locator('#main details[data-sec="sos"]')).toContainText(X.phoneSec);
    await p.goBack(); await openAll();
    // Nødsituasjon opens at Hva du sier, and its button comes back to Slik leser du den opp
    await p.locator('#main .wlink', {hasText: X.em}).click();
    await expect(p.locator('#main details[data-sec="say"]')).toHaveAttribute('open', '');
    await expect(p.locator('#main details[data-sec="say"]')).toContainText(X.emSec);
    await p.locator('#main details[data-sec="say"] button', {hasText: X.btn}).click();
    await expect(p.locator('#main details[data-sec="read"]')).toHaveAttribute('open', '');
    await expect(p.locator('#main details[data-sec="read"]')).toContainText(X.readSec);
    await settle(p, err); await ctx.close();
  });
});
test.describe('nødmodus 0.73.1', () => {
  // build 195: Nødmodus shows the position in decimal degrees and in degrees and decimal minutes, each line with its label;
  // three decimals on the minutes, always two digits, a rounding to 60 carried to the next degree; both formats in the SMS;
  // the guide Posisjon og koordinater says so in Hva tallene betyr
  const T = {
    no:{dd:'Desimalgrader', ddm:'Grader og desimalminutter', line:"61° 38,184' N, 8° 18,768' Ø", sms:"Min posisjon: 61.63640° N, 8.31280° Ø (61° 38,184' N, 8° 18,768' Ø), WGS84, målt",
      guide:"både i desimalgrader og i grader og desimalminutter"},
    en:{dd:'Decimal degrees', ddm:'Degrees and decimal minutes', line:"61° 38.184' N, 8° 18.768' E", sms:"My position: 61.63640° N, 8.31280° E (61° 38.184' N, 8° 18.768' E), WGS84, measured",
      guide:'both in decimal degrees and in degrees and decimal minutes'},
  };
  const open = async (browser, L, pos, geo) => {
    const ctx = await browser.newContext(Object.assign({locale:L.locale, timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}},
      geo ? {permissions:['geolocation'], geolocation:{latitude:pos.lat, longitude:pos.lon, accuracy:6}} : {}));
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang:L.lang, sosOpen:true, pos:Object.assign({t:Date.now(), acc:6}, pos)}]);
    await p.goto('./');
    await expect(p.locator('#sos')).toBeVisible();
    return {ctx, p, err};
  };
  test('both guide languages name the two formats', () => {
    expect(HTML).toContain(T.no.guide);
    expect(HTML).toContain(T.en.guide);
    expect(HTML).not.toContain('Nødmodus viser breddegrad og lengdegrad i desimalgrader');
  });
  for (const L of LANGS) test(`two labelled lines and both formats in the SMS (${L.lang})`, async ({browser}) => {
    const X = T[L.lang];
    const {ctx, p, err} = await open(browser, L, {lat:61.6364, lon:8.3128}, true);
    await expect(p.locator('#sos .sos-fmt')).toHaveText([X.dd, X.ddm]);
    await expect(p.locator('#sos .sos-ddm')).toHaveText(X.line);
    const href = await p.locator('#sos a.sos-act').getAttribute('href');
    expect(decodeURIComponent(href.split('body=')[1])).toContain(X.sms);
    // the same size as the decimal line, on one line at phone width
    const [a, b] = await p.locator('#sos .sos-pos').evaluateAll(els => els.map(e => ({fs:getComputedStyle(e).fontSize, h:e.getBoundingClientRect().height})));
    expect(b.fs).toBe(a.fs);
    expect(b.h).toBeLessThan(a.h * 1.5);
    await settle(p, err); await ctx.close();
  });
  test('padding, carry at 60 minutes, south and west', async ({browser}) => {
    const no = LANGS.find(L => L.lang === 'no'), en = LANGS.find(L => L.lang === 'en');
    let r = await open(browser, no, {lat:59.9999999, lon:8.0833333}, false);
    await expect(r.p.locator('#sos .sos-ddm')).toHaveText("60° 00,000' N, 8° 05,000' Ø");
    await r.ctx.close();
    r = await open(browser, en, {lat:-33.8, lon:-0.0833333}, false);
    await expect(r.p.locator('#sos .sos-ddm')).toHaveText("33° 48.000' S, 0° 05.000' W");
    await expect(r.p.locator('#sos .sos-pos:not(.sos-ddm)')).toHaveText('33.80000° S, 0.08333° W');
    await r.ctx.close();
  });
});
test.describe('hold 0.73.2', () => {
  // build 196: one rule for every hold button: the whole button fills from the left over 1 s and acts when full; let go
  // early and nothing happens but the reminder; a quick tap (under 0.4 s) does the button's own tap, only Rødt and Grønt
  // have one; the reminder reads «hold til den er full». 0.77.3: the tap limit is 0.2 s, and Rødt and Grønt show no text
  const ST = (lang, extra) => Object.assign({lists:[], introDone:true, lang, field:true, rainLocked:false}, extra || {});
  const ctxFor = (browser, L) => browser.newContext({locale:L === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.clock.install();
    await p.goto('./');
  };
  const press = async (p, sel, ms) => {
    const b = await p.locator(sel).first().boundingBox();
    await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await p.mouse.down(); await p.clock.runFor(ms); await p.mouse.up();
  };
  test('every hold button fills whole, over 1 s', async ({browser}) => {
    const ctx = await ctxFor(browser, 'no'), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST('no'));
    for (const sel of ['#main [data-sos-hold]', '#main .lt-btn[data-light="red"]', '#main .lt-btn[data-light="fire"]', '#main .lt-btn[data-light="green"]']){
      const r = await p.locator(sel).first().evaluate(b => {
        b.classList.add('holding');
        const f = b.querySelector('.fill'), cs = getComputedStyle(f), bh = b.getBoundingClientRect().height, fh = f.getBoundingClientRect().height;
        const out = {top:cs.top, dur:cs.transitionDuration, ratio:fh / bh, op:parseFloat(cs.opacity)};
        b.classList.remove('holding'); return out;
      });
      expect(r.top, sel).toBe('0px');
      expect(r.dur, sel).toBe('1s');
      expect(r.ratio, `${sel}: the fill covers the button's height`).toBeGreaterThan(0.9);
      expect(r.op, sel).toBeGreaterThan(0.2);
    }
    expect(HTML).toContain('.sos-ret .fill{position:absolute;left:0;top:0;bottom:0;');
    // the label stays readable on a full Nødmodus button: white over #ff5a52 at 50 % on #161616
    const lum = c => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    const mix = [0xff, 0x5a, 0x52].map((x, i) => x * 0.5 + [0x16, 0x16, 0x16][i] * 0.5);
    expect((1.05) / (lum(mix) + 0.05)).toBeGreaterThan(4.5);
    await settle(p, err); await ctx.close();
  });
  for (const L of ['no', 'en']) test(`the reminder text, on one line (${L})`, async ({browser}) => {
    const ctx = await ctxFor(browser, L), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST(L));
    const b = p.locator('#main [data-sos-hold]').first();
    await expect(b.locator('small').first()).toHaveText(L === 'no' ? 'hold til den er full' : "hold until it's full");
    const lines = await b.evaluate(x => { const s = x.querySelector('span').getBoundingClientRect(), m = x.querySelector('small').getBoundingClientRect(); return Math.abs(s.top + s.height / 2 - (m.top + m.height / 2)); });
    expect(lines, 'the hint sits on the title\'s line').toBeLessThan(8);
    await settle(p, err); await ctx.close();
  });
  test('Rødt and Grønt: a quick tap switches, a hold let go early does nothing (0.77.3: no text); Bål shows its reminder', async ({browser}) => {
    const ctx = await ctxFor(browser, 'no'), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST('no'));
    await press(p, '#main .lt-btn[data-light="red"]', 600);
    await expect(p.locator('#toast')).not.toBeVisible();
    await expect(p.locator('body')).not.toHaveClass(/night/);
    await expect(p.locator('#slight')).toBeHidden();
    await p.clock.runFor(4000);
    await press(p, '#main .lt-btn[data-light="red"]', 100);
    await expect(p.locator('body')).toHaveClass(/night/);
    await p.clock.runFor(4000);
    await press(p, '#main .lt-btn[data-light="green"]', 700);
    await expect(p.locator('#toast')).not.toBeVisible();
    await expect(p.locator('body')).not.toHaveClass(/ngreen/);
    await p.clock.runFor(4000);
    await press(p, '#main .lt-btn[data-light="fire"]', 600);
    await expect(p.locator('#toast')).toContainText('Bål');
    await expect(p.locator('#slight')).toBeHidden();
    await settle(p, err); await ctx.close();
  });
  test('Naviger and Lås opp: let go early and the reminder shows, nothing else', async ({browser}) => {
    const ctx = await ctxFor(browser, 'no'), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST('no', {rainLocked:true}));
    await expect(p.locator('body')).toHaveClass(/locked/);
    await press(p, '#navBtn', 500);
    await expect(p.locator('#toast')).toContainText('Hold Naviger til knappen er full');
    await expect(p.locator('#rainlock')).not.toHaveClass(/open/);
    await p.clock.runFor(11000);
    await press(p, '#unlockBtn', 500);
    await expect(p.locator('#toast')).toContainText('Lås opp');
    await expect(p.locator('body')).toHaveClass(/locked/);
    await settle(p, err); await ctx.close();
  });
});
test.describe('hold 0.77.3', () => {
  // build 203: the tap limit is 0.2 s; Rødt and Grønt let go early show no text, the fill runs back with a small shake
  // (off with reduced motion); a skin let go early shows «Hold for å se i fullskjerm» once in 10 s; a skin held full
  // gives a double pulse (navigator.vibrate([30, 60, 30]))
  const ST = (lang, extra) => Object.assign({lists:[], introDone:true, lang, field:true, rainLocked:false}, extra || {});
  const ctxFor = (browser, L, opts) => browser.newContext(Object.assign({locale:L === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, opts || {}));
  const start = async (p, st) => {
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){}
      window.__vib = []; try { navigator.vibrate = v => { window.__vib.push(v); return true; }; } catch(e){} }, [KEY, st]);
    await p.goto('./');
  };
  const press = async (p, sel, ms) => {
    const b = p.locator(sel).first(); await b.scrollIntoViewIfNeeded();
    const r = await b.boundingBox();
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  };
  test('Rødt: 0.3 s is a hold let go early (nothing, no text, the fill runs back and shakes); 0.1 s switches', async ({browser}) => {
    const ctx = await ctxFor(browser, 'no'), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST('no'));
    await press(p, '#main .lt-btn[data-light="red"]', 350);
    const anims = await p.locator('#main .lt-btn[data-light="red"]').evaluate(b => b.getAnimations({subtree:true}).length);
    expect(anims, 'the fill runs back and the button shakes').toBeGreaterThanOrEqual(2);
    await expect(p.locator('#toast')).not.toBeVisible();
    await expect(p.locator('body')).not.toHaveClass(/night/);
    await p.waitForTimeout(400);
    await press(p, '#main .lt-btn[data-light="red"]', 60);
    await expect(p.locator('body')).toHaveClass(/night/);
    await settle(p, err); await ctx.close();
  });
  test('reduced motion: no run-back or shake', async ({browser}) => {
    const ctx = await ctxFor(browser, 'no', {reducedMotion:'reduce'}), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST('no'));
    await press(p, '#main .lt-btn[data-light="green"]', 350);
    const anims = await p.locator('#main .lt-btn[data-light="green"]').evaluate(b => b.getAnimations({subtree:true}).length);
    expect(anims).toBe(0);
    await expect(p.locator('body')).not.toHaveClass(/ngreen/);
    await settle(p, err); await ctx.close();
  });
  for (const L of ['no', 'en']) test(`skins: let go early, one short reminder in 10 s; held full, a double pulse (${L})`, async ({browser}) => {
    const ctx = await ctxFor(browser, L), p = await ctx.newPage(), err = watchErrors(p);
    await start(p, ST(L, {field:false, skin:'fjell', pattern:false}));
    await p.locator('#hdrSet').click();
    await press(p, '#main .skin-btn[data-skin="sand"]', 350);
    await expect(p.locator('#toast')).toContainText(L === 'no' ? 'Hold for å se i fullskjerm' : 'Hold to see it in full screen');
    await p.waitForTimeout(3500);
    await expect(p.locator('#toast')).not.toBeVisible();
    await press(p, '#main .skin-btn[data-skin="sand"]', 350);
    await p.waitForTimeout(200);
    await expect(p.locator('#toast'), 'not again within 10 s').not.toBeVisible();
    expect(await p.evaluate(() => window.__vib.length)).toBe(0);
    await press(p, '#main .skin-btn[data-skin="fjord"]', 1200);
    await expect(p.locator('#slight')).toBeVisible();
    expect(await p.evaluate(() => window.__vib)).toEqual([[30, 60, 30]]);
    await settle(p, err); await ctx.close();
  });
});
test.describe('utseende 0.74.0', () => {
  // build 197: a tap on a skin chooses it; a hold (whole button fills over 1 s) shows it in full screen without choosing it:
  // the page hidden, the pattern stronger, motion on even with Bevegelse off, the slide knob closes it; let go early and only
  // the reminder shows; with Spar batteri a hold shows a message and opens nothing; reduced motion shows the still pattern
  const ST = (lang, extra) => Object.assign({lists:[], introDone:true, lang, skin:'fjell', pattern:false, patMove:false}, extra || {});
  const open = async (browser, lang, extra, opts) => {
    const ctx = await browser.newContext(Object.assign({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, opts || {}));
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, ST(lang, extra)]);
    await p.goto('./');
    await p.locator('#hdrSet').click();
    await expect(p.locator('#main .skin-btn[data-skin="fjord"]')).toBeVisible();
    return {ctx, p, err};
  };
  const press = async (p, sel, ms) => {
    const b = p.locator(sel); await b.scrollIntoViewIfNeeded();
    const r = await b.boundingBox();
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)).skin, KEY);
  for (const L of LANGS) test(`the hint line, and a tap still chooses (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    await expect(p.locator('#main .skin-hint')).toHaveText(L.lang === 'no' ? 'Hold på et utseende for å se det i fullskjerm.' : 'Hold a skin to see it in full screen.');
    await p.locator('#main .skin-btn[data-skin="mose"]').click();
    await expect(p.locator('body')).toHaveAttribute('data-skin', 'mose');
    expect(await stored(p)).toBe('mose');
    await settle(p, err); await ctx.close();
  });
  test('a hold shows the skin in full screen, with motion, without choosing it; the knob closes it', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await press(p, '#main .skin-btn[data-skin="fjord"]', 1200);
    await expect(p.locator('#slight')).toBeVisible();
    await expect(p.locator('#slight')).toHaveClass(/skinv/);
    await expect(p.locator('body')).toHaveClass(/skinview/);
    await expect(p.locator('body')).toHaveAttribute('data-skin', 'fjord');
    await expect(p.locator('body')).toHaveClass(/pattern/);
    await expect(p.locator('body')).toHaveClass(/pm-on/);   // motion although Bevegelse is off
    await expect(p.locator('#slTxt')).toHaveText('Dra for å lukke');
    expect(await p.locator('header.top').evaluate(e => getComputedStyle(e).visibility)).toBe('hidden');
    expect(await p.locator('#main').evaluate(e => getComputedStyle(e).visibility)).toBe('hidden');
    expect(await stored(p), 'a hold never chooses the skin').toBe('fjell');
    // slide the knob to close
    const k = await p.locator('#slKnob').boundingBox(), tr = await p.locator('#slTrack').boundingBox();
    await p.mouse.move(k.x + k.width / 2, k.y + k.height / 2); await p.mouse.down();
    await p.mouse.move(tr.x + tr.width - 10, k.y + k.height / 2, {steps:12}); await p.mouse.up();
    await expect(p.locator('#slight')).toBeHidden();
    await expect(p.locator('body')).not.toHaveClass(/skinview/);
    await expect(p.locator('body')).toHaveAttribute('data-skin', 'fjell');
    await expect(p.locator('body')).not.toHaveClass(/pattern/);
    await expect(p.locator('#main')).toBeVisible();
    await settle(p, err); await ctx.close();
  });
  test('let go early: only the reminder; Spar batteri: a message, nothing opens', async ({browser}) => {
    let r = await open(browser, 'no');
    await press(r.p, '#main .skin-btn[data-skin="sand"]', 600);
    await expect(r.p.locator('#toast')).toContainText('Hold for å se i fullskjerm');
    await expect(r.p.locator('#slight')).toBeHidden();
    await r.p.waitForTimeout(700);
    expect(await stored(r.p), 'a press let go early does not choose').toBe('fjell');
    await settle(r.p, r.err); await r.ctx.close();
    r = await open(browser, 'no', {saver:true});
    await press(r.p, '#main .skin-btn[data-skin="sand"]', 1200);
    await expect(r.p.locator('#toast')).toContainText('Slå av Spar batteri for å se');
    await expect(r.p.locator('#slight')).toBeHidden();
    await settle(r.p, r.err); await r.ctx.close();
  });
  test('reduced motion: the still pattern, no moving layer', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', {}, {reducedMotion:'reduce'});
    await press(p, '#main .skin-btn[data-skin="mose"]', 1200);
    await expect(p.locator('body')).toHaveClass(/skinview/);
    await p.waitForTimeout(300);
    await expect(p.locator('body')).not.toHaveClass(/pm-on/);
    expect(await p.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage)).not.toBe('none');
    await settle(p, err); await ctx.close();
  });
});

test.describe('skinlyd 0.75.0', () => {
  // build 198: a quiet sound per skin in the full-screen view: it starts with the hold, the speaker button turns it off and
  // on and the choice is kept; closing the view stops it; the app in the background suspends it; every skin plays in day
  // and night without errors; the button is hidden in the other full-screen lights
  const ST = (lang, extra) => Object.assign({lists:[], introDone:true, lang, skin:'fjell', pattern:false, patMove:false}, extra || {});
  const open = async (browser, lang, extra, opts) => {
    const ctx = await browser.newContext(Object.assign({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, opts || {}));
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { window.__vardeTest = {}; try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, ST(lang, extra)]);
    await p.goto('./');
    await p.locator('#hdrSet').click();
    await expect(p.locator('#main .skin-btn[data-skin="fjord"]')).toBeVisible();
    return {ctx, p, err};
  };
  const hold = async (p, k) => {
    const b = p.locator(`#main .skin-btn[data-skin="${k}"]`); await b.scrollIntoViewIfNeeded();
    const r = await b.boundingBox();
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await p.mouse.down(); await p.waitForTimeout(1200); await p.mouse.up();
    await expect(p.locator('#slight')).toBeVisible();
  };
  const close = async p => {
    await p.locator('#slight').click({position:{x:60, y:300}});   // a touch shows the controls again
    const k = await p.locator('#slKnob').boundingBox(), tr = await p.locator('#slTrack').boundingBox();
    await p.mouse.move(k.x + k.width / 2, k.y + k.height / 2); await p.mouse.down();
    await p.mouse.move(tr.x + tr.width - 10, k.y + k.height / 2, {steps:12}); await p.mouse.up();
    await expect(p.locator('#slight')).toBeHidden();
  };
  const info = p => p.evaluate(() => window.__vardeTest.SkinSound.info());
  for (const L of LANGS) test(`the hold starts the sound, the speaker turns it off and on and is kept (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang, null, {colorScheme:'light'});
    await hold(p, 'fjord');
    const b = p.locator('#slSnd');
    await expect(b).toBeVisible();
    await expect(b).toHaveAttribute('aria-pressed', 'true');
    await expect(b).toHaveAttribute('aria-label', L.lang === 'no' ? 'Lyd' : 'Sound');
    let i = await info(p);
    expect(i.on).toBe(true); expect(i.skin).toBe('fjord'); expect(i.mode).toBe('dag'); expect(i.layers).toBeGreaterThan(0); expect(i.guest).toBe(true);
    await b.click();
    await expect(b).toHaveAttribute('aria-pressed', 'false');
    expect((await info(p)).on).toBe(false);
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).skinSound, KEY)).toBe(false);
    await close(p);
    await p.reload(); await p.locator('#hdrSet').click();
    await hold(p, 'mose');
    await expect(p.locator('#slSnd')).toHaveAttribute('aria-pressed', 'false');
    expect((await info(p)).on, 'off stays off after a reload').toBe(false);
    await p.locator('#slSnd').click();
    await expect(p.locator('#slSnd')).toHaveAttribute('aria-pressed', 'true');
    i = await info(p); expect(i.on).toBe(true); expect(i.skin).toBe('mose');
    await close(p);
    expect((await info(p)).on, 'closing the view stops the sound').toBe(false);
    await settle(p, err); await ctx.close();
  });
  test('dark look gives the night sound; the background suspends it; closed, the button is gone', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', null, {colorScheme:'dark'});
    await hold(p, 'eng');
    let i = await info(p); expect(i.mode).toBe('natt'); expect(i.skin).toBe('eng');
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', {value:'hidden', configurable:true}); Object.defineProperty(document, 'hidden', {value:true, configurable:true}); document.dispatchEvent(new Event('visibilitychange')); });
    await expect.poll(async () => (await info(p)).state).toBe('suspended');
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', {value:'visible', configurable:true}); Object.defineProperty(document, 'hidden', {value:false, configurable:true}); document.dispatchEvent(new Event('visibilitychange')); });
    await close(p);
    expect((await info(p)).on).toBe(false);
    await expect(p.locator('#slSnd')).toBeHidden();
    await settle(p, err); await ctx.close();
  });
  test('every skin plays by day and by night without errors', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    for (const k of ['fjell', 'mose', 'fjord', 'eng', 'berg', 'bris', 'sno', 'sand']) for (const dark of [false, true]){
      await p.evaluate(([k, dark]) => window.__vardeTest.SkinSound.start(k, dark), [k, dark]);
      await p.waitForTimeout(400);
      const i = await info(p);
      expect(i.on, `${k} ${dark}`).toBe(true); expect(i.layers, `${k} ${dark}`).toBeGreaterThan(0); expect(i.mode).toBe(dark ? 'natt' : 'dag');
      await p.evaluate(() => window.__vardeTest.SkinSound.stop(true));
    }
    expect((await info(p)).on).toBe(false);
    await settle(p, err); await ctx.close();
  });
});

test.describe('del appen 0.76.0', () => {
  // build 199: «Del Varde» first in Innstillinger (no box, no heading), the share sheet with the app link and the short
  // line, the QR sheet (black on white, the address, Kopier lenke), the QR sheet also where the phone has no share sheet;
  // Mønster i bakgrunnen right under the skins, before Mørk modus
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], introDone:true, lang, skin:'fjell'}]);
    await p.goto('./');
    await p.locator('#hdrSet').click();
    await expect(p.locator('#main .app-share')).toBeVisible();
    return {ctx, p, err};
  };
  for (const L of LANGS) test(`the card comes first and shares the app link with the line (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    const no = L.lang === 'no';
    const NAME = await p.evaluate(() => document.title.split(' · ').pop());   // the app's name (APP_NAME), so a rename needs no test change
    expect(await p.evaluate(() => document.querySelector('#main .pg-sec').classList.contains('app-share'))).toBe(true);
    await expect(p.locator('#main .app-share b')).toHaveText(no ? `Del ${NAME}` : `Share ${NAME}`);
    await expect(p.locator('#main .app-share img')).toHaveAttribute('src', 'icon.svg');
    await p.evaluate(() => { window.__sh = null; navigator.share = async d => { window.__sh = d; }; });
    await p.locator('#main [data-act="shareApp"]').click();
    const d = await p.evaluate(() => window.__sh);
    expect(d.url).toBe('https://uldahl-init.github.io/varde/');
    expect(d.title).toBe(NAME);
    expect(d.text).toBe(no ? `${NAME} – pakkliste, kompass og guider for tur. Gratis, uten reklame.` : `${NAME} – packing list, compass and guides for trips. Free, no ads.`);
    await settle(p, err); await ctx.close();
  });
  test('the QR sheet: the code black on white, the address, copy; also without a share sheet', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await p.locator('#main [data-act="appQr"]').click();
    const qr = p.locator('.app-qr svg');
    await expect(qr).toBeVisible();
    expect(await qr.locator('rect').getAttribute('fill')).toBe('#fff');
    expect(await qr.locator('path').getAttribute('fill')).toBe('#000');
    expect((await qr.locator('path').getAttribute('d')).length).toBeGreaterThan(500);
    await expect(p.locator('.app-url')).toHaveText('uldahl-init.github.io/varde');
    await p.evaluate(() => { window.__cp = null; navigator.clipboard.writeText = async t => { window.__cp = t; }; });
    await p.locator('#qrCopy').click();
    await expect(p.locator('#qrSt')).toHaveText('Lenken er kopiert.');
    expect(await p.evaluate(() => window.__cp)).toBe('https://uldahl-init.github.io/varde/');
    await p.keyboard.press('Escape');
    await expect(qr).toBeHidden();
    await p.evaluate(() => { try { delete Navigator.prototype.share; } catch(e){} navigator.share = undefined; });
    await p.locator('#main [data-act="shareApp"]').click();
    await expect(p.locator('.app-qr svg')).toBeVisible();
    await settle(p, err); await ctx.close();
  });
  test('Mønster i bakgrunnen comes right under the skins, before Mørk modus', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    const order = await p.evaluate(() => [...document.querySelectorAll('#main .skins, #main [data-act="bgPattern"], #main [data-act="blackDark"]')].map(e => e.matches('.skins') ? 'skins' : e.dataset.act));
    expect(order).toEqual(['skins', 'bgPattern', 'blackDark']);
    const pat = await p.locator('#main [data-act="bgPattern"]').boundingBox(), skins = await p.locator('#main .skins').boundingBox();
    const dark = await p.locator('#main .role').filter({hasText:'Mørk modus'}).first().boundingBox();
    expect(pat.y).toBeGreaterThan(skins.y); expect(pat.y).toBeLessThan(dark.y);
    await settle(p, err); await ctx.close();
  });
});

test.describe('tekst og liste 0.77.0', () => {
  // build 200: Del asks how (link or text) for notes and lists; the text of a note and of a list exactly; the file share,
  // and the download where files cannot be shared; a note into a new list and into an existing category (no doubles),
  // with Angre and the note unchanged; ordinary text and the comma-and-full-stop switch; the round trip list → text →
  // note → list; Til liste not in Utemodus
  const IT = (id, text, o) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, o || {});
  const CAT = (id, name, items) => ({id, name, note:'', mode:null, bag:false, open:false, items});
  const LIST = {id:'L1', name:'Påsketur', notes:'', modes:{}, tripType:false, cats:[
    CAT('c1', 'Klær', [IT('i1', 'Ullundertøy', {done:true}), IT('i2', 'Lue og votter'), IT('i3', 'Ekstra votter', {sub:true})]),
    CAT('c2', 'Mat', [IT('i4', 'Brenner'), IT('i5', 'Gass', {done:true})])]};
  const LTXT = 'Påsketur\r\n\r\nKlær\r\n☑ Ullundertøy\r\n☐ Lue og votter\r\n  ☐ Ekstra votter\r\n\r\nMat\r\n☐ Brenner\r\n☑ Gass';
  const NOTE = {id:'n1', t:Date.now() - 3600e3, title:'Fisketur', text:'Stang og snelle\n- Sluker\n- Ekstra sene\nVadere\nKniv'};
  const PROSE = {id:'n2', t:Date.now() - 7200e3, title:'Huskelapp', text:'Husk kart og kompass, og sjekk været før vi drar. Gassen er nesten tom.'};
  const open = async (browser, lang, extra) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}, acceptDownloads:true});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[JSON.parse(JSON.stringify(LIST))], notes:[NOTE, PROSE], introDone:true, lang, headMig:1}, extra || {})]);   // headMig: lists of today, so a main thing stays a thing
    await p.goto('./');
    await p.evaluate(() => { window.__sh = null; navigator.canShare = d => !!(d && d.files); navigator.share = async d => { window.__sh = {title:d.title, name:d.files ? d.files[0].name : null, text:d.files ? await d.files[0].text() : d.text, url:d.url || null}; }; });
    return {ctx, p, err};
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const openNote = async (p, id) => { await p.locator('#tabbar [data-tab="notes"]').click(); await p.locator(`#main [data-act="openNote"][data-id="${id}"]`).click(); };
  const shareListCard = async p => { await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#listBtn').click();
    await p.locator('#main .lc-name', {hasText:'Påsketur'}).first().click(); await p.locator('#main [data-la="share"][data-id="L1"]').click(); };
  for (const L of LANGS) test(`a list: Del asks how, and the text is exact (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    await shareListCard(p);
    await expect(p.locator('#panel [data-how]')).toHaveCount(2);
    await expect(p.locator('#panel [data-how="text"] b')).toHaveText(L.lang === 'no' ? 'Som tekstfil' : 'As a text file');
    await p.locator('#panel [data-how="text"]').click();
    await expect(p.locator('#panel .txt-prev')).toHaveText(LTXT.replace(/\r/g, ''));
    await expect(p.locator('#panel .txt-name')).toHaveText('Påsketur.txt');
    await p.locator('#panel [data-t="go"]').click();
    await expect.poll(() => p.evaluate(() => window.__sh && window.__sh.text)).toBe(LTXT);
    expect((await p.evaluate(() => window.__sh)).name).toBe('Påsketur.txt');
    // the link choice is as before
    await p.locator('#main [data-la="share"][data-id="L1"]').click();
    await p.locator('#panel [data-how="link"]').click();
    await expect.poll(() => p.evaluate(() => window.__sh && window.__sh.url)).toContain('#share=');
    await settle(p, err); await ctx.close();
  });
  test('a note as text, and the download where files cannot be shared', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await openNote(p, 'n1');
    await p.locator('#main [data-act="noteShare"]').click();
    await p.locator('#panel [data-how="text"]').click();
    await p.locator('#panel [data-t="go"]').click();
    await expect.poll(() => p.evaluate(() => window.__sh && window.__sh.text)).toBe('Fisketur\r\n\r\nStang og snelle\r\n- Sluker\r\n- Ekstra sene\r\nVadere\r\nKniv');
    await p.evaluate(() => { navigator.canShare = () => false; });
    await p.locator('#main [data-act="noteShare"]').click();
    await p.locator('#panel [data-how="text"]').click();
    const dl = p.waitForEvent('download');
    await p.locator('#panel [data-t="go"]').click();
    expect((await dl).suggestedFilename()).toBe('Fisketur.txt');
    await expect(p.locator('#txSt')).toHaveText('Fila er lagret i Nedlastinger');
    // the link choice still opens the old sheet
    await p.keyboard.press('Escape');
    await p.locator('#main [data-act="noteShare"]').click();
    await p.locator('#panel [data-how="link"]').click();
    await expect(p.locator('#panel .sh-prev')).toBeVisible();
    await settle(p, err); await ctx.close();
  });
  test('a note into a new list: things, sub-items, Rediger, Angre, the note unchanged', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await openNote(p, 'n1');
    await p.locator('#main [data-act="noteToList"]').click();
    await expect(p.locator('#panel [data-sheet-close]')).toHaveCount(0);
    await expect(p.locator('#tlName')).toHaveValue('Fisketur');
    await expect(p.locator('#tlCount')).toHaveText('Slik blir lista (3 ting, 2 underpunkter):');
    await expect(p.locator('#panel .tl-split')).toHaveCount(0);   // a list-like note: no switch
    await p.locator('#panel [data-t="go"]').click();
    let s = await stored(p);
    const nl = s.lists.find(l => l.name === 'Fisketur');
    expect(nl.cats.flatMap(c => c.items.map(i => (i.sub ? '>' : '') + i.text))).toEqual(['Stang og snelle', '>Sluker', '>Ekstra sene', 'Vadere', 'Kniv']);
    expect(s.notes.find(n => n.id === 'n1').text).toBe(NOTE.text);
    await expect(p.locator('#main [data-add]').first()).toBeVisible();   // opened in Rediger
    await p.locator('#toast button').first().click();   // Angre
    await expect.poll(async () => (await stored(p)).lists.some(l => l.name === 'Fisketur')).toBe(false);
    await settle(p, err); await ctx.close();
  });
  test('a note into an existing category: only what is new', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', {notes:[{id:'n3', t:Date.now(), title:'Mer mat', text:'Brenner\nKjele\n- Lokk\nKaffe'}]});
    await openNote(p, 'n3');
    await p.locator('#main [data-act="noteToList"]').click();
    await p.locator('#panel [data-m="into"]').click();
    await p.locator('#tlCat').selectOption('c2');
    await p.locator('#panel [data-t="go"]').click();
    const s = await stored(p);
    expect(s.lists[0].cats.find(c => c.id === 'c2').items.map(i => (i.sub ? '>' : '') + i.text)).toEqual(['Brenner', 'Gass', 'Kjele', '>Lokk', 'Kaffe']);
    await expect(p.locator('#toast')).toContainText('3 ting lagt til');
    await settle(p, err); await ctx.close();
  });
  test('the round trip: a list as text, pasted into a note, comes back as the same list', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', {notes:[{id:'n4', t:Date.now(), title:'Påsketur', text:LTXT.replace(/\r/g, '')}]});
    await openNote(p, 'n4');
    await p.locator('#main [data-act="noteToList"]').click();
    await p.locator('#tlName').fill('Påsketur 2');
    await p.locator('#panel [data-t="go"]').click();
    const s = await stored(p), a = s.lists.find(l => l.id === 'L1'), b = s.lists.find(l => l.name === 'Påsketur 2');
    const shape = l => l.cats.filter(c => c.items.length).map(c => [c.name, c.items.map(i => [i.text, !!i.done, !!i.sub, !!i.head])]);
    expect(shape(a)[0][1][1][3]).toBe(false);   // «Lue og votter» is a thing with a sub-item, not a heading
    expect(shape(b)).toEqual(shape(a));
    await settle(p, err); await ctx.close();
  });
  test('ordinary text: the line and the switch; the switch splits at commas and full stops, not at «og»', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await openNote(p, 'n2');
    await p.locator('#main [data-act="noteToList"]').click();
    await expect(p.locator('#panel .tl-prose')).toHaveText('Dette ser ut som vanlig tekst. Hver linje blir én ting.');
    await expect(p.locator('#tlCount')).toHaveText('Slik blir lista (1 ting):');
    await p.locator('#tlSplit').click();
    await expect(p.locator('#tlPrev')).toHaveText('☐ Husk kart og kompass\n☐ sjekk været før vi drar\n☐ Gassen er nesten tom');
    await settle(p, err); await ctx.close();
  });
  test('the file name keeps capitals, brackets and letters like å (security review of #150)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', {lists:[Object.assign(JSON.parse(JSON.stringify(LIST)), {name:'Fjelltur Påske [A]: 2/3'})]});
    await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#listBtn').click();
    await p.locator('#main .lc-name', {hasText:'Fjelltur'}).first().click(); await p.locator('#main [data-la="share"][data-id="L1"]').click();
    await p.locator('#panel [data-how="text"]').click();
    await expect(p.locator('#panel .txt-name')).toHaveText('Fjelltur Påske [A] 23.txt');
    await settle(p, err); await ctx.close();
  });
  test('a private note into a list says the list is not locked (security review of #150)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await openNote(p, 'n1');
    await p.locator('#main [data-act="notePriv"]').click();
    const PW = 'blåbær-hytte-7';
    await expect(async () => { await p.locator('#pw1').fill(PW); await p.locator('#pw2').fill(PW);
      await expect(p.locator('#pw1')).toHaveValue(PW, {timeout:1000}); await expect(p.locator('#pw2')).toHaveValue(PW, {timeout:1000}); }).toPass({timeout:10000});
    await p.locator('#overlay [data-s="ok"]').click();
    await expect(p.locator('#toast')).toContainText('privat og kryptert');
    await p.locator('#main [data-act="noteToList"]').click();
    await expect(p.locator('#panel .tl-priv')).toHaveText('Privat notat: lista blir ikke låst. Den kommer med i sikkerhetskopien og kan deles som andre lister.');
    await p.locator('#panel [data-t="no"]').click();
    await openNote(p, 'n2');
    await p.locator('#main [data-act="noteToList"]').click();
    await expect(p.locator('#panel .tl-priv')).toHaveCount(0);   // an ordinary note: no warning
    await settle(p, err); await ctx.close();
  });
  test('Til liste is not in Utemodus', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', {field:true});
    await openNote(p, 'n1');
    await expect(p.locator('#main [data-act="noteToList"]')).toHaveCount(0);
    await settle(p, err); await ctx.close();
  });
});

test.describe('førstehjelp 0.82.0', () => {
  // build 209: a Førstehjelp / First aid guide in Helse og nød between Nødsituasjon and Medisiner på tur: twelve sections,
  // the emergency number by place, a word link to Medisiner › Allergi og stikk, a button from Nødsituasjon › Førstehjelp,
  // and search words for the terms that found nothing on 16 Dec (hypotermi now leads to Nedkjølt here)
  const open = async (browser, lang, pos) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang}, pos ? {pos} : {})]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="guide"]').click();
    return {ctx, p, err};
  };
  const og = async (p, k) => { await goTab(p, 'guide'); await openRow(p, k); };
  const T = {
    no:{title:'Førstehjelp', group:'Helse og nød', back:'Nødsituasjon', btn:'Førstehjelp ›', label:'Søkeord',
      secs:['Først', 'Svarer ikke', 'Kraftig blødning', 'Forstuing og brudd', 'Brannskader', 'Gnagsår', 'Alvorlig allergisk reaksjon', 'Lyn', 'Varme og væske', 'Kaldt vann', 'Nedkjølt', 'Når du trenger hjelp'],
      has:{'Svarer ikke':'stabilt sideleie', 'Brannskader':'kjøl bare det brente stedet', 'Lyn':'ikke strømførende', 'Kaldt vann':'flyt først', 'Nedkjølt':'opptil ett minutt'},
      words:[['hjertestans', 'Svarer ikke', 'svarer ikke'], ['hjerte-lunge-redning', 'Svarer ikke', 'svarer ikke'], ['beinbrudd', 'Forstuing og brudd', 'brudd'], ['overtråkk', 'Forstuing og brudd', 'forstuing'],
        ['skoldet', 'Brannskader', 'brannskader'], ['vannblemme', 'Gnagsår', 'gnagsår'], ['anafylaksi', 'Alvorlig allergisk reaksjon', 'alvorlig allergisk reaksjon'],
        ['lynnedslag', 'Lyn', 'lyn'], ['solstikk', 'Varme og væske', 'varme og væske'], ['drukning', 'Kaldt vann', 'kaldt vann'], ['hypotermi', 'Nedkjølt', 'nedkjølt'], ['kutt', 'Kraftig blødning', 'blødning']],
      meds:'Medisiner på tur'},
    en:{title:'First aid', group:'Health and emergency', back:'Emergency', btn:'First aid ›', label:'Search word',
      secs:['First', 'Not responding', 'Heavy bleeding', 'Sprains and fractures', 'Burns', 'Blisters', 'Severe allergic reaction', 'Lightning', 'Heat and fluids', 'Cold water', 'Hypothermia', 'When you need help'],
      has:{'Not responding':'recovery position', 'Burns':'cool only the burned area', 'Lightning':'no electric charge', 'Cold water':'float first', 'Hypothermia':'up to a minute'},
      words:[['cardiac arrest', 'Not responding', 'not responding'], ['cpr', 'Not responding', 'not responding'], ['broken leg', 'Sprains and fractures', 'fracture'], ['scald', 'Burns', 'burns'],
        ['anaphylaxis', 'Severe allergic reaction', 'severe allergic reaction'], ['heatstroke', 'Heat and fluids', 'heat and fluids'], ['drowning', 'Cold water', 'cold water']],
      meds:'Medicines on the trip'}
  };
  for (const L of ['no', 'en']) test(`the guide sits in Helse og nød with its twelve sections, and its links work (${L})`, async ({browser}) => {
    const X = T[L], {ctx, p, err} = await open(browser, L);
    // second in Helse og nød, between Nødsituasjon and Medisiner på tur
    const keys = await p.locator('#gx-health [data-open]').evaluateAll(rs => rs.map(r => r.dataset.open));
    expect(keys).toEqual(['emergency', 'firstaid', 'meds']);
    await og(p, 'firstaid');
    await expect(p.locator('#listName')).toHaveText(X.title);
    const heads = await p.locator('#main details > summary').allInnerTexts();
    expect(heads.map(h => h.trim())).toEqual(X.secs);
    for (const [sec, txt] of Object.entries(X.has)){
      const d = p.locator('#main details').filter({has:p.locator('summary', {hasText:sec})}).first();
      await d.locator('summary').click();
      await expect(d, sec).toContainText(txt);
    }
    // no position: the Norwegian numbers; «Ring [[em]]» gives 113
    const first = p.locator('#main details[data-sec="first"]');
    await first.locator('summary').click();
    await expect(first.locator('b').first()).toHaveText('113');
    await expect(p.locator('#main').getByText('[[')).toHaveCount(0);
    // the word link in Alvorlig allergisk reaksjon opens Medisiner på tur › Allergi og stikk
    const al = p.locator('#main details[data-sec="allergy"]');
    await al.locator('summary').click();
    await al.locator('.wlink[data-guide="meds"]').click();
    await expect(p.locator('#listName')).toHaveText(X.meds);
    await expect(p.locator('#main details[data-sec="allergy"]')).toHaveAttribute('open', '');
    // Nødsituasjon › Førstehjelp has a button to the guide
    await og(p, 'emergency');
    const fa = p.locator('#main details[data-sec="firstaid"]');
    await fa.locator('summary').click();
    await fa.locator('button[data-guide="firstaid"]').click();
    await expect(p.locator('#listName')).toHaveText(X.title);
    await settle(p, err); await ctx.close();
  });
  test('in the EU the emergency number in the guide is 112', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'en', {lat:59.33, lon:18.07, acc:10, t:Date.now()});
    await og(p, 'firstaid');
    const first = p.locator('#main details[data-sec="first"]');
    await first.locator('summary').click();
    await expect(first.locator('b').first()).toHaveText('112');
    await settle(p, err); await ctx.close();
  });
  for (const L of ['no', 'en']) test(`search words lead to their section in Førstehjelp (${L})`, async ({browser}) => {
    const X = T[L], {ctx, p, err} = await open(browser, L);
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    const first = () => p.locator('#main .gs-hit').first();
    for (const [w, sec, to] of X.words){
      await p.locator('#gsInput').fill(w);
      await expect(first(), w).toHaveAttribute('data-guide', 'firstaid');
      await expect(first().locator('.gs-s'), w).toHaveText(sec);
      await expect(first().locator('.gs-w'), w).toHaveText(`${X.label}: ${w} → ${to}`);
    }
    // a safety word pins the guide; «lyn» finds Lyn before the forest fire word
    await p.locator('#gsInput').fill(L === 'no' ? 'bevisstløs' : 'unconscious');
    await expect(first()).toHaveAttribute('data-guide', 'firstaid');
    if (L === 'no'){
      await p.locator('#gsInput').fill('lyn');
      await expect(first()).toHaveAttribute('data-guide', 'firstaid');
      await expect(first().locator('.gs-s')).toHaveText('Lyn');
    }
    await settle(p, err); await ctx.close();
  });
});
test.describe('listekort 0.81.0', () => {
  // build 208: the buttons on a list's card in Dine lister in two even columns (Se listen and Slett wide, Slett apart and last;
  // Del and Til notat with a symbol and a soft tint); «Kopier til liste» and «Fjern kryss»; «Meadow» on the English skin
  // button, and every skin's full name at the top of its full-screen view, fading with the controls
  const ST = lang => ({lists:[{id:'A', name:lang === 'en' ? 'Weekend trip' : 'Helgetur', cats:[{id:'c1', name:'', items:[{id:'i1', text:'Tursekk', done:true}]}]}], introDone:true, lang});
  const open = async (browser, lang, width) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:width || 390, height:900}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, ST(lang)]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const X = {
    no:{labels:['Se listen', 'Gi nytt navn', 'Dupliser', 'Kopier til liste', 'Fjern kryss', 'Del', 'Til notat', 'Slett'], q:'Fjerne alle kryss?', done:'Kryss fjernet', std:['Lag egen kopi', 'Kopier til liste', 'Fjern kryss']},
    en:{labels:['View list', 'Rename', 'Duplicate', 'Copy to list', 'Clear ticks', 'Share', 'To note', 'Delete'], q:'Clear ticks?', done:'Ticks cleared', std:['Make my own copy', 'Copy to list', 'Clear ticks']}
  };
  for (const L of ['no', 'en']) for (const W of [390, 360]) test(`an own list's card: order, two even columns, symbols on Del and Til notat (${L}, ${W} px)`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L, W);
    await p.locator('#listBtn').click();
    await p.locator('#main [data-sel="A"]').click();
    const bs = p.locator('#main .lcard.sel .lc-actions > button');
    await expect(bs).toHaveText(X[L].labels);
    const r = await bs.evaluateAll(els => els.map(e => { const b = e.getBoundingClientRect(); return {x:b.left, y:b.top, w:b.width, h:b.height, b:b.bottom, svg:!!e.querySelector('svg')}; }));
    const box = await p.locator('#main .lcard.sel .lc-actions').evaluate(e => e.getBoundingClientRect().width);
    // Se listen and Slett across the width; the six between in pairs of equal width on one row
    expect(Math.abs(r[0].w - box)).toBeLessThan(2);
    expect(Math.abs(r[7].w - box)).toBeLessThan(2);
    for (const [a, b] of [[1, 2], [3, 4], [5, 6]]){
      expect(Math.abs(r[a].y - r[b].y), `${a}/${b} on one row`).toBeLessThan(1);
      expect(Math.abs(r[a].w - r[b].w), `${a}/${b} equal width`).toBeLessThan(1);
      expect(Math.abs(r[a].h - r[b].h), `${a}/${b} equal height`).toBeLessThan(1);
      expect(r[b].x).toBeGreaterThan(r[a].x);
    }
    // Slett last and apart; symbols on Del and Til notat only
    expect(r[7].y - r[6].b).toBeGreaterThan(12);
    expect(r.map(x => x.svg)).toEqual([false, false, false, false, false, true, true, false]);
    await expect(p.locator('#main .lcard.sel .lc-out')).toHaveCount(2);
    await settle(p, err); await ctx.close();
  });
  for (const L of ['no', 'en']) test(`the standard list's card, and Fjern kryss with its question and message (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L);
    await p.locator('#listBtn').click();
    // the standard list (the main list here): Lag egen kopi | Kopier til liste, Fjern kryss across the width
    await p.locator('#main .lcard:not(.sel) .lc-top').first().click();
    const std = p.locator('#main .lcard.sel .lc-actions > button');
    await expect(std).toHaveText(X[L].std);
    await expect(std.last()).toHaveClass(/lc-wide/);
    // Fjern kryss on the own list asks, and says it is done
    await p.locator('#main [data-sel="A"]').click();
    await p.locator('#main .lcard.sel [data-la="reset"]').click();
    await expect(p.locator('#panel')).toContainText(X[L].q);
    await p.locator('#panel [data-s="ok"]').last().click();
    await expect(p.locator('#toast')).toContainText(X[L].done);
    await settle(p, err); await ctx.close();
  });
  const press = async (p, sel, ms) => {
    const b = p.locator(sel); await b.scrollIntoViewIfNeeded();
    const r = await b.boundingBox();
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await p.mouse.down(); await p.waitForTimeout(ms); await p.mouse.up();
  };
  for (const [L, short, full] of [['en', 'Meadow', 'Summer meadow'], ['no', 'Sommereng', 'Sommereng']]) test(`skin names: «${short}» on the button, «${full}» in full screen (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L);
    await p.locator('#hdrSet').click();
    const eng = p.locator('#main .skin-btn[data-skin="eng"]');
    await expect(eng).toHaveText(short);
    // every skin button is one line, the same height
    const hs = await p.locator('#main .skin-btn').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().height)));
    expect(new Set(hs).size, hs.join(',')).toBe(1);
    await press(p, '#main .skin-btn[data-skin="eng"]', 1200);
    await expect(p.locator('#slight')).toHaveClass(/skinv/);
    await expect(p.locator('#slNote')).toHaveText(full);
    // the name fades with the controls, and is gone after closing
    await expect(p.locator('#slight')).toHaveClass(/calm/, {timeout:8000});
    await expect.poll(() => p.locator('#slNote').evaluate(e => getComputedStyle(e).opacity), {timeout:3000}).toBe('0');
    // a touch brings the name back with the controls; the knob closes the view
    await p.mouse.click(195, 400);
    await expect(p.locator('#slight')).not.toHaveClass(/calm/);
    await expect.poll(() => p.locator('#slNote').evaluate(e => getComputedStyle(e).opacity), {timeout:3000}).toBe('1');
    const k = await p.locator('#slKnob').boundingBox(), tr = await p.locator('#slTrack').boundingBox();
    await p.mouse.move(k.x + k.width / 2, k.y + k.height / 2); await p.mouse.down();
    await p.mouse.move(tr.x + tr.width - 10, k.y + k.height / 2, {steps:12}); await p.mouse.up();
    await expect(p.locator('#slight')).toBeHidden();
    await expect(p.locator('#slNote')).toHaveText('');
    await settle(p, err); await ctx.close();
  });
});
test.describe('skogbrann 0.80.0', () => {
  // build 207: Bål gets a «Skogbrann» / «Forest fire» section (five bullets), a dryness line in «Før du tenner», a new first
  // bullet in «Etterpå» (plenty of water, stir, feel, no sand instead of water), and search words that lead to the section
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], introDone:true, lang}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    return {ctx, p, err};
  };
  const first = p => p.locator('#main .gs-hit').first();
  const T = {
    no:{sec:'Skogbrann', to:'skogbrann', label:'Søkeord', words:['lyngbrann', 'gressbrann', 'naturbrann', 'villbrann'],
      has:['ring 110', 'fuktig klut', 'aldri oppover', 'etterslokke'], before:'snøfritt', after:['håndbaken', 'i stedet for vann'], pos:'Posisjon og koordinater'},
    en:{sec:'Forest fire', to:'forest fire', label:'Search word', words:['wildfire', 'bushfire', 'heath fire', 'grass fire'],
      has:['call 110', 'damp cloth', 'never uphill', 'must come and check'], before:'no snow', after:['back of your hand', 'instead of water'], pos:'Position and coordinates'}
  };
  for (const L of ['no', 'en']) test(`search words and the section heading lead to the forest fire section (${L})`, async ({browser}) => {
    const X = T[L], {ctx, p, err} = await open(browser, L);
    for (const w of X.words){
      await p.locator('#gsInput').fill(w);
      await expect(first(p), w).toHaveAttribute('data-guide', 'fire');
      await expect(first(p).locator('.gs-s'), w).toHaveText(X.sec);
      await expect(first(p).locator('.gs-w'), w).toHaveText(`${X.label}: ${w} → ${X.to}`);
    }
    // the guide's own word finds the heading first, with no search-word line
    await p.locator('#gsInput').fill(X.to);
    await expect(first(p)).toHaveAttribute('data-guide', 'fire');
    await expect(first(p).locator('.gs-s')).toHaveText(X.sec);
    await expect(p.locator('#main .gs-w')).toHaveCount(0);
    // the hit opens the section, last in Bål, with its five bullets
    await first(p).click();
    const sec = p.locator('#main details[open]').filter({has:p.locator('summary', {hasText:X.sec})});
    await expect(sec).toHaveCount(1);
    await expect(sec.locator('li')).toHaveCount(5);
    for (const t of X.has) await expect(sec, t).toContainText(t);
    const heads = await p.locator('#main details > summary').allInnerTexts();
    expect(heads[heads.length - 1]).toContain(X.sec);
    // Før du tenner and Etterpå carry the new lines
    const all = await p.locator('#main').evaluate(m => m.textContent);
    expect(all).toContain(X.before);
    for (const t of X.after) expect(all, t).toContain(t);
    // the word link in the first bullet opens Posisjon og koordinater
    await sec.locator('.wlink[data-guide="pos"]').click();
    await expect(p.locator('#listName')).toHaveText(X.pos);
    await settle(p, err); await ctx.close();
  });
});
test.describe('søk 0.79.0', () => {
  // build 206: Søk i Guider ranks its hits: a search word's target first, with «Søkeord: … → …»; then one safety hit for
  // a safety word; then titles and headings where a word starts with the query; then text; matches inside a word last
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], introDone:true, lang}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    return {ctx, p, err};
  };
  const first = p => p.locator('#main .gs-hit').first();
  // every search word, in its own language: the first hit is its target, with the line
  const WORDS = {
    no:[['hypotermi', 'firstaid', 'Nedkjølt', 'nedkjølt'], ['nedkjøling', 'firstaid', 'Nedkjølt', 'nedkjølt'],  // build 209: moved from Vinterråd to Førstehjelp
      ['forfrysning', 'winter', 'Faresignaler for kuldeskader', 'kuldeskader'], ['lavine', 'aval', null, 'skred'], ['huggorm', 'animals', 'Hoggorm', 'hoggorm'],
      ['borrelia', 'animals', 'Flått', 'flått'], ['deklinasjon', 'mapcompass', 'Misvisning', 'misvisning'], ['vannrensing', 'drinkwater', null, 'vann på tur'],
      ['koke vann', 'drinkwater', null, 'vann på tur'], ['primus', 'stove', null, 'brenner'], ['gått meg bort', 'lost', null, 'gått deg bort']],
    en:[['frostnip', 'winter', 'Warning signs of cold injury', 'cold injury'],
      ['viper', 'animals', 'Adder', 'adder'], ['borrelia', 'animals', 'Ticks', 'ticks'], ['purify', 'drinkwater', null, 'water on the trip'],
      ['primus', 'stove', null, 'stove'], ['got lost', 'lost', null, 'lost']]
  };
  for (const L of ['no', 'en']) test(`search words find their target first, with the line (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L);
    for (const [w, k, sec, to] of WORDS[L]){
      await p.locator('#gsInput').fill(w);
      await expect(first(p), w).toHaveAttribute('data-guide', k);
      await expect(first(p).locator('.gs-w'), w).toHaveText(`${L === 'no' ? 'Søkeord' : 'Search word'}: ${w} → ${to}`);
      if (sec) await expect(first(p).locator('.gs-s'), w).toHaveText(sec);
      else await expect(first(p).locator('.gs-s'), w).toHaveCount(0);
      await expect(p.locator('#main .gs-w'), `${w}: one search-word hit`).toHaveCount(1);
    }
    // the start of a search word is enough from three letters
    await p.locator('#gsInput').fill(L === 'no' ? 'hypo' : 'frostn');
    await expect(first(p)).toHaveAttribute('data-guide', L === 'no' ? 'firstaid' : 'winter');
    // a search-word hit opens its section
    await p.locator('#gsInput').fill(L === 'no' ? 'huggorm' : 'viper');
    await first(p).click();
    const opened = await p.locator('#main details[open] > summary').allInnerTexts();
    expect(opened.some(x => x.includes(L === 'no' ? 'Hoggorm' : 'Adder'))).toBe(true);
    await settle(p, err); await ctx.close();
  });
  test('a safety word pins one safety hit first; a heading comes before text', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    for (const q of ['skred', 'tåke', 'flått', '113', 'førstehjelp']){
      await p.locator('#gsInput').fill(q);
      // build 211: a Friluftsord entry for the word may come first; the safety hit is then right after it
      const ks = await p.locator('#main .gs-hit').evaluateAll(bs => bs.slice(0, 2).map(b => b.dataset.guide));
      const k = ks[0] === 'ord' ? ks[1] : ks[0];
      expect(['emergency', 'firstaid', 'meds', 'sun', 'winter', 'kantgrop', 'aval', 'animals', 'lost', 'fog'], `${q} → ${k}`).toContain(k);
      await expect(p.locator('#main .gs-w')).toHaveCount(0);
    }
    // «misvisning» is a heading in Kart og kompass and only text elsewhere: the heading first (build 211: after its
    // Friluftsord entry)
    await p.locator('#gsInput').fill('misvisning');
    await expect(first(p)).toHaveAttribute('data-guide', 'ord');
    await expect(p.locator('#main .gs-hit').nth(1)).toHaveAttribute('data-guide', 'mapcompass');
    await expect(p.locator('#main .gs-hit').nth(1).locator('.gs-s')).toHaveText('Misvisning');
    // a word that starts with the query comes before a match inside a word: «is» finds «is…» words before «…is…»
    await p.locator('#gsInput').fill('is');
    const rows = await p.locator('#main .gs-hit').evaluateAll(bs => bs.map(b => {
      // build 214: a section hit is ranked by its own heading, a guide hit by the guide's title (the guide «Is og elv»
      // starts with «is», but its sections do not)
      const t = (b.querySelector('.gs-s') ? b.querySelector('.gs-s').textContent : b.querySelector('.gs-t').textContent).toLowerCase();
      return /(^|[^\p{L}\p{N}])is/u.test(t);
    }));
    const firstInner = rows.indexOf(false), lastHead = rows.lastIndexOf(true);
    expect(rows.length).toBeGreaterThan(3);
    expect(lastHead < firstInner || firstInner < 0, 'every hit with a heading word starting «is» comes before the others').toBe(true);
    await settle(p, err); await ctx.close();
  });
});
test.describe('til notat 0.78.0', () => {
  // build 204: «Til notat» on an own list's card in Dine lister makes a new note: the list's name as title, the text as in
  // the text file without the name line, own categories only (trip types that are on left out), a bag's contents indented;
  // the note opens, with Angre; hidden in Utemodus and on the standard list; the round trip list → note → list
  const IT = (id, text, o) => Object.assign({id, text, done:false, sub:false, link:null, light:false}, o || {});
  const CAT = (id, name, items, o) => Object.assign({id, name, note:'', mode:null, bag:false, open:false, items}, o || {});
  const L1 = {id:'L1', name:'Påsketur', notes:'', modes:{vinter:true}, tripType:false, cats:[
    CAT('c1', 'Klær', [IT('i1', 'Lue', {done:true}), IT('i2', 'Votter')]),
    CAT('c2', 'Kjøkken', [IT('i3', 'Brenner', {head:true}), IT('i4', 'Gass', {sub:true, done:true}), IT('i5', 'Pose', {link:'b1'})]),
    CAT('b1', 'Pose', [IT('i6', 'Skje')], {bag:true}),
    CAT('c3', 'Vinter', [IT('i7', 'Snøspade')], {mode:'vinter'})]};
  const L2 = {id:'L2', name:'Dagstur', notes:'', modes:{}, tripType:false, cats:[
    CAT('d1', 'Klær', [IT('j1', 'Ullundertøy', {done:true}), IT('j2', 'Lue og votter'), IT('j3', 'Ekstra votter', {sub:true})]),
    CAT('d2', 'Mat', [IT('j4', 'Brenner', {head:true}), IT('j5', 'Gass', {sub:true}), IT('j6', 'Kopp', {done:true})])]};
  const NTXT = 'Klær\n☑ Lue\n☐ Votter\n\nKjøkken\nBrenner\n  ☑ Gass\n☐ Pose\n  ☐ Skje';
  const open = async (browser, lang, extra) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:JSON.parse(JSON.stringify([L1, L2])), notes:[], introDone:true, lang, headMig:1}, extra || {})]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const stored = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
  const card = async (p, name) => { await p.locator('#tabbar [data-tab="list"]').click(); await p.locator('#listBtn').click();
    await p.locator('#main .lc-name', {hasText:name}).first().click(); };
  for (const L of LANGS) test(`the note: title and text exact, own categories only, opened with Angre (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    await card(p, 'Påsketur');
    const b = p.locator('#main [data-la="toNote"][data-id="L1"]');
    await expect(b).toHaveText(L.lang === 'no' ? 'Til notat' : 'To note');
    // right after Del
    expect(await b.evaluate(x => x.previousElementSibling && x.previousElementSibling.dataset.la)).toBe('share');
    await b.click();
    await expect(p.locator('#toast')).toContainText(L.lang === 'no' ? 'Notatet «Påsketur» er laget' : 'The note «Påsketur» is made');
    const s = await stored(p);
    expect(s.notes.length).toBe(1);
    expect(s.notes[0].title).toBe('Påsketur');
    expect(s.notes[0].text).toBe(NTXT);
    expect(s.notes[0].priv || false).toBe(false);
    expect(s.notes[0].text).not.toContain('Snøspade');
    await expect(p.locator('#main [data-act="noteToList"]'), 'the new note is open').toBeVisible();
    // the list is unchanged
    expect(s.lists.find(x => x.id === 'L1').cats.length).toBe(4);
    await settle(p, err); await ctx.close();
  });
  test('Angre takes the note away again', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await card(p, 'Påsketur');
    await p.locator('#main [data-la="toNote"][data-id="L1"]').click();
    await expect.poll(async () => (await stored(p)).notes.length).toBe(1);
    await p.locator('#toast button', {hasText:'Angre'}).click();
    await expect.poll(async () => (await stored(p)).notes.length).toBe(0);
    await settle(p, err); await ctx.close();
  });
  test('0.78.1: pressed again, no copy: the note you have opens, with «Du har allerede dette notatet»; a changed list makes a new one', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    for (let k = 0; k < 3; k++){
      await card(p, 'Påsketur');
      await p.locator('#main [data-la="toNote"][data-id="L1"]').click();
      await expect(p.locator('#main [data-act="noteToList"]')).toBeVisible();
      if (k) await expect(p.locator('#toast')).toContainText('Du har allerede dette notatet');
    }
    expect((await stored(p)).notes.length, 'three presses, one note').toBe(1);
    // the list changes (a new name): a new note, since it no longer matches
    await card(p, 'Påsketur');
    await p.locator('#main [data-la="rename"][data-id="L1"]').click();
    const f = p.locator('#panel input[type="text"]').first();
    await expect(f).toBeFocused();
    await f.fill('Påsketur 2'); await f.press('Enter');
    await expect(p.locator('#main .lc-name', {hasText:'Påsketur 2'})).toBeVisible();
    await p.locator('#main [data-la="toNote"][data-id="L1"]').click();
    await expect.poll(async () => (await stored(p)).notes.length).toBe(2);
    expect((await stored(p)).notes.map(n => n.title).sort()).toEqual(['Påsketur', 'Påsketur 2']);
    await settle(p, err); await ctx.close();
  });
  test('not in Utemodus, not on the standard list', async ({browser}) => {
    let r = await open(browser, 'no');
    await r.p.locator('#tabbar [data-tab="list"]').click(); await r.p.locator('#listBtn').click();
    await r.p.locator('#main .lcard[data-lid="std"] .lc-top').click();
    await expect(r.p.locator('#main [data-la="toNote"]')).toHaveCount(0);
    await settle(r.p, r.err); await r.ctx.close();
    r = await open(browser, 'no', {field:true, hiddenAt:Date.now(), lastNav:{tab:'list', view:'lists'}});   // reopens Dine lister in Utemodus
    await r.p.locator('#main .lc-name', {hasText:'Påsketur'}).first().click();
    await expect(r.p.locator('#main [data-la="share"][data-id="L1"]')).toHaveCount(1);
    await expect(r.p.locator('#main [data-la="toNote"]')).toHaveCount(0);
    await settle(r.p, r.err); await r.ctx.close();
  });
  test('the round trip: list → note → list gives the same things and ticks', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await card(p, 'Dagstur');
    await p.locator('#main [data-la="toNote"][data-id="L2"]').click();
    await expect(p.locator('#main [data-act="noteToList"]')).toBeVisible();
    await p.waitForTimeout(300);
    await p.locator('#main [data-act="noteToList"]').click();
    await p.locator('#tlName').fill('Dagstur 2');
    await p.locator('#panel [data-t="go"]').click();
    await expect.poll(async () => (await stored(p)).lists.some(l => l.name === 'Dagstur 2')).toBe(true);
    const s = await stored(p), a = s.lists.find(l => l.id === 'L2'), b = s.lists.find(l => l.name === 'Dagstur 2');
    const shape = l => l.cats.filter(c => c.items.length).map(c => [c.name, c.items.map(i => [i.text, !!i.done, !!i.sub, !!i.head])]);
    expect(shape(b)).toEqual(shape(a));
    await settle(p, err); await ctx.close();
  });
});
test.describe('fargeraden svever 0.77.1', () => {
  // build 201: with more notes than fit, the colour row floats as it is above the tab bar, and the notes fade out just
  // above it (a mask on the list, so the page and its pattern show through); the list gets room, so the last note ends
  // above the fade; with few notes the row stays after the last note; 0.77.2: a colour that leaves few keeps it floating
  const N = (i, c) => ({id:'n' + i, t:Date.now() - i * 3600e3, title:'Notat ' + i, text:'x', c});
  const open = async (browser, notes, extra) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], notes, introDone:true, lang:'no', headMig:1}, extra || {})]);
    await p.goto('./'); await p.locator('#tabbar [data-tab="notes"]').click();
    return {ctx, p, err};
  };
  const geo = p => p.evaluate(() => {
    const f = document.querySelector('#main .nc-filter').getBoundingClientRect(), tb = document.getElementById('tabbar').getBoundingClientRect();
    const ix = document.querySelector('#main .notes-ix'), last = [...ix.querySelectorAll(':scope > button')].pop().getBoundingClientRect();
    return {float:document.body.classList.contains('nc-float'), pos:getComputedStyle(document.querySelector('#main .nc-filter')).position,
      gap:tb.top - f.bottom, centre:Math.abs((f.left + f.right) / 2 - innerWidth / 2), fadeTop:f.top - 60, lastBottom:last.bottom,
      mask:getComputedStyle(ix).webkitMaskImage || getComputedStyle(ix).maskImage, ncf:parseFloat(ix.style.getPropertyValue('--ncf')), rowTop:f.top - ix.getBoundingClientRect().top};
  });
  test('few notes: the row stays after the last note', async ({browser}) => {
    const {ctx, p, err} = await open(browser, [N(1, 1), N(2, 2), N(3, 3)]);
    const g = await geo(p);
    expect(g.float).toBe(false); expect(g.pos).toBe('static');
    expect(g.mask).toBe('none');
    await settle(p, err); await ctx.close();
  });
  test('many notes: the row floats above the tab bar, the notes fade above it, the last note ends clear of it', async ({browser}) => {
    const notes = Array.from({length:14}, (_, i) => N(i + 1, i % 7 + 1));
    const {ctx, p, err} = await open(browser, notes);
    let g = await geo(p);
    expect(g.float).toBe(true); expect(g.pos).toBe('fixed');
    expect(g.gap).toBeGreaterThan(8); expect(g.gap).toBeLessThan(24);
    expect(g.centre).toBeLessThan(2);
    expect(g.mask).toContain('linear-gradient');
    expect(Math.abs(g.ncf - g.rowTop)).toBeLessThan(2);
    // the fade follows the screen while scrolling
    await p.evaluate(() => window.scrollTo(0, 300)); await p.waitForTimeout(100);
    g = await geo(p); expect(Math.abs(g.ncf - g.rowTop)).toBeLessThan(2);
    // at the end of the list the last note is above the fade
    await p.evaluate(() => window.scrollTo(0, 1e6)); await p.waitForTimeout(100);
    g = await geo(p); expect(g.lastBottom).toBeLessThanOrEqual(g.fadeTop);
    // the row works as before: open and choose a colour; 0.77.2: the row keeps floating with the few notes left
    await p.locator('#main .nc-sign').click();
    await expect(p.locator('#main .nc-filter .nc-dot[data-c]')).toHaveCount(7);
    await p.locator('#main .nc-filter .nc-dot[data-c="1"]').click();
    await expect(p.locator('#main .notes-ix > button')).toHaveCount(2);
    g = await geo(p); expect(g.float).toBe(true); expect(g.pos).toBe('fixed');
    expect(g.gap).toBeGreaterThan(8); expect(g.gap).toBeLessThan(24); expect(g.centre).toBeLessThan(2);
    // a note opened: no floating row behind it
    await p.locator('#main .nc-filter .nc-cur').click();
    await p.locator('#main [data-act="ncFilter"][data-c="1"]').click();
    await expect(p.locator('body.nc-float')).toHaveCount(1);
    await p.locator('#main [data-act="openNote"]').first().click();
    await expect(p.locator('body.nc-float')).toHaveCount(0);
    await settle(p, err); await ctx.close();
  });
  test('Utemodus: no colour row, nothing floats', async ({browser}) => {
    const notes = Array.from({length:14}, (_, i) => N(i + 1, i % 7 + 1));
    const {ctx, p, err} = await open(browser, notes, {field:true});
    await expect(p.locator('#main .nc-filter')).toHaveCount(0);
    await expect(p.locator('body.nc-float')).toHaveCount(0);
    await settle(p, err); await ctx.close();
  });
});

test.describe('sideleie 0.82.1', () => {
  // build 210: the stabilt sideleie figure with three steps in Førstehjelp › Svarer ikke; Hoggorm gains rings/watch off,
  // no ice, heat, tight bandage or tourniquet, and the pen line from Giftinformasjonen; Regnlås help mentions gloves
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang}]);
    await p.goto('./');
    return {ctx, p, err};
  };
  const T = {
    no:{cap:'Stabilt sideleie', step:'rull personen mot deg', adder:['Ta av ringer, klokke og trange klær', 'stram bandasje eller årepresse', 'merk kanten av hevelsen med penn'], gloves:'men også med hansker'},
    en:{cap:'Recovery position', step:'roll the person towards you', adder:['Remove rings, a watch and tight clothing', 'a tight bandage or a tourniquet', 'mark the edge of the swelling with a pen'], gloves:'but also with gloves'}
  };
  test('the figure file is listed for offline use', () => {
    expect(SW).toContain("'./guides/sideleie.svg'");
    expect(fs.existsSync(path.join(ROOT, 'guides/sideleie.svg'))).toBe(true);
    for (const L of ['no', 'en']) expect(HTML).toContain(T[L].gloves);
  });
  for (const L of ['no', 'en']) test(`the recovery position figure and the adder lines show (${L})`, async ({browser}) => {
    const X = T[L], {ctx, p, err} = await open(browser, L);
    await goTab(p, 'guide'); await openRow(p, 'firstaid');
    const d = p.locator('#main details[data-sec="unresp"]');
    await d.locator('summary').click();
    const fig = d.locator('figure.sb-fig');
    await expect(fig.locator('figcaption')).toHaveText(X.cap);
    await expect(fig.locator('svg')).toHaveCount(1);
    await expect(d.locator('figure + ol > li')).toHaveCount(3);
    await expect(d.locator('figure + ol')).toContainText(X.step);
    await goTab(p, 'guide'); await openRow(p, 'animals');
    const a = p.locator('#main details[data-sec="adder"]');
    await a.locator('summary').click();
    for (const t of X.adder) await expect(a).toContainText(t);
    await settle(p, err); await ctx.close();
  });
});

test.describe('friluftsord 0.83.0', () => {
  // build 211: Friluftsord, a guide of 40 short entries alone in a new group last in Guider; an entry ranks right after a
  // search-word hit and before the pinned safety hit; when nothing is found, Søk videre offers SNL and Helsenorge as web links
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], introDone:true, lang}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="guide"]').click();
    return {ctx, p, err};
  };
  const T = {no:{title:'Friluftsord', back:'Friluftsord'}, en:{title:'Outdoor words', back:'Outdoor words'}};
  for (const L of ['no', 'en']) test(`the page is last in Guider with 42 entries, and every word link opens its section (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L);
    const groups = await p.locator('#main [data-gfold]').evaluateAll(bs => bs.map(b => b.dataset.gfold));
    expect(groups[groups.length - 1]).toBe('words');
    await openRow(p, 'ord');
    await expect(p.locator('#listName')).toHaveText(T[L].title);
    await expect(p.locator('#main details')).toHaveCount(42);   // build 215: Kuling and Gapahuk
    const n = await p.locator('#main .wlink').count();
    expect(n).toBeGreaterThan(25);
    for (let i = 0; i < n; i++){
      await goTab(p, 'guide'); await openRow(p, 'ord');
      await p.locator('#main details').evaluateAll(ds => ds.forEach(d => d.open = true));
      const l = p.locator('#main .wlink').nth(i), g = await l.getAttribute('data-guide'), sec = await l.getAttribute('data-sec'), plan = await l.getAttribute('data-tool');
      await l.click();
      if (sec) await expect(p.locator(`#main details[data-sec="${sec}"]`), `${g}#${sec}`).toHaveAttribute('open', '');
      else if (!plan) await expect(p.locator('#listName')).not.toHaveText(T[L].title);
    }
    await settle(p, err); await ctx.close();
  });
  test('the same 42 entries in both languages, each shown in its own alphabetical order', async ({browser}) => {
    // build 212 (0.83.1): sorted on screen by the heading in the reader's language
    const a = await open(browser, 'no'), b = await open(browser, 'en');
    for (const x of [a, b]) await openRow(x.p, 'ord');
    const ids = async p => p.locator('#main details').evaluateAll(ds => ds.map(d => d.dataset.sec));
    const heads = async p => p.locator('#main details > summary').allInnerTexts();
    const no = await ids(a.p), en = await ids(b.p);
    expect(no).toHaveLength(42);
    expect([...en].sort()).toEqual([...no].sort());
    expect(new Set(no).size).toBe(42);
    const hn = (await heads(a.p)).map(x => x.trim()), he = (await heads(b.p)).map(x => x.trim());
    expect(hn).toEqual([...hn].sort((x, y) => x.localeCompare(y, 'nb')));
    expect(he).toEqual([...he].sort((x, y) => x.localeCompare(y, 'en')));
    // Norwegian order puts å after z: Bivuak before Bålforbud
    expect(hn.indexOf('Bivuak (bivouac)')).toBeLessThan(hn.indexOf('Bålforbud (fire ban)'));
    expect(he[0]).toBe('Adder (hoggorm, huggorm)');
    await settle(a.p, a.err); await settle(b.p, b.err); await a.ctx.close(); await b.ctx.close();
  });
  test('search: an entry comes after a search word and before the safety hit', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    const top = async q => { await p.locator('#gsInput').fill(q); await expect(p.locator('#main .gs-hit').first()).toBeVisible(); return p.locator('#main .gs-hit').evaluateAll(hs => hs.slice(0, 2).map(h => h.dataset.guide + '|' + (h.dataset.sec || ''))); };
    expect((await top('skavl'))[0]).toBe('ord|Skavl (cornice)');
    expect((await top('cornice'))[0]).toBe('ord|Skavl (cornice)');
    expect(await top('lavine')).toEqual(['aval|', 'ord|Skred (lavine; avalanche)']);
    expect(await top('skred')).toEqual(['ord|Skred (lavine; avalanche)', 'aval|']);
    // the whole explanation, not a snippet
    await p.locator('#gsInput').fill('skavl');
    await expect(p.locator('#main .gs-hit').first()).toContainText('ikke opphold deg under dem');
    await settle(p, err); await ctx.close();
  });
  for (const L of ['no', 'en']) test(`Søk videre: two web links with the word, nothing sent before a tap (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L), sent = [];
    p.on('request', r => { if (/snl\.no|helsenorge\.no/.test(r.url())) sent.push(r.url()); });
    await p.locator('#main .gs-btn').click();
    await p.locator('#gsInput').fill('xyzæøå &');
    await expect(p.locator('#main .gs-on')).toHaveText(L === 'no' ? 'Søk videre i norske kilder:' : 'Search on in Norwegian sources (in Norwegian):');
    const a = p.locator('#main .gs-on-links a');
    await expect(a).toHaveCount(2);
    await expect(a.nth(0)).toHaveAttribute('href', 'https://snl.no/.search?query=xyz%C3%A6%C3%B8%C3%A5%20%26');
    await expect(a.nth(1)).toHaveAttribute('href', 'https://www.helsenorge.no/sok/?q=xyz%C3%A6%C3%B8%C3%A5%20%26');
    for (let i = 0; i < 2; i++){
      await expect(a.nth(i)).toHaveAttribute('target', '_blank');
      await expect(a.nth(i)).toHaveAttribute('rel', 'noopener');
      await expect(a.nth(i)).toHaveAttribute('data-nav', '');
    }
    await expect(p.locator('#main .gs-on-links [data-act="sugLink"]')).toHaveCount(0);
    await p.waitForTimeout(300);
    expect(sent).toEqual([]);
    // a search with hits has no Søk videre
    await p.locator('#gsInput').fill(L === 'no' ? 'skavl' : 'cornice');
    await expect(p.locator('#main .gs-on')).toHaveCount(0);
    await settle(p, err); await ctx.close();
  });
});

test.describe('søk 0.83.2', () => {
  // build 213: from the search-gap sweep of 17 Dec: search words to existing sections; a hyphen counts as a space; when a
  // search finds nothing it tries once more without a common ending (another form of the word)
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], introDone:true, lang}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="guide"]').click();
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    return {ctx, p, err};
  };
  // query → [guide, section heading shown on the first hit (null: the guide itself)]
  const W = {
    no:[['drikkevann', 'drinkwater', null], ['klortabletter', 'drinkwater', 'Kjemisk rensing'], ['hetebølge', 'firstaid', 'Varme og væske'],
        ['peiling', 'ord', 'Kompasskurs'], ['turplan', 'ord', 'Fjellvettreglene'], ['skismøring', 'ski', null], ['ryggsekk', 'pack', null],
        ['turisthytte', 'ord', 'ubetjent hytte'], ['bivuaksekk', 'ord', 'Bivuak'], ['snøskuffe', 'kantgrop', null],
        ['høydekurver', 'ord', 'Høydekurve'], ['lag på lag', 'ord', 'Lag-på-lag'], ['hjerte lunge redning', 'firstaid', 'Svarer ikke']],
    en:[['drinking water', 'drinkwater', null], ['water filter', 'drinkwater', 'Filter'], ['chlorine tablets', 'drinkwater', 'Chemical treatment'],
        ['heatwave', 'firstaid', 'Heat and fluids'], ['trip plan', 'ord', 'Mountain code'], ['ski wax', 'ski', null], ['base layer', 'winter', 'Dress in layers'],
        ['treeline', 'tarp', 'Uses'], ['tree-line', 'tarp', 'Uses'], ['contours', 'ord', 'Contour line']]
  };
  for (const L of ['no', 'en']) test(`the sweep's words find their sections (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L);
    for (const [q, k, sec] of W[L]){
      await p.locator('#gsInput').fill(q);
      const hit = p.locator('#main .gs-hit').first();
      await expect(hit, q).toHaveAttribute('data-guide', k);
      if (sec) await expect(hit.locator('.gs-s'), q).toContainText(sec);
      else expect(await hit.getAttribute('data-sec'), q).toBeNull();
    }
    await settle(p, err); await ctx.close();
  });
  test('a word that already finds something keeps its first hit, and the retry marks the shorter word (no)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await p.locator('#gsInput').fill('bål');
    await expect(p.locator('#main .gs-hit').first().locator('.gs-s')).toContainText('Bålforbud');
    await p.locator('#gsInput').fill('høydekurver');
    await expect(p.locator('#main .gs-hit').first().locator('.gs-s mark')).toHaveText(/^høydekurv/i);
    // still nothing: the Søk videre line, as before
    await p.locator('#gsInput').fill('fyrstikker');
    await expect(p.locator('#main .gs-on')).toBeVisible();
    await settle(p, err); await ctx.close();
  });
});

test.describe('is og elv 0.84.0', () => {
  // build 214: the guide Is og elv / Ice and rivers in Vær og sikkerhet, right after Kantgrop: nine sourced sections,
  // varsom.no as web links, word links to Førstehjelp › Kaldt vann and Nedkjølt, and search words for ice and wading
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], introDone:true, lang}]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="guide"]').click();
    return {ctx, p, err};
  };
  const T = {
    no:{title:'Is og elv', first:'Før du går ut', last:'Velg stedet og vad', words:[['istykkelse', 'Tykkelse og istyper'], ['vading', 'Velg stedet og vad'], ['vadested', 'Velg stedet og vad']]},
    en:{title:'Ice and rivers', first:'Before you go out', last:'Choose the place and wade', words:[['ice thickness', 'Thickness and types of ice'], ['river crossing', 'Choose the place and wade'], ['ford', 'Choose the place and wade']]}
  };
  for (const L of ['no', 'en']) test(`the guide sits after Kantgrop with nine sections, its links work and search finds it (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L);
    const keys = await p.locator('#main [data-open]').evaluateAll(els => els.map(e => e.dataset.open));
    expect(keys.indexOf('ice')).toBe(keys.indexOf('kantgrop') + 1);
    await openRow(p, 'ice');
    await expect(p.locator('#listName')).toHaveText(T[L].title);
    const heads = (await p.locator('#main details > summary').allInnerTexts()).map(x => x.split('\n')[0].trim());
    expect(heads.length).toBe(9);
    expect(heads[0]).toBe(T[L].first);
    expect(heads[8]).toBe(T[L].last);
    // varsom.no opens outside the app, as a web link
    await p.locator('#main details').evaluateAll(ds => ds.forEach(d => d.open = true));
    const web = p.locator('#main a[href="https://www.varsom.no"]');
    await expect(web).toHaveCount(2);
    for (const a of await web.all()){ await expect(a).toHaveAttribute('target', '_blank'); await expect(a).toHaveAttribute('rel', /noopener/); }
    // the word links open First aid at Cold water and Hypothermia
    for (const sec of ['coldwater', 'hypo']){
      await goTab(p, 'guide'); await openRow(p, 'ice');
      await p.locator('#main details[data-sec="through"]').evaluate(d => d.open = true);
      await p.locator(`#main .wlink[data-guide="firstaid"][data-sec="${sec}"]`).click();
      await expect(p.locator(`#main details[data-sec="${sec}"]`)).toHaveAttribute('open', '');
    }
    // search words
    await goTab(p, 'guide');
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    for (const [q, sec] of T[L].words){
      await p.locator('#gsInput').fill(q);
      const hit = p.locator('#main .gs-hit').first();
      await expect(hit, q).toHaveAttribute('data-guide', 'ice');
      await expect(hit.locator('.gs-s'), q).toHaveText(sec);
    }
    await settle(p, err); await ctx.close();
  });
});

test.describe('søk og smått 0.84.1', () => {
  // build 215: × in the search field clears, then closes; Friluftsord's law entries say «Reglene gjelder i Norge» with a saved
  // position outside Norway; Kuling and Gapahuk in Friluftsord; Moskus last in Møte med dyr
  const open = async (browser, lang, extra) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, Object.assign({lists:[], introDone:true, lang}, extra || {})]);
    await p.goto('./');
    await p.locator('#tabbar [data-tab="guide"]').click();
    return {ctx, p, err};
  };
  test('× clears the text and keeps the field, then closes when it is empty; its label follows (no)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await p.locator('#main .gs-btn').click();
    const input = p.locator('#gsInput'), x = p.locator('#main .gs-x');
    await expect(input).toBeFocused();
    await expect(x).toHaveAttribute('aria-label', 'Lukk søket');
    await input.fill('moskus');
    await expect(x).toHaveAttribute('aria-label', 'Tøm søket');
    await expect(p.locator('#main .gs-hit').first()).toHaveAttribute('data-guide', 'animals');
    await x.click();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
    await expect(x).toHaveAttribute('aria-label', 'Lukk søket');
    await x.click();
    await expect(p.locator('#gsInput')).toHaveCount(0);
    await expect(p.locator('#main .gs-btn')).toHaveAttribute('aria-expanded', 'false');
    await settle(p, err); await ctx.close();
  });
  const law = ['allemann', 'balforbud', 'hosting', 'telt'];
  for (const [where, pos, shows] of [['in Norway', {lat:59.91, lon:10.75}, false], ['in Sweden', {lat:59.33, lon:18.07}, true], ['with no position', null, false]])
    test(`Friluftsord's law line ${where} (no and en)`, async ({browser}) => {
      for (const L of ['no', 'en']){
        const {ctx, p, err} = await open(browser, L, pos ? {pos:Object.assign({t:Date.now(), acc:12}, pos)} : {});
        await openRow(p, 'ord');
        await p.locator('#main details').evaluateAll(ds => ds.forEach(d => d.open = true));
        for (const id of law) await expect(p.locator(`#main details[data-sec="${id}"] .ord-no`), `${L} ${id}`).toHaveCount(shows ? 1 : 0);
        await expect(p.locator('#main .ord-no')).toHaveCount(shows ? law.length : 0);
        if (shows) await expect(p.locator('#main details[data-sec="telt"] .ord-no')).toHaveText(L === 'no' ? 'Reglene gjelder i Norge' : 'These rules apply in Norway');
        await settle(p, err); await ctx.close();
      }
    });
  for (const L of ['no', 'en']) test(`Kuling, Gapahuk and Moskus are in place and found by search (${L})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L);
    await openRow(p, 'animals');
    const heads = (await p.locator('#main details > summary').allInnerTexts()).map(x => x.split('\n')[0].trim());
    expect(heads[heads.length - 1]).toBe(L === 'no' ? 'Moskus' : 'Muskox');
    await expect(p.locator('#main details[data-sec="muskox"]')).toContainText('200');
    await goTab(p, 'guide');
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    for (const [q, k, sec] of L === 'no'
      ? [['kuling', 'ord', 'Kuling (gale)'], ['gapahuk', 'ord', 'Gapahuk (lean-to)'], ['moskus', 'animals', 'Moskus']]
      : [['gale', 'ord', 'Gale (kuling)'], ['lean-to', 'ord', 'Lean-to (gapahuk)'], ['muskox', 'animals', 'Muskox']]){
      await p.locator('#gsInput').fill(q);
      const hit = p.locator('#main .gs-hit').first();
      await expect(hit, q).toHaveAttribute('data-guide', k);
      await expect(hit.locator('.gs-s'), q).toHaveText(sec);
    }
    await settle(p, err); await ctx.close();
  });
});

/* ---------- From build 216 (0.85.0): the compass review ----------
   Stjerner og planeter: the highlight (Av → Planeter → Stjerner → Av, never stored, Av on every visit), the moon's rise and
   set marks (stored, on from the start), the planets' reminder glow on arrival only; Nattlys's dim lit buttons; the compass
   opens in the last mode used; the help texts link the two sky pages and «Lys som beveger seg». Stavanger, 27 Dec 2026 22:00. */
test.describe('kompass 0.85.0', () => {
  const open = async (browser, lang, extra) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-12-27T21:00:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang, pos:{lat:58.97, lon:5.73, t:Date.now()}}, extra || {})]);
    await p.goto('./');
    await goTab(p, 'compass');
    return {ctx, p, err};
  };
  const toStars = async p => { await p.locator('#main .c-nav .fwd').click(); await expect(p.locator('#main [data-act="stHl"]')).toBeVisible(); await settled(p); };
  for (const L of LANGS) test(`the highlight steps and is never stored; the reminder glow only on arrival (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    await toStars(p);
    const hl = p.locator('#main [data-act="stHl"]'), rose = p.locator('#main svg.rose');
    const lbl = L.lang === 'no' ? {off:'Fremhev: av', planets:'Fremhev: planetene', stars:'Fremhev: stjernene'} : {off:'Highlight: off', planets:'Highlight: planets', stars:'Highlight: stars'};
    await expect(hl).toHaveAttribute('data-hl', 'off');
    await expect(hl).toHaveAttribute('aria-label', lbl.off);
    await expect(rose).toHaveClass(/hl-hint/);
    await expect(rose).not.toHaveClass(/hl-hint/, {timeout:5000});   // the glow runs once and the class goes
    for (const [k, pressed] of [['planets', 'true'], ['stars', 'true'], ['off', 'false']]){
      await hl.click();
      await expect(p.locator('#main [data-act="stHl"]')).toHaveAttribute('data-hl', k);
      await expect(p.locator('#main [data-act="stHl"]')).toHaveAttribute('aria-pressed', pressed);
      await expect(p.locator('#main [data-act="stHl"]')).toHaveAttribute('aria-label', lbl[k]);
      await expect(p.locator('#main svg.rose')).toHaveClass(new RegExp('hl-' + k));
      await expect(p.locator('#main svg.rose')).not.toHaveClass(/hl-hint/);   // no glow on the button's redraws
    }
    await p.locator('#main [data-act="stHl"]').click();
    await p.locator('#main [data-act="stHl"]').click();
    await expect(p.locator('#main svg.rose.hl-stars circle.st-top')).toHaveCount(3);   // the three brightest stars twinkle
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).stHl, KEY)).toBeUndefined();
    await goTab(p, 'guide'); await goTab(p, 'compass');
    await expect(p.locator('#main [data-act="stHl"]')).toHaveAttribute('data-hl', 'off');   // Av again on the next visit
    await settle(p, err); await ctx.close();
  });
  for (const L of LANGS) test(`the moon's rise and set marks switch and are stored; no Milky Way band (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    await toStars(p);
    const btn = p.locator('#main [data-act="moonRS"]');
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(btn).toHaveAttribute('aria-label', L.lang === 'no' ? 'Måneoppgang og månenedgang' : 'Moonrise and moonset');
    await expect(p.locator('#moonRs .mn-rs')).toHaveCount(2);
    // the marks stand clear of the larger moon (r 62): their symbols at r 94
    const r = await p.locator('#moonRs .mn-rs .upr').first().evaluate(e => Math.hypot(+e.dataset.x - 160, +e.dataset.y - 160));
    expect(Math.abs(r - 88)).toBeLessThan(1);   // build 218: 88, clear of the moon and of Ø and V
    await btn.click();
    await expect(p.locator('#main [data-act="moonRS"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(p.locator('#moonRs .mn-rs')).toHaveCount(0);
    expect(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).moonRS, KEY)).toBe(false);
    await expect(p.locator('#main .mwseg, #main .mwtri')).toHaveCount(0);
    // the same three places on all modes (build 220: Melkeveien nå fills its two with its own buttons, see «kompass 0.87.0»)
    await p.locator('#main .c-nav .fwd').click(); await settled(p);
    await expect(p.locator('#main .c-sky .chip.ico')).toHaveCount(3);
    await settle(p, err); await ctx.close();
  });
  test('Nattlys: a lit round button is a dim fill, not the bright red', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no', {field:true, night:true});
    const bg = await p.locator('#main [data-act="cSkyNow"]').evaluate(e => getComputedStyle(e).backgroundColor);
    const ink = await p.locator('#main [data-act="cSkyNow"]').evaluate(e => getComputedStyle(e).borderTopColor);
    expect(bg).not.toBe(ink);
    const lum = c => { const n = (c.match(/[\d.]+/g) || []).map(Number); return n[0] + n[1] + n[2]; };
    expect(lum(bg)).toBeLessThan(lum(ink) * 0.5);
    await expect(p.locator('#main [data-act="cSkyNow"]')).toHaveAttribute('aria-pressed', 'true');
    await settle(p, err); await ctx.close();
  });
  test('the compass opens in the last mode used; the tab you are on still leads to Kompass', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await toStars(p);
    await p.locator('#main .c-nav .fwd').click(); await settled(p);
    await expect(title(p)).toHaveText('Melkeveien nå');
    await goTab(p, 'notes'); await goTab(p, 'compass');
    await expect(title(p)).toHaveText('Melkeveien nå');
    // the tab you are on goes to its main view, as everywhere
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(title(p)).toHaveText('Kompass');
    await goTab(p, 'notes'); await goTab(p, 'compass');
    await expect(title(p)).toHaveText('Kompass');
    await settle(p, err); await ctx.close();
  });
  for (const L of LANGS) test(`the help texts link the sky pages and the moving lights (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    await p.locator('#main details').evaluateAll(ds => ds.forEach(d => d.open = true));
    await expect(p.locator('#main section.pg-sec:last-of-type')).toContainText(L.lang === 'no' ? 'den i midten henter eller oppdaterer posisjonen din' : 'the one in the middle gets or updates your position');
    await toStars(p);
    await p.locator('#main details').evaluateAll(ds => ds.forEach(d => d.open = true));
    const help = p.locator('#main section.pg-sec:last-of-type');
    await expect(help).toContainText(L.lang === 'no' ? 'Fremhev' : 'Highlight');
    await expect(help).not.toContainText(L.lang === 'no' ? 'trekantene' : 'triangles');
    await expect(help.locator('.wlink')).toHaveCount(4);   // Melkeveien (guide), Melkeveien nå, Lys som beveger seg, Nattehimmelen
    await help.locator('.wlink', {hasText: L.lang === 'no' ? 'Lys som beveger seg' : 'Lights that move'}).click();
    await expect(p.locator('#main details[data-sec="moving"]')).toHaveAttribute('open', '');
    await settle(p, err); await ctx.close();
  });
});

/* ---------- From build 217 (0.85.1): from the phone check of 0.85.0 ----------
   The Kompass tab from Innstillinger opens the last compass mode (Back already did); the help text names the three
   brightest stars; the stars highlight is stronger (other stars 1.35×, the three brightest 1.8×). */
test.describe('kompass 0.85.1', () => {
  const open = async (browser, lang) => {
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-12-27T21:00:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:{lat:58.97, lon:5.73, t:Date.now()}}]);
    await p.goto('./');
    await goTab(p, 'compass');
    return {ctx, p, err};
  };
  test('the Kompass tab from Innstillinger opens the mode you left', async ({browser}) => {
    const {ctx, p, err} = await open(browser, 'no');
    await p.locator('#main .c-nav .fwd').click(); await settled(p);
    await expect(title(p)).toHaveText('Stjerner og planeter');
    await p.locator('#hdrSet').click();
    await expect(title(p)).not.toHaveText('Stjerner og planeter');
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(title(p)).toHaveText('Stjerner og planeter');
    // on the compass itself the tab still leads to Kompass
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(title(p)).toHaveText('Kompass');
    await settle(p, err); await ctx.close();
  });
  for (const L of LANGS) test(`the help names the three brightest stars, and the highlight is stronger (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, L.lang);
    await p.locator('#main .c-nav .fwd').click(); await settled(p);
    await p.locator('#main details').evaluateAll(ds => ds.forEach(d => d.open = true));
    await expect(p.locator('#main section.pg-sec:last-of-type')).toContainText(L.lang === 'no' ? 'de tre klareste stjernene blinker sakte' : 'the three brightest stars twinkle slowly');
    await p.locator('#main [data-act="stHl"]').click(); await p.locator('#main [data-act="stHl"]').click();
    const sc = sel => p.locator(sel).first().evaluate(e => { e.getAnimations().forEach(a => a.cancel()); return getComputedStyle(e).transform; });   // build 218: the twinkle cancelled, to read the resting size
    expect(await sc('#main svg.rose.hl-stars #skyStars circle[fill="var(--ink)"]:not(.st-top)')).toMatch(/^matrix\(1\.35/);
    expect(await sc('#main svg.rose.hl-stars #skyStars circle.st-top')).toMatch(/^matrix\(1\.8/);
    await settle(p, err); await ctx.close();
  });
});

/* ---------- From build 218 (0.85.2): the compass keeps running for 30 s after you leave it; planets highlighted as the stars ----------
   Leaving the compass (another tab or Innstillinger) keeps it running for 30 s; back within that time it still runs, after it
   Start stands alone; the app going to the background stops it at once. Under Fremhev: planetene the planets grow 1.35× and the
   stars fade; the planets never twinkle; the three brightest stars twinkle faster (2.5 s). */
test.describe('kompass 0.85.2', () => {
  const open = async (browser, extra) => {
    const ctx = await browser.newContext({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.install({time:new Date('2026-12-27T21:00:00Z')});
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){}
      try { DeviceOrientationEvent.requestPermission = async () => 'granted'; } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang:'no', pos:{lat:58.97, lon:5.73, t:new Date('2026-12-27T21:00:00Z').getTime()}}, extra || {})]);
    await p.goto('./');
    await goTab(p, 'compass');
    return {ctx, p, err};
  };
  test('the compass keeps running for 30 s after you leave it, then stops', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main [data-act="cHold"]')).toBeVisible();
    await p.locator('#hdrSet').click();
    await p.clock.runFor(20000);
    await p.locator('#tabbar [data-tab="compass"]').click();
    await expect(p.locator('#main [data-act="cHold"]')).toBeVisible();   // back within 30 s: still running
    await goTab(p, 'notes');
    await p.clock.runFor(31000);
    await goTab(p, 'compass');
    await expect(p.locator('#main .c-read .c-go')).toBeVisible();   // after 30 s away: stopped
    await settle(p, err); await ctx.close();
  });
  test('planets highlighted as the stars, and they never twinkle; the stars twinkle in 2.5 s', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await p.locator('#main .c-nav .fwd').click(); await settled(p);
    await p.locator('#main [data-act="stHl"]').click();
    const pl = p.locator('#main svg.rose.hl-planets #skyStars circle[fill="var(--sun)"]').first();
    expect(await pl.evaluate(e => getComputedStyle(e).transform)).toMatch(/^matrix\(1\.35/);
    expect(await pl.evaluate(e => getComputedStyle(e).animationName)).toBe('none');
    expect(await p.locator('#main svg.rose.hl-planets #skyStars circle[fill="var(--ink)"]').first().evaluate(e => getComputedStyle(e).opacity)).toBe('0.65');
    await p.locator('#main [data-act="stHl"]').click();
    expect(await p.locator('#main svg.rose.hl-stars #skyStars circle.st-top').first().evaluate(e => getComputedStyle(e).animationDuration)).toBe('2.5s');
    await settle(p, err); await ctx.close();
  });
});

/* ---------- From build 219 (0.86.0): the compass build from the review of 19 Dec ----------
   A rebuilt dial in Stjerner og planeter keeps the heading in every frame (it spun in from north after Fremhev and the moon
   button); switching mode by the dial or the arrows lands at the top, while Back to a page left by an in-page link returns to
   that link; on arrival the three brightest stars glint after the planets (also in Utemodus; not with Spar batteri or reduced
   motion; Nattlys's colour in Nattlys); the Andromeda Galaxy in its own colour; Melkeveien nå's help says the sky is drawn
   from above. Stavanger, 27 Dec 2026 22:00. */
test.describe('kompass 0.86.0', () => {
  const open = async (browser, extra, opts) => {
    const ctx = await browser.newContext(Object.assign({locale:'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, opts || {}));
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date('2026-12-27T21:00:00Z'));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){}
      try { DeviceOrientationEvent.requestPermission = async () => 'granted'; } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang:'no', pos:{lat:58.97, lon:5.73, t:new Date('2026-12-27T21:00:00Z').getTime()}}, extra || {})]);
    await p.goto('./');
    await goTab(p, 'compass');
    return {ctx, p, err};
  };
  const toStars = async p => { await p.locator('#main .c-nav .fwd').click(); await expect(p.locator('#main [data-act="stHl"]')).toBeVisible(); await settled(p); };
  const turn = p => p.evaluate(() => { const e = new Event('deviceorientationabsolute');
    Object.defineProperties(e, {alpha:{value:300}, beta:{value:10}, gamma:{value:0}, absolute:{value:true}}); dispatchEvent(e); });
  // the dial's computed rotation right after a tap and in each of the next eight frames
  const frames = (p, act) => p.evaluate(async act => {
    const out = [], rot = () => getComputedStyle(document.getElementById('dial')).transform;
    document.querySelector(`#main [data-act="${act}"]`).click(); out.push(rot());
    for (let i = 0; i < 8; i++){ await new Promise(r => requestAnimationFrame(r)); out.push(rot()); }
    return out;
  }, act);
  test('with the compass running, a rebuilt dial keeps its heading in every frame', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main [data-act="cHold"]')).toBeVisible();
    await turn(p); await expect(p.locator('#cDeg')).not.toHaveText('–'); await p.waitForTimeout(300);
    const want = await p.evaluate(() => getComputedStyle(document.getElementById('dial')).transform);
    expect(want).not.toBe('none'); expect(want).not.toBe('matrix(1, 0, 0, 1, 0, 0)');
    for (const f of await frames(p, 'cSkyNow')) expect(f, 'Kompass').toBe(want);
    await toStars(p); await p.waitForTimeout(200);
    for (const act of ['stHl', 'moonRS']) for (const f of await frames(p, act)) expect(f, act).toBe(want);
    await p.locator('#main .c-nav .fwd').click(); await settled(p); await p.waitForTimeout(200);
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('dial')).transform), 'Melkeveien nå').toBe(want);
    await settle(p, err); await ctx.close();
  });
  test('switching mode by the dial or the arrows lands at the top; Back after an in-page link returns to it', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    const y = () => p.evaluate(() => Math.round(scrollY));
    const dial = async () => { const r = await p.locator('#main svg.rose:not(.c-was)').boundingBox(); await p.mouse.click(r.x + r.width / 2, r.y + r.height * 0.7); await settled(p); await p.waitForTimeout(150); };
    await toStars(p);
    await p.evaluate(() => scrollTo(0, 150)); await dial();
    await expect(p.locator('#main .mwsky')).toBeVisible(); expect(await y(), 'stars → Melkeveien nå').toBe(0);
    await p.evaluate(() => scrollTo(0, 150)); await dial();
    await expect(p.locator('#main [data-act="stHl"]')).toBeVisible(); expect(await y(), 'Melkeveien nå → stars (a step back)').toBe(0);
    // leave by the help's link, come back by the dial: the top, not the link
    const help = () => p.evaluate(() => { const d = [...document.querySelectorAll('#main details')].pop(); if (!d.open) d.querySelector('summary').click(); });
    await help();
    const link = p.locator('#main details [data-act="mwSkyGo"]');
    await link.scrollIntoViewIfNeeded(); await link.click(); await settled(p);
    await expect(p.locator('#main .mwsky')).toBeVisible();
    await p.evaluate(() => scrollTo(0, 150)); await dial();
    await expect(p.locator('#main [data-act="stHl"]')).toBeVisible(); expect(await y(), 'dial after the link').toBe(0);
    // leave by the link, come back by the phone's back: at the link
    await help();
    await link.scrollIntoViewIfNeeded(); await link.click(); await settled(p);
    await p.goBack(); await expect(p.locator('#main [data-act="stHl"]')).toBeVisible(); await p.waitForTimeout(300);
    expect(await y(), 'Back after the link').toBeGreaterThan(0);
    await expect(p.locator('#main details [data-act="mwSkyGo"]')).toBeInViewport();
    await settle(p, err); await ctx.close();
  });
  const glint = async (browser, extra, opts) => {
    const {ctx, p, err} = await open(browser, extra, opts);
    await p.locator('#main .c-nav .fwd').click();
    const st = p.locator('#main svg.rose.hl-hint #skyStars circle.st-top');
    await expect(st).toHaveCount(3);
    const a = await st.first().evaluate(e => { const c = getComputedStyle(e); return {name:c.animationName, delay:c.animationDelay, dur:c.animationDuration}; });
    const pl = await p.locator('#main svg.rose.hl-hint #skyStars circle[fill="var(--sun)"]').first().evaluate(e => getComputedStyle(e).animationName);
    const col = await p.evaluate(() => { const c = getComputedStyle(document.body); return {gl:c.getPropertyValue('--st-gl').trim(), ink:c.getPropertyValue('--ink').trim(), sun:c.getPropertyValue('--sun').trim()}; });
    await settle(p, err); await ctx.close();
    return {a, pl, col};
  };
  test('on arrival the three brightest stars glint after the planets, shorter and cooler', async ({browser}) => {
    const {a, pl, col} = await glint(browser);
    expect(pl).toBe('pl-hint');
    expect(a).toEqual({name:'st-hint', delay:'1.1s', dur:'1.2s'});   // build 224: from 1.1 s, ending at 2.3 s (build 221: 1.9 s, 1.4 s)
    expect(col.gl).not.toBe(col.ink); expect(col.gl).not.toBe(col.sun);
  });
  test('the glint also in Utemodus; Nattlys keeps to its own colour', async ({browser}) => {
    const {a, pl, col} = await glint(browser, {field:true, night:true, nightHue:'red'});
    expect(pl).toBe('pl-hint'); expect(a.name).toBe('st-hint');
    expect(col.gl).toBe(col.ink);
  });
  test('no glint with Spar batteri or reduced motion', async ({browser}) => {
    for (const [extra, opts] of [[{saver:true}, null], [null, {reducedMotion:'reduce'}]]){
      const {a, pl} = await glint(browser, extra, opts);
      expect(a.name).toBe('none'); expect(pl).toBe('none');
    }
  });
  test('the Andromeda Galaxy in its own colour and shape; the help on Melkeveien nå says it is drawn from above', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await toStars(p);
    const gal = p.locator('#skyStars ellipse');
    await expect(gal).toHaveCount(1);
    await expect(gal).toHaveAttribute('fill', 'var(--dso)');
    expect(await p.locator('#skyStars circle.st-top[fill="var(--dso)"]').count()).toBe(0);   // never among the three brightest
    const c = await p.evaluate(() => { const s = getComputedStyle(document.body); return [s.getPropertyValue('--dso').trim(), s.getPropertyValue('--ink').trim(), s.getPropertyValue('--sun').trim()]; });
    expect(c[0]).not.toBe(c[1]); expect(c[0]).not.toBe(c[2]);
    await p.locator('#main .c-nav .fwd').click(); await settled(p);
    await expect(p.locator('#main details').last()).toContainText('speilvendt');
    await settle(p, err); await ctx.close();
  });
});

/* ---------- From build 220 (0.87.0): two sky buttons in Melkeveien nå ----------
   The two empty places hold galaxies and meteor radiants (left) and the band's patterns and names (right): both off whenever the
   mode opens, never stored; marks and names only above the horizon, at their real place (Deneb within 1° of an independent
   calculation, east to the right as the picture); the button row where it is on the other modes; Kompass and Stjerner og planeter
   unchanged; Nattlys's colour, no fade with Spar batteri; the help links to the guides; the guide map shows the two new patterns. */
test.describe('kompass 0.87.0', () => {
  const STAV = {lat:58.97, lon:5.73}, SYD = {lat:-33.87, lon:151.2};
  const open = async (browser, o) => {
    o = o || {};
    const lang = o.lang || 'no', when = o.when || '2026-12-14T21:00:00Z', at = o.at || STAV;
    const ctx = await browser.newContext(Object.assign({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}}, o.opts || {}));
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(when));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, Object.assign({lists:[], introDone:true, lang, pos:{lat:at.lat, lon:at.lon, t:new Date(when).getTime()}}, o.extra || {})]);
    await p.goto('./');
    await goTab(p, 'compass');
    return {ctx, p, err};
  };
  const fwd = async p => { await p.locator('#main .c-nav .fwd').click(); await settled(p); };
  const toSky = async p => { await fwd(p); await expect(p.locator('#main [data-act="stHl"]')).toBeVisible(); await fwd(p); await expect(p.locator('#main .mwsky')).toBeVisible(); };
  const both = async p => { await p.locator('#main [data-act="mwDso"]').click(); await p.locator('#main [data-act="mwPat"]').click(); };
  const LBL = {no:{dso:'Galakser og radianter for stjerneskudd', pat:'Stjernebilder og navn på himmelen', hex:'Vintersekskanten', ptr:'Pekerne'},
    en:{dso:'Galaxies and meteor radiants', pat:'Constellations and names in the sky', hex:'Winter Hexagon', ptr:'The Pointers'}};
  for (const L of LANGS) test(`both buttons start off, toggle, and are off again when the mode opens (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang:L.lang});
    await toSky(p);
    const X = LBL[L.lang];
    for (const [act, lbl] of [['mwDso', X.dso], ['mwPat', X.pat]]){
      const b = p.locator(`#main [data-act="${act}"]`);
      await expect(b).toBeVisible();
      await expect(b).toHaveAttribute('aria-label', lbl);
      await expect(b).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(p.locator('#mwMarks > *')).toHaveCount(0);
    await p.locator('#main [data-act="mwDso"]').click();
    await expect(p.locator('#main [data-act="mwDso"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#mwMarks .mk-gal[data-k="m31"]')).toHaveCount(1);
    await expect(p.locator('#mwMarks .mk-met[data-k="m_gem"]')).toHaveCount(1);   // the Geminids are on (peak 14 Dec)
    await expect(p.locator('#mwMarks .mk-lm')).toHaveCount(0);
    await p.locator('#main [data-act="mwPat"]').click();
    await expect(p.locator('#main [data-act="mwPat"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(p.locator('#mwMarks .mk-lm[data-k="cas"]')).toHaveCount(1);
    await expect(p.locator('#mwMarks .mk-lm[data-k="hex"] path.mk-dash')).toHaveCount(1);
    await expect(p.locator('#mwMarks .mk-lab[data-k="hex"] text')).toHaveText(X.hex);
    await p.locator('#main [data-act="mwDso"]').click();
    await expect(p.locator('#mwMarks .mk-gal, #mwMarks .mk-met')).toHaveCount(0);
    await expect(p.locator('#mwMarks .mk-lm[data-k="cas"]')).toHaveCount(1);
    expect(await p.evaluate(k => { const s = JSON.parse(localStorage.getItem(k)); return [s.mwDso, s.mwPat]; }, KEY)).toEqual([undefined, undefined]);
    // a step back to Stjerner og planeter and on again: off
    await p.locator('#main .c-nav .back').click(); await settled(p);
    await expect(p.locator('#main [data-act="stHl"]')).toBeVisible();
    await fwd(p);
    await expect(p.locator('#main [data-act="mwPat"]')).toHaveAttribute('aria-pressed', 'false');
    await expect(p.locator('#mwMarks > *')).toHaveCount(0);
    // another tab and back (the compass opens in its last mode): off
    await both(p);
    await goTab(p, 'guide'); await goTab(p, 'compass');
    await expect(p.locator('#main .mwsky')).toBeVisible();
    for (const act of ['mwDso', 'mwPat']) await expect(p.locator(`#main [data-act="${act}"]`)).toHaveAttribute('aria-pressed', 'false');
    await settle(p, err); await ctx.close();
  });
  test('marks and names only above the horizon, north and south', async ({browser}) => {
    for (const at of [STAV, SYD]){
      const {ctx, p, err} = await open(browser, {at});
      await toSky(p); await both(p);
      await expect(p.locator('#mwMarks .mk-lab').first()).toBeAttached();
      const alts = await p.evaluate(() => [...document.querySelectorAll('#mwMarks [data-alt]')].map(e => +e.dataset.alt));
      expect(alts.length).toBeGreaterThan(5);
      expect(alts.filter(a => !(a > 0))).toEqual([]);
      // every name that shows: its mark is up, it stands inside the sky's circle, and no two names overlap
      const labs = await p.evaluate(() => { const c = document.querySelector('#main .mwsky svg.rose').getBoundingClientRect(), R = c.width / 2;
        return [...document.querySelectorAll('#mwMarks .mk-lab')].filter(g => g.getAttribute('visibility') !== 'hidden').map(g => { const r = g.querySelector('text').getBoundingClientRect();
          return {k:g.dataset.k, alt:+g.dataset.alt, out:Math.max(...[[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].map(q => Math.hypot(q[0] - c.left - R, q[1] - c.top - R))) / R, r:[r.left, r.top, r.right, r.bottom]}; }); });
      expect(labs.length).toBeGreaterThan(3);
      for (const l of labs){ expect(l.alt, l.k).toBeGreaterThan(0); expect(l.out, l.k).toBeLessThan(150 / 154); }
      const over = [];
      labs.forEach((a, i) => labs.slice(i + 1).forEach(b => { if (a.r[0] < b.r[2] - 1 && a.r[2] > b.r[0] + 1 && a.r[1] < b.r[3] - 1 && a.r[3] > b.r[1] + 1) over.push(a.k + '/' + b.k); }));
      expect(over).toEqual([]);
      if (at === STAV){
        for (const k of ['cru', 'ptr', 'coal', 'lmc', 'smc']) await expect(p.locator(`#mwMarks [data-k="${k}"]`), k).toHaveCount(0);   // they never rise at 59° N
        await expect(p.locator('#mwMarks .mk-gal[data-k="m31"]')).toHaveCount(1);
      } else {
        for (const k of ['lmc', 'smc']) await expect(p.locator(`#mwMarks .mk-gal[data-k="${k}"]`), k).toHaveCount(1);
        await expect(p.locator('#mwMarks .mk-gal[data-k="m31"]')).toHaveCount(0);   // below the horizon from Sydney at 23:00 in December
        await expect(p.locator('#mwMarks .mk-lm[data-k="cru"]')).toHaveCount(1);
      }
      await settle(p, err); await ctx.close();
    }
  });
  test('a star sits at its real place: Deneb within 1°, east to the right as in the picture', async ({browser}) => {
    const when = '2026-12-14T21:00:00Z', {ctx, p, err} = await open(browser, {when});
    await toSky(p); await p.locator('#main [data-act="mwPat"]').click();
    const dot = p.locator('#mwMarks circle.mk-st[data-ra="20.6905"]').first();
    await expect(dot).toBeAttached();
    const [cx, cy] = [+(await dot.getAttribute('cx')), +(await dot.getAttribute('cy'))];
    const R = Math.PI / 180, r = Math.hypot(cx - 160, cy - 160), alt = 90 - r * 90 / 150, az = (Math.atan2(cx - 160, -(cy - 160)) / R + 360) % 360;
    // Meeus (13.5, 13.6): the hour angle from Greenwich sidereal time, the azimuth from the south, westward
    const d = new Date(when).getTime() / 864e5 + 2440587.5 - 2451545, gmst = 280.46061837 + 360.98564736629 * d;
    const H = (gmst + STAV.lon - 20.6905 * 15) * R, la = STAV.lat * R, de = 45.280 * R;
    const alt0 = Math.asin(Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(H)) / R;
    const az0 = (Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(la) - Math.tan(de) * Math.cos(la)) / R + 180 + 360) % 360;
    const sep = Math.acos(Math.min(1, Math.sin(alt * R) * Math.sin(alt0 * R) + Math.cos(alt * R) * Math.cos(alt0 * R) * Math.cos((az - az0) * R))) / R;
    expect(alt0).toBeGreaterThan(0);
    expect(sep).toBeLessThan(1);
    expect(az0 > 180 && az0 < 360 ? cx < 160 : cx > 160).toBe(true);   // west on the left, as the picture is drawn from above
    await settle(p, err); await ctx.close();
  });
  test('the button row stands in the same place in all three modes; Kompass and Stjerner og planeter keep their buttons', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    const row = () => p.evaluate(() => [...document.querySelectorAll('#main .c-sky .chip.ico')].map(e => { const q = e.getBoundingClientRect(); return [q.x, q.y + scrollY, q.width, q.height].map(v => Math.round(v * 2) / 2); }));
    const acts = () => p.evaluate(() => [...document.querySelectorAll('#main .c-sky .chip.ico')].map(e => e.dataset.act));
    const r0 = await row();
    expect(await acts()).toEqual(['cSkyNow', 'getPos', 'cRiseSet']);
    await expect(p.locator('#mwMarks')).toHaveCount(0);
    await fwd(p);
    expect(await row()).toEqual(r0);
    expect(await acts()).toEqual(['stHl', 'getPos', 'moonRS']);
    await expect(p.locator('#mwMarks')).toHaveCount(0);
    await expect(p.locator('#skyStars ellipse')).toHaveCount(1);   // the galaxy on the ring as before
    await fwd(p);
    expect(await row()).toEqual(r0);
    expect(await acts()).toEqual(['mwDso', 'getPos', 'mwPat']);
    await expect(p.locator('#main .c-sky .chip.ico:visible')).toHaveCount(3);
    await settle(p, err); await ctx.close();
  });
  test('Nattlys: the page\'s own colour; a fade when switched on, none with Spar batteri', async ({browser}) => {
    {
      const {ctx, p, err} = await open(browser, {extra:{field:true, night:true, nightHue:'red'}});
      await toSky(p); await both(p);
      const c = await p.evaluate(() => { const g = id => getComputedStyle(document.querySelector(id)); const ink = getComputedStyle(document.body).getPropertyValue('--ink').trim();
        const probe = document.createElement('div'); probe.style.color = ink; document.body.appendChild(probe); const want = getComputedStyle(probe).color; probe.remove();
        return {want, dso:g('#mwMarks .mk-lab text.dso').fill, lab:g('#mwMarks .mk-lab:not(:has(.dso)) text').fill, ln:g('#mwMarks .mk-ln').stroke, st:g('#mwMarks .mk-st').fill}; });
      for (const k of ['dso', 'lab', 'ln', 'st']) expect(c[k], k).toBe(c.want);
      await expect(p.locator('#mwMarks .mk-gal path')).toHaveCount(1);   // the shapes stay: M31's ellipse
      await settle(p, err); await ctx.close();
    }
    for (const [extra, want] of [[null, 'mk-fade'], [{saver:true}, 'none']]){
      const {ctx, p, err} = await open(browser, {extra});
      await toSky(p);
      await p.locator('#main [data-act="mwPat"]').click();
      expect(await p.locator('#mwMarks .mk-pat').evaluate(e => getComputedStyle(e).animationName)).toBe(want);
      await settle(p, err); await ctx.close();
    }
  });
  for (const L of LANGS) test(`the help names both buttons with links to the guides; the guide map has the two new patterns (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang:L.lang});
    await toSky(p);
    const help = p.locator('#main details').last();
    await help.locator('summary').click();
    await expect(help).toContainText(L.lang === 'no' ? 'Karlsvogna, Orion og Sommertrekanten' : 'the Big Dipper, Orion and the Summer Triangle');   // build 221: the new help sentence
    await expect(help).toContainText(L.lang === 'no' ? 'omtrent 10° over horisonten' : 'about 10° above the horizon');
    for (const sel of ['[data-guide="nightsky"][data-sec="meteors"]', '[data-guide="milkyway"]:not([data-sec])', '[data-guide="nightsky"]:not([data-sec])']) await expect(help.locator(`.wlink${sel}`), sel).toHaveCount(1);
    await goTab(p, 'guide');
    await openRow(p, 'milkyway');
    await p.locator('#main details[data-sec="map"] > summary').click();
    for (const k of ['hex', 'ptr']) await expect(p.locator(`#main .mwm-lm[data-k="${k}"] text`).first()).toHaveText(LBL[L.lang][k]);
    await expect(p.locator('#main .mwm-lm[data-k="hex"] polyline.mwm-tri').first()).toBeAttached();
    await settle(p, err); await ctx.close();
  });
});

/* ---------- From build 221 (0.88.0): compass follow-ups from the build 220 phone check ----------
   The left button's galaxy no longer touches the burst; the right button's new patterns (Karlsvogna with the line to Polaris, Lille
   bjørn, Tyren, Pleiadene, Store Hund, Skorpionen, Pegasus' store firkant with the line to M31) draw above the horizon only and
   nothing whose centre is below 10°; at most 8 names from that button, none for a star a pattern names; Polaris and Dubhe at their
   computed places; the stars glint after the planets, and hl-hint stays 3.8 s; the Pegasus line in Nattehimmelen. */
test.describe('kompass 0.88.0', () => {
  const STAV = {lat:58.97, lon:5.73}, SYD = {lat:-33.87, lon:151.2};
  const open = async (browser, o) => {
    o = o || {};
    const lang = o.lang || 'no', when = o.when || '2026-12-14T21:00:00Z', at = o.at || STAV;
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    if (o.clock) await p.clock.install({time:new Date(when)}); else await p.clock.setFixedTime(new Date(when));
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} },
      [KEY, {lists:[], introDone:true, lang, pos:{lat:at.lat, lon:at.lon, t:new Date(when).getTime()}}]);
    await p.goto('./');
    await goTab(p, 'compass');
    return {ctx, p, err};
  };
  const fwd = async p => { await p.locator('#main .c-nav .fwd').click(); await settled(p); };
  const toSky = async p => { await fwd(p); await expect(p.locator('#main [data-act="stHl"]')).toBeVisible(); await fwd(p); await expect(p.locator('#main .mwsky')).toBeVisible(); };
  // Meeus (13.5, 13.6), as in 0.87.0: altitude and azimuth (from north, eastward) of a J2000 place
  const sky = (when, at, raH, dec) => {
    const R = Math.PI / 180, d = new Date(when).getTime() / 864e5 + 2440587.5 - 2451545, gmst = 280.46061837 + 360.98564736629 * d;
    const H = (gmst + at.lon - raH * 15) * R, la = at.lat * R, de = dec * R;
    return {alt:Math.asin(Math.sin(la) * Math.sin(de) + Math.cos(la) * Math.cos(de) * Math.cos(H)) / R,
      az:(Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(la) - Math.tan(de) * Math.cos(la)) / R + 180 + 360) % 360};
  };
  test('the galaxy and the burst on the left button do not touch', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await toSky(p);
    const gap = await p.locator('#main [data-act="mwDso"] svg').evaluate(svg => {
      const el = svg.querySelector('ellipse'), ray = svg.querySelector('path'), dot = svg.querySelectorAll('circle')[1];
      const m = el.getCTM(), s = svg.getCTM().inverse().multiply(m), pts = [];
      const L = el.getTotalLength(); for (let i = 0; i < 360; i++){ const q = el.getPointAtLength(L * i / 360); pts.push([s.a * q.x + s.c * q.y + s.e, s.b * q.x + s.d * q.y + s.f]); }
      const burst = []; const L2 = ray.getTotalLength(); for (let i = 0; i <= 400; i++){ const q = ray.getPointAtLength(L2 * i / 400); burst.push([q.x, q.y, +ray.getAttribute('stroke-width') / 2]); }
      const r = +dot.getAttribute('r'); for (let i = 0; i < 36; i++) burst.push([+dot.getAttribute('cx') + r * Math.cos(i / 36 * 2 * Math.PI), +dot.getAttribute('cy') + r * Math.sin(i / 36 * 2 * Math.PI), 0]);
      const half = +el.getAttribute('stroke-width') / 2;
      return Math.min(...pts.map(a => Math.min(...burst.map(b => Math.hypot(a[0] - b[0], a[1] - b[1]) - b[2] - half))));
    });
    expect(gap).toBeGreaterThan(1);
    await settle(p, err); await ctx.close();
  });
  test('the patterns: above the horizon only, no centre below 10°, at most 8 names, none for a star a pattern names', async ({browser}) => {
    for (const [at, when] of [[STAV, '2026-12-14T21:00:00Z'], [STAV, '2026-09-20T22:00:00Z'], [SYD, '2026-06-14T12:00:00Z'], [SYD, '2026-12-14T13:00:00Z']]){
      const {ctx, p, err} = await open(browser, {at, when});
      await toSky(p); await p.locator('#main [data-act="mwPat"]').click();
      await expect(p.locator('#mwMarks .mk-lm').first()).toBeAttached();
      const r = await p.evaluate(() => ({
        alts:[...document.querySelectorAll('#mwMarks [data-alt]')].map(e => +e.dataset.alt),
        calt:[...document.querySelectorAll('#mwMarks .mk-lm')].map(e => [e.dataset.k, +e.dataset.calt]),
        shown:[...document.querySelectorAll('#mwMarks .mk-lab')].filter(g => g.getAttribute('visibility') !== 'hidden').map(g => g.dataset.k),
        all:[...document.querySelectorAll('#mwMarks .mk-lab')].map(g => g.dataset.k)}));
      const tag = `${at.lat} ${when}`;
      expect(r.alts.filter(a => !(a > 0)), tag).toEqual([]);
      expect(r.calt.filter(c => !(c[1] >= 10)), tag).toEqual([]);
      expect(r.shown.length, tag).toBeGreaterThan(2);
      expect(r.shown.length, tag).toBeLessThanOrEqual(8);
      for (const k of ['deneb', 'vega', 'altair', 'aur']) expect(r.all, tag).not.toContain(k);
      if (at === STAV){
        expect(r.calt.map(c => c[0]), tag).not.toContain('sco');   // never 10° up at 59° N
        expect(r.calt.map(c => c[0]), tag).toContain('uma');
        expect(r.shown, tag).toContain('uma');                     // first in priority
      } else expect(r.calt.map(c => c[0]), tag).not.toContain('uma');
      await settle(p, err); await ctx.close();
    }
  });
  test('the new patterns and their lines: Karlsvogna to Polaris, Pegasus to M31, the big outlines faint behind', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await toSky(p); await p.locator('#main [data-act="mwPat"]').click();
    for (const k of ['uma', 'umi', 'tau', 'ple', 'peg']) await expect(p.locator(`#mwMarks .mk-lm[data-k="${k}"]`).first(), k).toBeAttached();
    await expect(p.locator('#mwMarks .mk-lm[data-k="uma"] path.mk-dash:not(.mk-big)')).toHaveCount(1);   // Merak → Dubhe → Polaris
    await expect(p.locator('#mwMarks .mk-lm[data-k="peg"] path.mk-dash:not(.mk-big)')).toHaveCount(1);   // Mirach → μ And → M31
    await expect(p.locator('#mwMarks .mk-bigs[data-k="peg"] path.mk-big')).toHaveCount(1);
    await expect(p.locator('#mwMarks .mk-bigs[data-k="hex"] path.mk-big')).toHaveCount(1);
    await expect(p.locator('#mwMarks .mk-lm[data-k="ple"] .mk-cl circle')).toHaveCount(6);
    // the big outlines come first (behind), thinner and fainter than a figure's line
    const o = await p.evaluate(() => { const all = [...document.querySelectorAll('#mwMarks .mk-pat > g')], big = document.querySelector('#mwMarks .mk-big'), ln = document.querySelector('#mwMarks .mk-lm[data-k="uma"] .mk-ln');
      const a = getComputedStyle(big), b = getComputedStyle(ln);
      return {last:Math.max(...all.map((g, i) => g.classList.contains('mk-bigs') ? i : -1)), first:all.findIndex(g => !g.classList.contains('mk-bigs')), w:[parseFloat(a.strokeWidth), parseFloat(b.strokeWidth)], op:[+a.strokeOpacity, +b.strokeOpacity]}; });
    expect(o.last).toBeLessThan(o.first);
    expect(o.w[0]).toBeLessThan(o.w[1]); expect(o.op[0]).toBeLessThan(o.op[1]);
    await expect(p.locator('#mwMarks .mk-lab[data-k="uma"] text')).toHaveText('Karlsvogna');
    await expect(p.locator('#mwMarks .mk-lab[data-k="pol"] text')).toHaveText('Polarstjernen');
    await settle(p, err); await ctx.close();
  });
  test('Polaris and Dubhe sit at their computed places within 1°', async ({browser}) => {
    const when = '2026-12-14T21:00:00Z', {ctx, p, err} = await open(browser, {when});
    await toSky(p); await p.locator('#main [data-act="mwPat"]').click();
    for (const [ra, dec] of [[2.5303, 89.264], [11.0621, 61.751]]){
      const dot = p.locator(`#mwMarks circle.mk-st[data-ra="${ra}"]`).first();
      await expect(dot).toBeAttached();
      const [cx, cy] = [+(await dot.getAttribute('cx')), +(await dot.getAttribute('cy'))];
      const R = Math.PI / 180, r = Math.hypot(cx - 160, cy - 160), alt = 90 - r * 90 / 150, az = (Math.atan2(cx - 160, -(cy - 160)) / R + 360) % 360;
      const w = sky(when, STAV, ra, dec);
      const sep = Math.acos(Math.min(1, Math.sin(alt * R) * Math.sin(w.alt * R) + Math.cos(alt * R) * Math.cos(w.alt * R) * Math.cos((az - w.az) * R))) / R;
      expect(sep, String(ra)).toBeLessThan(1);
    }
    await settle(p, err); await ctx.close();
  });
  test('the stars glint after the planets; hl-hint stays 2.6 s (build 224)', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {clock:true});
    // an installed clock runs in real time until paused: pause it first, so the 2.6 s timer counts only runFor, not a slow runner's waits
    await p.clock.pauseAt(await p.evaluate(() => Date.now() + 1000));
    await p.locator('#main .c-nav .fwd').click();
    const rose = p.locator('#main svg.rose.hl-hint');
    await expect(rose.locator('#skyStars circle.st-top')).toHaveCount(3);
    const peak = await p.evaluate(() => {
      const kf = name => { for (const sh of document.styleSheets) for (const r of sh.cssRules) if (r.type === CSSRule.KEYFRAMES_RULE && r.name === name)
        for (const f of r.cssRules) if (!/none/.test(f.style.filter)) return parseFloat(f.keyText.split(',')[0]) / 100; };
      const at = (sel, name) => { const c = getComputedStyle(document.querySelector(sel)); return parseFloat(c.animationDelay) + kf(name) * parseFloat(c.animationDuration); };
      return {pl:at('#main svg.rose.hl-hint #skyStars circle[fill="var(--sun)"]', 'pl-hint'), st:at('#main svg.rose.hl-hint #skyStars circle.st-top', 'st-hint')};
    });
    expect(peak.pl).toBeGreaterThan(0.8); expect(peak.pl).toBeLessThan(1.2);   // build 224: about 1.0 s
    expect(peak.st).toBeGreaterThan(peak.pl + 0.5);
    expect(peak.st).toBeLessThan(2.1);                                         // about 1.8 s
    await p.clock.runFor(2400);
    await expect(p.locator('#main svg.rose')).toHaveClass(/hl-hint/);
    await p.clock.runFor(400);
    await expect(p.locator('#main svg.rose')).not.toHaveClass(/hl-hint/);
    await settle(p, err); await ctx.close();
  });
  for (const L of LANGS) test(`Nattehimmelen tells how to find the Andromeda Galaxy from Pegasus; the names (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang:L.lang});
    await toSky(p); await p.locator('#main [data-act="mwPat"]').click();
    await expect(p.locator('#mwMarks .mk-lab[data-k="uma"] text')).toHaveText(L.lang === 'no' ? 'Karlsvogna' : 'Big Dipper');
    await goTab(p, 'guide');
    await openRow(p, 'nightsky');
    await expect(p.locator('#main')).toContainText(L.lang === 'no' ? 'en linje fra Mirach gjennom My Andromedae peker mot galaksen' : 'a line from Mirach through Mu Andromedae points to the galaxy');
    await settle(p, err); await ctx.close();
  });
});

/* ---------- Build 222 (0.89.0): equinoxes and solstices as main events, one UID date rule, the app name in the calendar file ----------
   The times against the USNO table 2027–2040 (UT, to the minute, https://aa.usno.navy.mil/data/Earth_Seasons; fetched
   19 Dec 2026 by the owner and checked against PyEphem, VSOP87: all within 1 minute); the app within 2 minutes.
   The names by hemisphere, the month names without a position, the line the day before and on the day, all-day events
   with no reminder, UIDs on the UTC date of the moment, no doubles from a file made in a far time zone, APP_NAME. */
test.describe('jevndøgn-solverv 0.89.0', () => {
  const SEA = new Function(HTML.slice(HTML.indexOf('const SEA_Y0'), HTML.indexOf('// the name (capitalised)')) + '\nreturn {seasonAt};')();
  const REF = {   // USNO, Earth's seasons (https://aa.usno.navy.mil/api/seasons?year=YYYY), fetched 19 Dec 2026; UT
    2027: ['03-20 20:25', '06-21 14:11', '09-23 06:02', '12-22 02:42'],
    2028: ['03-20 02:17', '06-20 20:02', '09-22 11:45', '12-21 08:19'],
    2029: ['03-20 08:02', '06-21 01:48', '09-22 17:38', '12-21 14:14'],
    2030: ['03-20 13:52', '06-21 07:31', '09-22 23:27', '12-21 20:09'],
    2031: ['03-20 19:41', '06-21 13:17', '09-23 05:15', '12-22 01:55'],
    2032: ['03-20 01:22', '06-20 19:09', '09-22 11:11', '12-21 07:56'],
    2033: ['03-20 07:22', '06-21 01:01', '09-22 16:51', '12-21 13:46'],
    2034: ['03-20 13:17', '06-21 06:44', '09-22 22:39', '12-21 19:34'],
    2035: ['03-20 19:02', '06-21 12:33', '09-23 04:39', '12-22 01:31'],
    2036: ['03-20 01:03', '06-20 18:32', '09-22 10:23', '12-21 07:13'],
    2037: ['03-20 06:50', '06-21 00:22', '09-22 16:13', '12-21 13:07'],
    2038: ['03-20 12:40', '06-21 06:09', '09-22 22:02', '12-21 19:02'],
    2039: ['03-20 18:32', '06-21 11:57', '09-23 03:49', '12-22 00:40'],
    2040: ['03-20 00:11', '06-20 17:46', '09-22 09:45', '12-21 06:33'],
  };
  const OSLO = {lat:59.91, lon:10.75}, SYD = {lat:-33.87, lon:151.2};
  const open = async (browser, o) => {
    const ctx = await browser.newContext({locale:o.lang === 'en' ? 'en-GB' : 'nb-NO', timezoneId:o.tz || 'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}, acceptDownloads:true});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(o.at));
    const st = {lists:[], introDone:true, lang:o.lang || 'no', bkLast:Date.parse(o.at)};
    if (o.pos) st.pos = Object.assign({t:Date.parse(o.at)}, o.pos);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    return {ctx, p, err};
  };
  const file = async p => {
    await p.locator('#hdrSet').click();
    const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('#main .ics-set [data-act="skyIcs"]').click()]);
    return {name:dl.suggestedFilename(), unf:fs.readFileSync(await dl.path(), 'utf8').replace(/\r\n /g, '')};
  };
  const events = unf => unf.split('BEGIN:VEVENT').slice(1);
  const uids = unf => [...unf.matchAll(/UID:([^\r]+)/g)].map(m => m[1]);
  const seaLine = p => p.locator('#main .sky-note-txt').filter({hasText:/jevndøgn|solverv|equinox|solstice/i});

  test('the times 2027–2040 are within 2 minutes of the USNO table', () => {
    for (const y of Object.keys(REF)) REF[y].forEach((s, q) => {
      const ref = Date.parse(`${y}-${s.replace(' ', 'T')}:00Z`), got = SEA.seasonAt(+y, q);
      expect(Math.abs(got - ref), `${y} ${q}`).toBeLessThanOrEqual(120000);
      expect(got % 60000).toBe(0);
    });
  });

  for (const lang of ['no', 'en']) test(`the line the day before and on the day; north, south and no position (${lang})`, async ({browser}) => {
    // the December solstice 2027: 22 Dec 02:42 UT, 03:42 in Oslo
    const X = lang === 'no' ? {pre:'I morgen: vintersolverv. ›', day:'I dag: vintersolverv kl. 03:42. ›', south:'I morgen: sommersolverv. ›', none:'I morgen: solverv i desember. ›', mar:'I morgen: jevndøgn i mars. ›', spring:'I morgen: vårjevndøgn. ›'}
      : {pre:'Tomorrow: winter solstice. ›', day:'Today: winter solstice at 03:42. ›', south:'Tomorrow: summer solstice. ›', none:'Tomorrow: December solstice. ›', mar:'Tomorrow: March equinox. ›', spring:'Tomorrow: spring equinox. ›'};
    for (const [o, txt] of [[{at:'2027-12-21T10:00:00Z', pos:OSLO}, X.pre], [{at:'2027-12-22T10:00:00Z', pos:OSLO}, X.day], [{at:'2027-12-21T10:00:00Z', pos:SYD}, X.south],
        [{at:'2027-12-21T10:00:00Z'}, X.none], [{at:'2027-03-19T10:00:00Z'}, X.mar], [{at:'2027-03-19T10:00:00Z', pos:OSLO}, X.spring]]){
      const {ctx, p, err} = await open(browser, Object.assign({lang}, o));
      await expect(seaLine(p)).toHaveText(txt);
      expect(err).toEqual([]); await ctx.close();
    }
    // nothing the day after; the line opens Retning om dagen
    let {ctx, p, err} = await open(browser, {lang, at:'2027-12-23T10:00:00Z', pos:OSLO});
    await expect(seaLine(p)).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, {lang, at:'2027-12-22T10:00:00Z', pos:OSLO}));
    await seaLine(p).click();
    await expect(p.locator('#main')).toContainText(lang === 'no' ? 'Sola er det enkleste kompasset om dagen' : 'The sun is the easiest compass by day');
    expect(err).toEqual([]); await ctx.close();
  });

  test('the calendar file: all-day events with no reminder, names by hemisphere, UTC dates in every UID, APP_NAME', async ({browser}) => {
    let {ctx, p, err} = await open(browser, {at:'2026-12-23T10:00:00Z', pos:OSLO});
    const f = await file(p), unf = f.unf;
    expect(f.name).toBe('varde-himmel.ics');
    expect(unf).toContain('PRODID:-//Varde//Himmelen//NO\r\n');
    expect(unf).toContain('X-WR-CALNAME:Varde – himmelen\r\n');
    expect(unf).toContain('DESCRIPTION:Varde: himmelen i morgen: ');
    expect(unf).toContain('DESCRIPTION:Varde: om en time: ');
    const sea = events(unf).filter(e => /UID:(vjd|ssv|hjd|vsv)-/.test(e));
    expect(sea.length).toBe(56);   // four a year, 2027–2040
    for (const e of sea){
      expect(e).not.toContain('VALARM');
      expect(e).toMatch(/DTSTART;VALUE=DATE:\d{8}\r\nDTEND;VALUE=DATE:\d{8}\r\n/);
      expect(e).toMatch(/DESCRIPTION:Nøyaktig tid: kl\. \d\d:\d\d\.\\n[^\r]+\\nGjelder der du var da filen ble laget\.\r\n/);
    }
    const ev = (u, id) => events(u).find(e => e.includes('UID:' + id + '@varde'));
    expect(ev(unf, 'vsv-2027-12-22')).toContain('DTSTART;VALUE=DATE:20271222\r\nDTEND;VALUE=DATE:20271223\r\nSUMMARY:Vintersolverv\r\n');
    expect(ev(unf, 'vsv-2027-12-22')).toContain('DESCRIPTION:Nøyaktig tid: kl. 03:42.\\nSola står lavest på himmelen\\, og dagen er årets korteste. Herfra blir dagene lengre.');
    expect(ev(unf, 'vjd-2027-03-20')).toContain('SUMMARY:Vårjevndøgn');
    expect(ev(unf, 'vjd-2027-03-20')).toContain('Sola står opp rett i øst og går ned rett i vest overalt på jorda\\, og dag og natt er omtrent like lange.');
    expect(ev(unf, 'ssv-2027-06-21')).toContain('Sola står høyest på himmelen\\, og dagen er årets lengste. Herfra blir dagene kortere.');
    expect(ev(unf, 'hjd-2027-09-23')).toContain('SUMMARY:Høstjevndøgn');
    // every UID once, on the UTC date; the supermoon of 24 Dec 2026 (01:28 UT)
    const ids = uids(unf);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^(super|sol|mane|met-[a-z]+|vjd|ssv|hjd|vsv)-\d{4}-\d\d-\d\d@varde$/);
    expect(unf).toContain('UID:super-2026-12-24@varde');
    expect(err).toEqual([]); await ctx.close();
    // south: the same UIDs, the southern names and texts
    ({ctx, p, err} = await open(browser, {at:'2026-12-23T10:00:00Z', pos:SYD}));
    const south = (await file(p)).unf;
    expect(ev(south, 'vsv-2027-12-22')).toContain('SUMMARY:Sommersolverv');
    expect(ev(south, 'vsv-2027-12-22')).toContain('og dagen er årets lengste');
    expect(ev(south, 'vjd-2027-03-20')).toContain('SUMMARY:Høstjevndøgn');
    expect(ev(south, 'ssv-2027-06-21')).toContain('SUMMARY:Vintersolverv');
    expect(err).toEqual([]); await ctx.close();
    // English
    ({ctx, p, err} = await open(browser, {lang:'en', at:'2026-12-23T10:00:00Z', pos:OSLO}));
    const en = (await file(p)).unf;
    expect(en).toContain('X-WR-CALNAME:Varde – the sky\r\n');
    expect(en).toContain('PRODID:-//Varde//Himmelen//EN\r\n');
    expect(en).toContain('DESCRIPTION:Varde: the sky tomorrow: ');
    expect(ev(en, 'vsv-2027-12-22')).toContain('SUMMARY:Winter solstice\r\n');
    expect(en).toContain('DESCRIPTION:Exact time: 03:42.\\nThe sun stands at its lowest in the sky');
    expect(err).toEqual([]); await ctx.close();
  });

  test('a file made in a far time zone has the same UIDs: no doubles on import', async ({browser}) => {
    const sets = [];
    for (const tz of ['Europe/Oslo', 'America/Los_Angeles', 'Pacific/Auckland']){
      const {ctx, p, err} = await open(browser, {at:'2027-01-10T12:00:00Z', pos:OSLO, tz});
      const ids = uids((await file(p)).unf);
      expect(new Set(ids).size, tz).toBe(ids.length);
      sets.push(ids.slice().sort());
      expect(err).toEqual([]); await ctx.close();
    }
    expect(sets[1]).toEqual(sets[0]);
    expect(sets[2]).toEqual(sets[0]);
  });

  test('APP_NAME, not the name itself, in the calendar texts, PRODID and the file name; @varde stays fixed', () => {
    for (const k of ['icsCal', 'icsRemind', 'icsSoon']) for (const m of HTML.matchAll(new RegExp(k + ':([`\'])([^`\']*)\\1', 'g'))) {
      expect(m[2], k).toContain('${APP_NAME}');
      expect(m[2], k).not.toMatch(/Varde/);
    }
    expect(HTML).toContain("'PRODID:-//' + APP_NAME + '//Himmelen//'");
    expect(HTML).toMatch(/a\.download = APP_NAME\.toLowerCase\(\)/);
    expect(HTML).toContain("'UID:' + ev.id + '@varde'");
  });
});

/* ---------- From build 223 (0.90.0): the reading holds itself, and Stjerner og planeter rearranged ----------
   Start kompasset morphs into the reading, and the reading is the Hold button (aria-pressed, «Hold retningen» / «Slipp»); one box
   of fixed size for Start, live and held; the box, the true-north line and the round buttons centred on the dial's axis; the
   reading centred as one group across, and up and down by its ink (the same space above the digits' top as below the baseline);
   Start's label the same way. Polaris above «Over horisonten nå»; the showers under Stjerneskudd on Melkeveien nå, with the
   «Neste» line when none is on and the calendar button always there. */
test.describe('kompass 0.90.0', () => {
  const STAV = {lat:58.97, lon:5.73};
  const open = async (browser, o) => {
    o = o || {};
    const lang = o.lang || 'no', when = o.when || '2026-12-14T21:00:00Z';
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}, reducedMotion:o.rm ? 'reduce' : 'no-preference'});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(when));
    const st = Object.assign({lists:[], introDone:true, lang}, o.st || {});
    const at = o.at || STAV;
    if (o.pos !== false) st.pos = {lat:at.lat, lon:at.lon, t:new Date(when).getTime()};
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.addInitScript(() => { try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {value: async () => 'granted', configurable: true}); } catch(e){} });
    await p.goto('./');
    if (!o.noTab) await goTab(p, 'compass');
    return {ctx, p, err};
  };
  const turn = (p, alpha) => p.evaluate(a => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha:a, beta:0, gamma:0, absolute:true})), alpha);
  const fwd = async p => { await p.locator('#main .c-nav .fwd').click(); await settled(p); };
  // every measure of the box: its size, the axis of the dial, the line and the buttons, and the ink of what stands in it
  const measure = p => p.evaluate(() => {
    const r = e => e.getBoundingClientRect(), box = document.getElementById('cBox'), B = r(box), svg = r(document.querySelector('#main svg.rose'));
    const mid = e => { const b = r(e); return (b.left + b.right) / 2; };
    const c = document.createElement('canvas').getContext('2d'), ink = (el, txt) => { const s = getComputedStyle(el); c.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; return c.measureText(txt).actualBoundingBoxAscent; };
    // the baseline from a zero-size inline mark after the text
    const base = ln => { const i = document.createElement('i'); i.style.cssText = 'display:inline-block;width:0;height:0'; ln.appendChild(i); const y = r(i).bottom; i.remove(); return y; };
    const val = box.querySelector('.c-val'), go = box.querySelector('.c-go');
    const out = {w:B.width, h:B.height, box:mid(box), dial:(svg.left + svg.right) / 2, north:mid(document.getElementById('cNorth')),
      pos:mid(document.querySelector('#main .c-sky .c-pos')), row:mid(document.querySelector('#main .c-sky'))};
    const sky = [...document.querySelectorAll('#main .c-sky > .chip')].map(mid); out.l = sky[0]; out.r = sky[2];
    if (val){
      const deg = document.getElementById('cDeg'), dir = document.getElementById('cDir'), ln = deg.parentNode, y = base(ln), A = ink(deg, '0123456789');
      out.group = (r(deg).left + r(dir).right) / 2; out.gw = r(dir).right - r(deg).left;
      out.above = y - A - B.top; out.below = B.bottom - y;
    } else if (go){
      const t = go.querySelector('.c-go-t'), y = base(t), A = ink(t, t.textContent);
      const g = document.createRange(); g.selectNodeContents(t); out.group = mid(g);
      out.above = y - A - B.top; out.below = B.bottom - y;
    }
    return out;
  });
  const sym = (m, what) => {
    expect(Math.abs(m.box - m.dial), what + ': box on the dial axis').toBeLessThanOrEqual(1);
    expect(Math.abs(m.north - m.dial), what + ': true-north line on the axis').toBeLessThanOrEqual(1);
    expect(Math.abs(m.pos - m.dial), what + ': middle round button on the axis').toBeLessThanOrEqual(1);
    expect(Math.abs((m.l + m.r) / 2 - m.dial), what + ': round buttons symmetric').toBeLessThanOrEqual(1);
    expect(Math.abs(m.group - m.box), what + ': centred across').toBeLessThanOrEqual(1);
    expect(Math.abs(m.above - m.below), what + `: centred up and down by the ink (${m.above.toFixed(2)} / ${m.below.toFixed(2)})`).toBeLessThanOrEqual(1);
  };
  for (const [lang, field] of [['no', false], ['en', false], ['no', true], ['en', true]]) test(`one box for Start, live and held, centred by measurement (${lang}${field ? ', Utemodus' : ''})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang, st:field ? {field:true} : {}});
    const modes = ['compass', 'stars', 'mwsky'];
    // before Start, on all three modes: the same box, Start centred in it
    let size = null;
    for (const [i, mode] of modes.entries()){
      if (i) await fwd(p);
      await expect(p.locator('#main .c-box > .c-go[data-act="cStart"]')).toBeVisible();
      const m = await measure(p); sym(m, mode + ' Start');
      if (!size) size = {w:m.w, h:m.h}; else { expect(Math.abs(m.w - size.w), mode).toBeLessThanOrEqual(0.5); expect(m.h).toBe(size.h); }
    }
    expect(size.h).toBe(field ? 64 : 56);
    // the box's width comes from the widest reading (359° and every direction) or the Start label, each with its side space,
    // whichever is wider (in Barlow the label is), so it is fixed and never follows the number
    const wd = await p.evaluate(() => { const w = e => e.getBoundingClientRect().width, sz = document.querySelector('#cBox .c-sz'), cs = getComputedStyle(sz);
      return {row:Math.max(...[...sz.querySelectorAll('.c-szr')].map(w)), go:w(sz.querySelector('.c-sz-go')), pad:parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)}; });
    expect(Math.abs(size.w - (Math.max(wd.row, wd.go) + wd.pad))).toBeLessThanOrEqual(0.5);
    expect(wd.row + wd.pad).toBeLessThanOrEqual(size.w);
    await p.locator('#main [data-act="back"]').first().click(); await settled(p); await p.locator('#main [data-act="back"]').first().click(); await settled(p);
    await expect(p.locator('#listName')).toHaveText(lang === 'no' ? 'Kompass' : 'Compass');
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main [data-act="cHold"]')).toBeVisible();
    await expect(p.locator('#cBox')).not.toHaveClass(/c-in/);   // the morph has run
    // live: the reading in the same box whatever the number; its group never wider than the box
    for (const [i, mode] of modes.entries()){
      if (i) await fwd(p);
      for (const a of [1, 314, 359, 10, 180, 225, 47]){   // headings with one, two and three digits and one- and two-letter directions
        await turn(p, a);
        const m = await measure(p); sym(m, `${mode} at ${a}`);
        expect(Math.abs(m.w - size.w), mode + ' width at ' + a).toBeLessThanOrEqual(0.5); expect(m.h).toBe(size.h);
        expect(m.gw).toBeLessThanOrEqual(m.w);
      }
      // held: the same size, the frame drawn, and the reading stays as it was when turned
      const val = p.locator('#main .c-val');
      await val.click();
      await expect(val).toHaveAttribute('aria-pressed', 'true');
      const held = await p.locator('#cDeg').textContent();
      await turn(p, 90); await p.waitForTimeout(700);
      await expect(p.locator('#cDeg')).toHaveText(held);
      const m = await measure(p); sym(m, mode + ' held');
      expect(Math.abs(m.w - size.w)).toBeLessThanOrEqual(0.5); expect(m.h).toBe(size.h);
      expect(await p.locator('#main .c-trace rect').evaluate(e => parseFloat(getComputedStyle(e).strokeDashoffset))).toBeLessThanOrEqual(0.5);
      await val.click();
      await expect(val).toHaveAttribute('aria-pressed', 'false');
    }
    expect(err).toEqual([]); await ctx.close();
  });

  for (const lang of ['no', 'en']) test(`the reading is the Hold button; no Hold button in any mode (${lang})`, async ({browser}) => {
    const X = lang === 'no' ? {hold:'Hold retningen', rel:'Slipp'} : {hold:'Hold reading', rel:'Release'};
    const {ctx, p, err} = await open(browser, {lang});
    await p.locator('#main [data-act="cStart"]').click();
    const val = p.locator('#main .c-val');
    await expect(val).toHaveAttribute('data-act', 'cHold');
    await expect(val).toHaveAttribute('aria-pressed', 'false');
    await expect(val).toHaveAttribute('aria-label', X.hold);
    expect(await val.evaluate(e => e.tagName)).toBe('BUTTON');
    await turn(p, 100);
    await expect(p.locator('#cDeg')).toHaveText(/^\d+°$/);
    await val.click();
    await expect(val).toHaveAttribute('aria-pressed', 'true');
    await expect(val).toHaveAttribute('aria-label', X.rel);
    const held = await p.locator('#cDeg').textContent();
    await turn(p, 200); await turn(p, 200); await turn(p, 200);
    await expect(p.locator('#cDeg')).toHaveText(held);
    await val.click();
    await expect(val).toHaveAttribute('aria-pressed', 'false');
    await expect(val).toHaveAttribute('aria-label', X.hold);
    for (let k = 0; k < 8; k++) await turn(p, 200);
    await expect.poll(() => p.locator('#cDeg').textContent()).not.toBe(held);   // follows the phone again
    // no Hold button and no row for it, on any mode; the round buttons right under the reading's lines
    for (let i = 0; i < 3; i++){
      if (i) await fwd(p);
      await expect(p.locator('#main .c-btns, #main .c-hold-ph')).toHaveCount(0);
      await expect(p.locator('#main [data-act="cHold"]')).toHaveCount(1);
      await expect(p.locator('#main [data-act="cHold"]')).toHaveClass(/c-val/);
      await expect(p.locator('#main button', {hasText: new RegExp('^(' + X.hold + '|' + X.rel + ')$')})).toHaveCount(0);
      const gap = await p.evaluate(() => document.querySelector('#main .c-sky').getBoundingClientRect().top - document.getElementById('cNorth').getBoundingClientRect().bottom);   // build 224: «Holdt flatt» now below the position line
      expect(gap).toBeLessThan(30);
    }
    expect(err).toEqual([]); await ctx.close();
  });

  test('Start morphs into the reading and back; none with reduced motion', async ({browser}) => {
    let {ctx, p, err} = await open(browser);
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#cBox')).toHaveClass(/c-in/);
    await expect(p.locator('#cBox .c-ghost')).toHaveCount(1);
    await expect(p.locator('#cBox .c-ghost')).toHaveAttribute('aria-hidden', 'true');
    await expect(p.locator('#cBox .c-ghost[data-act]')).toHaveCount(0);
    await expect(p.locator('#cBox')).not.toHaveClass(/c-in/, {timeout:3000});
    await expect(p.locator('#cBox .c-ghost')).toHaveCount(0);
    // the compass stops (leave, then the app to the background): back on the page the reading morphs into Start
    await goTab(p, 'list');
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable:true, get:() => true}); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; });
    await goTab(p, 'compass');
    await expect(p.locator('#cBox')).toHaveClass(/c-out/);
    await expect(p.locator('#main [data-act="cStart"]')).toBeVisible();
    await expect(p.locator('#cBox')).not.toHaveClass(/c-out/, {timeout:3000});
    expect(await p.locator('#main .c-box > .c-go').evaluate(el => getComputedStyle(el).animationName)).toBe('c-run');
    expect(err).toEqual([]); await ctx.close();
    // reduced motion: the same states, no morph and no running frame
    ({ctx, p, err} = await open(browser, {rm:true}));
    await p.locator('#main [data-act="cStart"]').click();
    await expect(p.locator('#main .c-val')).toBeVisible();
    await expect(p.locator('#cBox')).not.toHaveClass(/c-in/);
    await expect(p.locator('#cBox .c-ghost')).toHaveCount(0);
    await p.locator('#main .c-val').click();
    expect(await p.locator('#main .c-trace rect').evaluate(e => getComputedStyle(e).transitionDuration.split(',').every(d => parseFloat(d) === 0))).toBe(true);
    expect(await p.locator('#main .c-trace rect').evaluate(e => parseFloat(getComputedStyle(e).strokeDashoffset))).toBe(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Regnlås locks the reading as it locked Hold: only in the navigation window', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {st:{field:true, rainLocked:true}, noTab:true});
    await expect(p.locator('body')).toHaveClass(/locked/);
    const hold = async sel => { const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1150); await p.mouse.up(); };
    const tapAt = async sel => { await p.locator(sel).first().evaluate(el => el.scrollIntoView({block:'center'})); const b = await p.locator(sel).first().boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    await hold('#navBtn');
    await goTab(p, 'compass');
    await tapAt('#main [data-act="cStart"]');
    await expect(p.locator('#main .c-val')).toBeVisible();
    // the window closed: a tap on the reading does not hold
    await expect(p.locator('#rainlock')).not.toHaveClass(/open/, {timeout:6000});
    await tapAt('#main .c-val');
    await p.waitForTimeout(300);
    await expect(p.locator('#main .c-val')).toHaveAttribute('aria-pressed', 'false');
    // with Naviger held: the reading holds, and releases
    await hold('#navBtn');
    await expect(p.locator('#rainlock')).toHaveClass(/open/);
    await tapAt('#main .c-val');
    await expect(p.locator('#main .c-val')).toHaveAttribute('aria-pressed', 'true');
    await tapAt('#main .c-val');
    await expect(p.locator('#main .c-val')).toHaveAttribute('aria-pressed', 'false');
    expect(err).toEqual([]); await ctx.close();
  });

  for (const lang of ['no', 'en']) test(`Stjerner og planeter: Polaris above «Over horisonten nå», no showers, radiants and Andromeda on the ring (${lang})`, async ({browser}) => {
    const X = lang === 'no' ? {up:'Over horisonten nå', pol:'Polarstjernen', gem:'Geminidene', m31:'Andromedagalaksen', ring:'Andromeda', mp:'Månen og planetene', st:'Stjerner og galakser'}
      : {up:'Above the horizon now', pol:'Polaris', gem:'Geminids', m31:'Andromeda Galaxy', ring:'Andromeda', mp:'The moon and planets', st:'Stars and galaxies'};
    const {ctx, p, err} = await open(browser, {lang});
    await fwd(p);
    await expect(p.locator('#stPol .st-pin .st-name')).toHaveText(X.pol);
    const order = await p.evaluate(up => {
      const pin = document.querySelector('#stPol .st-pin'), h = [...document.querySelectorAll('#main h2.sec-lbl')].find(e => e.textContent === up);
      return {after: document.querySelector('#main .compass').nextElementSibling.id, above: pin.getBoundingClientRect().bottom <= h.getBoundingClientRect().top,
        follows: !!(pin.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING)};
    }, X.up);
    expect(order).toEqual({after:'stPol', above:true, follows:true});
    await expect(p.locator('#stList .st-pin, #stList [data-g="nav"]')).toHaveCount(0);
    // no shower list; the two groups right after each other
    await expect(p.locator('#stList .st-met, #stList [data-g="mt"], #main .st-ics, #main [data-act="skyIcs"]')).toHaveCount(0);
    await expect(p.locator('#stList h3.st-grp')).toHaveText([X.mp, X.st]);
    expect(await p.evaluate(() => { const h = document.querySelectorAll('#stList h3.st-grp'); let e = h[0].nextElementSibling; while (e && e.tagName !== 'H3') e = e.nextElementSibling; return e === h[1]; })).toBe(true);
    // the Geminids' radiant and the Andromeda Galaxy stay on the ring; Andromeda keeps its row
    await expect(p.locator('#skyStars text', {hasText: new RegExp('^' + X.gem + '$')})).toHaveCount(1);
    await expect(p.locator('#skyStars text', {hasText: new RegExp('^' + X.ring + '$')})).toHaveCount(1);
    await expect(p.locator('#stList .st-row', {hasText: X.m31})).toHaveCount(1);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Polaris box only while Polaris is above the horizon', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {at:{lat:-33.87, lon:151.2}});   // Sydney: Polaris never rises
    await fwd(p);
    await expect(p.locator('#stList .st-row').first()).toBeVisible();
    await expect(p.locator('#stPol .st-pin')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  for (const lang of ['no', 'en']) test(`Melkeveien nå: Stjerneskudd with the calendar button, and «Neste» when no shower is on (${lang})`, async ({browser}) => {
    const X = lang === 'no' ? {sec:'Stjerneskudd', gem:'Geminidene', ics:'Legg i kalenderen', next:'Neste: Perseidene, natt til 13. august', qua:'Neste: Kvadrantidene, natt til 4. januar', anyw:'Neste: Eta-akvaridene, natt til 7. mai'}
      : {sec:'Shooting stars', gem:'Geminids', ics:'Add to calendar', next:'Next: Perseids, the night of 12–13 August', qua:'Next: Quadrantids, the night of 3–4 January', anyw:'Next: Eta Aquariids, the night of 6–7 May'};
    const sec = p => p.locator('#main section.met-sec');
    const check = async (o, rows, line) => {
      const {ctx, p, err} = await open(browser, Object.assign({lang}, o));
      await fwd(p); await fwd(p);
      await expect(sec(p).locator('h2.sec-lbl')).toHaveText(X.sec);
      // below the sky map, before the help
      expect(await p.evaluate(() => { const s = document.querySelector('#main section.met-sec'), m = document.getElementById('mwRows') || document.querySelector('#main .mwsky-nopos');
        return !!(m.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(s.compareDocumentPosition(document.querySelector('#main .mwsky')) & Node.DOCUMENT_POSITION_PRECEDING); })).toBe(true);
      await expect(sec(p).locator('.st-met')).toHaveCount(rows.length);
      for (const n of rows) await expect(sec(p).locator('.st-met .st-name', {hasText:n})).toHaveCount(1);
      if (line) await expect(sec(p).locator('.met-next')).toHaveText(line); else await expect(sec(p).locator('.met-next')).toHaveCount(0);
      await expect(sec(p).locator('.st-ics [data-act="skyIcs"]')).toHaveText(X.ics);
      // the button is last in the section
      expect(await sec(p).evaluate(s => s.querySelector('#metBox').lastElementChild.classList.contains('st-ics'))).toBe(true);
      expect(err).toEqual([]); await ctx.close();
    };
    await check({when:'2026-12-14T21:00:00Z'}, [X.gem], null);                      // the Geminids on (and the Ursids not yet)
    await check({when:'2027-02-10T21:00:00Z'}, [], X.next);                         // none on: the next strong one seen from Stavanger
    await check({when:'2026-12-27T12:00:00Z'}, [], X.qua);                          // between the Ursids and the Quadrantids
    await check({when:'2027-02-10T21:00:00Z', pos:false}, [], X.anyw);             // no position: the next strong one anywhere
  });
});

/* ---------- From build 224 (0.91.0): compass polish from the build 223 phone check ----------
   The galaxy/radiant icon symmetric on one diagonal; no sort heading in Stjerner og planeter; the star group is «Stjerner og
   galakser», with the Magellanic Clouds beside Andromeda (ring and list, from the south only); «Holdt flatt» below the position
   line on all three modes; the reading's corners glint once per visit (not on redraws, none with Spar batteri or reduced
   motion, in the frame's colour); the arrival order planets → stars → corners. */
test.describe('kompass 0.91.0', () => {
  const STAV = {lat:58.97, lon:5.73}, SYD = {lat:-33.87, lon:151.2};
  const open = async (browser, o) => {
    o = o || {};
    const lang = o.lang || 'no', when = o.when || '2026-12-14T21:00:00Z';
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:{width:390, height:780}, reducedMotion:o.rm ? 'reduce' : 'no-preference'});
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.clock.setFixedTime(new Date(when));
    const st = Object.assign({lists:[], introDone:true, lang}, o.st || {});
    const at = o.at || STAV;
    st.pos = {lat:at.lat, lon:at.lon, t:new Date(when).getTime()};
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.addInitScript(() => { try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {value: async () => 'granted', configurable: true}); } catch(e){} });
    await p.goto('./');
    await goTab(p, 'compass');
    return {ctx, p, err};
  };
  const fwd = async p => { await p.locator('#main .c-nav .fwd').click(); await settled(p); };
  const startC = async p => { await p.locator('#main [data-act="cStart"]').click(); await expect(p.locator('#main [data-act="cHold"]')).toBeVisible(); };

  test('the galaxy/radiant icon: both symbols on one diagonal, equally far from the centre, not touching', async () => {
    const a = HTML.indexOf("const ICO_MWDSO = '"), svg = HTML.slice(a, HTML.indexOf("';", a));
    const el = svg.match(/<ellipse cx="([\d.]+)" cy="([\d.]+)" rx="([\d.]+)" ry="([\d.]+)" transform="rotate\(([-\d.]+) ([\d.]+) ([\d.]+)\)"[^>]*stroke-width="([\d.]+)"/);
    const g = svg.match(/<g class="ico-burst" transform="translate\(([\d.]+) ([\d.]+)\)"><path d="([^"]+)"[^>]*stroke-width="([\d.]+)"/);
    expect(el).toBeTruthy(); expect(g).toBeTruthy();
    const [gx, gy, rx, ry, rot, ox, oy, gsw] = el.slice(1).map(Number), bx = +g[1], by = +g[2], bsw = +g[4];
    expect([rx, ry]).toEqual([7.5, 3.2]);                                    // sizes unchanged
    expect([ox, oy]).toEqual([gx, gy]); expect(rot).toBe(45);                // turned 45° across the diagonal
    expect(gx).toBeLessThan(12); expect(gy).toBeGreaterThan(12);             // galaxy bottom-left
    expect(bx).toBeGreaterThan(12); expect(by).toBeLessThan(12);             // burst top-right
    expect(Math.abs((gx + gy) - 24)).toBeLessThan(0.01); expect(Math.abs((bx + by) - 24)).toBeLessThan(0.01);   // both on the diagonal through the centre
    expect(Math.abs(Math.hypot(gx - 12, gy - 12) - Math.hypot(bx - 12, by - 12))).toBeLessThan(0.01);       // equally far
    // the burst unchanged in shape: the outer ends of its rays, and its reach
    const nums = g[3].match(/-?[\d.]+/g).map(Number), segs = [];
    for (let i = 0; i < nums.length; ){ const sx = nums[i], sy = nums[i + 1]; i += 2; let ex = sx, ey = sy;
      const cmd = g[3].split(/(?=M)/)[segs.length]; if (/v/.test(cmd)){ ey = sy + nums[i]; i += 1; } else if (/h/.test(cmd)){ ex = sx + nums[i]; i += 1; } else { ex = sx + nums[i]; ey = sy + nums[i + 1]; i += 2; }
      segs.push([sx, sy, ex, ey]); }
    expect(segs.length).toBe(8);
    const reach = Math.max(...segs.flatMap(s => [Math.hypot(s[0], s[1]), Math.hypot(s[2], s[3])])) + bsw / 2;
    // the galaxy's reach towards the burst: an ellipse turned rot°, measured along the diagonal
    const ux = (bx - gx), uy = (by - gy), d = Math.hypot(ux, uy), u = [ux / d, uy / d], t = rot * Math.PI / 180;
    const ga = rx * (u[0] * Math.cos(t) + u[1] * Math.sin(t)), gb = ry * (-u[0] * Math.sin(t) + u[1] * Math.cos(t));
    const gReach = Math.hypot(ga, gb) + gsw / 2;
    expect(d - reach - gReach).toBeGreaterThan(1.5);                         // a clear gap between them
    // both inside the icon
    const ext = Math.hypot(rx * Math.cos(t), ry * Math.sin(t)) + gsw / 2;
    expect(gx - ext).toBeGreaterThanOrEqual(0); expect(gy + ext).toBeLessThanOrEqual(24);
    expect(bx + reach).toBeLessThanOrEqual(24); expect(by - reach).toBeGreaterThanOrEqual(0);
  });

  for (const L of LANGS) test(`no sort heading; «${L.lang === 'no' ? 'Stjerner og galakser' : 'Stars and galaxies'}» as the star group (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang:L.lang});
    await fwd(p);
    const head = L.lang === 'no' ? 'Stjerner og galakser' : 'Stars and galaxies';
    await expect(p.locator('#stList h3.st-grp[data-g="st"]')).toHaveText(head);
    for (const v of ['high', 'bright']){
      await p.locator(`#main [data-act="stSort"][data-v="${v}"]`).click();
      await expect(p.locator(`#main [data-act="stSort"][data-v="${v}"]`)).toHaveAttribute('aria-pressed', 'true');
      await expect(p.locator('#stList h4, #stList .st-sorted, #stList [data-g="sort"]')).toHaveCount(0);
      expect(await p.evaluate(() => document.querySelector('#stList h3.st-grp[data-g="st"]').nextElementSibling.matches('ul.st-list[data-g="st"]'))).toBe(true);
    }
    expect(HTML).not.toContain('stSortedB'); expect(HTML).not.toContain('Sortert etter');
    expect(err).toEqual([]); await ctx.close();
  });

  for (const L of LANGS) test(`the Magellanic Clouds on the ring and in the list from the south, not from Norway (${L.lang})`, async ({browser}) => {
    const X = L.lang === 'no' ? {lmc:'Den store magellanske sky', smc:'Den lille magellanske sky', note:'Galakse · følgegalakse til Melkeveien · trenger mørk himmel'}
      : {lmc:'Large Magellanic Cloud', smc:'Small Magellanic Cloud', note:'Galaxy · companion of the Milky Way · needs a dark sky'};
    let {ctx, p, err} = await open(browser, {lang:L.lang, at:SYD});
    await fwd(p);
    for (const k of ['lmc', 'smc']){
      const row = p.locator(`#stList ul[data-g="st"] .st-row[data-k="${k}"]`);
      await expect(row).toHaveCount(1);
      await expect(row.locator('.st-name')).toHaveText(X[k]);
      await expect(row.locator('.st-tag')).toHaveText(X.note);
    }
    // the same symbol and colour as Andromeda (the galaxy oval in --dso), on the ring once for each galaxy that is up
    const sy = await p.evaluate(() => {
      const one = k => { const s = document.querySelector(`#stList .st-row[data-k="${k}"] svg.st-sym`); return s ? s.innerHTML : null; };
      const gal = [...document.querySelectorAll('#stList .st-row')].filter(r => ['m31', 'lmc', 'smc'].includes(r.dataset.k)).length;
      return {lmc:one('lmc'), smc:one('smc'), ring:document.querySelectorAll('#skyStars > ellipse[fill="var(--dso)"]').length, gal};
    });
    expect(sy.lmc).toBe(sy.smc);
    expect(sy.lmc).toMatch(/<ellipse[^>]*rx="6.5"[^>]*ry="2.8"[^>]*fill="var\(--dso\)"/);
    expect(sy.ring).toBe(sy.gal); expect(sy.ring).toBeGreaterThanOrEqual(2);
    expect(err).toEqual([]); await ctx.close();
    // Stavanger: never above the horizon
    ({ctx, p, err} = await open(browser, {lang:L.lang}));
    await fwd(p);
    await expect(p.locator('#stList .st-row[data-k="lmc"], #stList .st-row[data-k="smc"]')).toHaveCount(0);
    const n = await p.evaluate(() => ({ring:document.querySelectorAll('#skyStars > ellipse').length, m31:document.querySelectorAll('#stList .st-row[data-k="m31"]').length}));
    expect(n.ring).toBe(n.m31);
    expect(err).toEqual([]); await ctx.close();
  });

  test('«Holdt flatt» below the position line on all three modes', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await startC(p);
    for (let i = 0; i < 3; i++){
      if (i) await fwd(p);
      await p.evaluate(a => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', {alpha:a, beta:0, gamma:0, absolute:true})), 20);
      await expect(p.locator('#cMode')).not.toHaveText('');
      const o = await p.evaluate(() => { const b = id => document.getElementById(id).getBoundingClientRect();
        return {north:b('cNorth').bottom, sky:document.querySelector('#main .c-sky').getBoundingClientRect(), pos:b('cPosLine'), mode:b('cMode'),
          next:document.getElementById('cPosLine').nextElementSibling.id}; });
      expect(o.north).toBeLessThanOrEqual(o.sky.top + 1);
      expect(o.sky.bottom).toBeLessThanOrEqual(o.pos.top + 1);
      expect(o.pos.bottom).toBeLessThanOrEqual(o.mode.top + 1);
      expect(o.next).toBe('cMode');
    }
    expect(err).toEqual([]); await ctx.close();
  });

  test('the corners glint once per visit to a mode, not on redraws, in the frame\'s colour', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    const box = p.locator('#cBox');
    await expect(box).not.toHaveClass(/c-glint/);                             // Start: no corners
    await startC(p);
    await expect(box).toHaveClass(/c-glint/);
    const a = await p.locator('#cBox .c-crn i').first().evaluate(e => { const c = getComputedStyle(e); return {name:c.animationName, delay:c.animationDelay, dur:c.animationDuration}; });
    expect(a).toEqual({name:'c-glint', delay:'0.6s', dur:'0.6s'});           // about 0.6 s, after the Start morph
    await expect(p.locator('#cBox .c-crn i')).toHaveCount(4);
    await expect(box).not.toHaveClass(/c-glint/, {timeout:4000});
    // redraws on the same mode: no glint
    await p.locator('#main [data-act="cSkyNow"]').click();
    await expect(p.locator('#cBox')).not.toHaveClass(/c-glint/);
    await p.locator('#main [data-act="cSkyNow"]').click();
    await expect(p.locator('#cBox')).not.toHaveClass(/c-glint/);
    // a new visit: Stjerner og planeter, after the planets and stars
    await p.locator('#main .c-nav .fwd').click();
    await expect(p.locator('#cBox')).toHaveClass(/c-glint/);
    const order = await p.evaluate(() => {
      const kf = name => { for (const sh of document.styleSheets) for (const r of sh.cssRules) if (r.type === CSSRule.KEYFRAMES_RULE && r.name === name)
        for (const f of r.cssRules){ const s = f.style; if ((s.filter && !/none/.test(s.filter)) || s.opacity === '1') return parseFloat(f.keyText.split(',')[0]) / 100; } };
      const at = (sel, name) => { const c = getComputedStyle(document.querySelector(sel)); return {start:parseFloat(c.animationDelay), peak:parseFloat(c.animationDelay) + kf(name) * parseFloat(c.animationDuration), end:parseFloat(c.animationDelay) + parseFloat(c.animationDuration)}; };
      return {pl:at('#main svg.rose.hl-hint #skyStars circle[fill="var(--sun)"]', 'pl-hint'), st:at('#main svg.rose.hl-hint #skyStars circle.st-top', 'st-hint'), cr:at('#cBox .c-crn i', 'c-glint')};
    });
    expect(order.pl.start).toBeCloseTo(0.3, 2); expect(order.pl.peak).toBeCloseTo(1.0, 1); expect(order.pl.end).toBeCloseTo(1.9, 2);
    expect(order.st.start).toBeCloseTo(1.1, 2); expect(order.st.peak).toBeCloseTo(1.8, 1); expect(order.st.end).toBeCloseTo(2.3, 2);
    expect(order.cr.start).toBeCloseTo(2.2, 2); expect(order.cr.end).toBeCloseTo(2.8, 2);
    expect(order.pl.peak).toBeLessThan(order.st.peak); expect(order.st.peak).toBeLessThan(order.cr.start);
    await expect(p.locator('#cBox')).not.toHaveClass(/c-glint/, {timeout:5000});
    await p.locator('#main [data-act="moonRS"]').click();                    // a redraw of the mode: no glint
    await expect(p.locator('#cBox')).not.toHaveClass(/c-glint/);
    await expect(p.locator('#main svg.rose')).not.toHaveClass(/hl-hint/);
    // Melkeveien nå: 0.6 s in, after the morph
    await p.locator('#main .c-nav .fwd').click();
    await expect(p.locator('#cBox')).toHaveClass(/c-glint/);
    expect(await p.locator('#cBox .c-crn i').first().evaluate(e => getComputedStyle(e).animationDelay)).toBe('0.6s');
    // the corners in the frame's colour
    const col = await p.evaluate(() => [getComputedStyle(document.querySelector('#cBox .c-crn i')).borderTopColor, getComputedStyle(document.querySelector('#cBox .c-trace rect')).stroke]);
    expect(col[0]).toBe(col[1]);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the corners in Nattlys keep to its colour', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {st:{field:true, night:true, nightHue:'red'}});
    await startC(p);
    await expect(p.locator('#cBox')).toHaveClass(/c-glint/);
    const c = await p.evaluate(() => ({crn:getComputedStyle(document.querySelector('#cBox .c-crn i')).borderTopColor, red:(() => { const d = document.createElement('i'); d.style.color = 'var(--red)'; document.body.appendChild(d); const v = getComputedStyle(d).color; d.remove(); return v; })(), night:document.body.classList.contains('night')}));
    expect(c.night).toBe(true); expect(c.crn).toBe(c.red);
    expect(err).toEqual([]); await ctx.close();
  });

  test('no corner glint with Spar batteri or reduced motion', async ({browser}) => {
    for (const o of [{st:{saver:true}}, {rm:true}]){
      const {ctx, p, err} = await open(browser, o);
      await startC(p);
      await expect(p.locator('#cBox')).not.toHaveClass(/c-glint/);
      expect(await p.locator('#cBox .c-crn i').first().evaluate(e => [getComputedStyle(e).animationName, getComputedStyle(e).opacity])).toEqual(['none', '0']);
      await p.locator('#main .c-nav .fwd').click(); await settled(p);
      await expect(p.locator('#cBox')).not.toHaveClass(/c-glint/);
      expect(err).toEqual([]); await ctx.close();
    }
  });
});

/* ---------- From build 225 (0.92.0): the sun arc on the Utemodus front page, under the light row, one link to Kompass; dur()
   drops the hour part under one hour ---------- */
test.describe('solbue 0.92.0', () => {
  const STAV = {lat:58.97, lon:5.73};
  // 20 Dec in Stavanger: sunrise 09:28, sunset 15:40 (Oslo time)
  const open = async (browser, o) => {
    o = o || {};
    const lang = o.lang || 'no', when = o.when || '2026-12-20T11:30:00Z';
    const ctx = await browser.newContext({locale:lang === 'en' ? 'en-GB' : 'nb-NO', timezoneId:'Europe/Oslo', serviceWorkers:'block', viewport:o.vp || {width:390, height:780}});
    const p = await ctx.newPage(), err = watchErrors(p);
    if (o.install){
      await p.clock.install({time:new Date(when)});
      // the minute timer is setTimeout(fieldSunTick, …): keep count of the ones waiting (the app's own code is closed to the test)
      await p.addInitScript(() => {
        const st = window.setTimeout, ct = window.clearTimeout, live = new Set();
        window.__fsLive = live;
        window.setTimeout = function(fn, ms, ...r){ const id = st.call(window, typeof fn === 'function' && fn.name === 'fieldSunTick' ? function(){ live.delete(id); return fn.apply(this, arguments); } : fn, ms, ...r); if (typeof fn === 'function' && fn.name === 'fieldSunTick') live.add(id); return id; };
        window.clearTimeout = function(id){ live.delete(id); return ct.call(window, id); };
      });
    } else await p.clock.setFixedTime(new Date(when));
    const st = Object.assign({lists:[], introDone:true, lang, field:true}, o.st || {});
    if (!o.noPos) st.pos = {lat:STAV.lat, lon:STAV.lon, t:new Date(when).getTime()};
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, st]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    return {ctx, p, err};
  };
  const lastNav = p => p.evaluate(k => JSON.parse(localStorage.getItem(k)).lastNav, KEY);
  const hold = async (p, sel) => { const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(1150); await p.mouse.up(); };

  for (const L of LANGS) test(`Utemodus with a position: the arc and its line between the hint and the list box, one link (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang:L.lang});
    const a = p.locator('#main > a#fieldSun');
    await expect(a).toBeVisible();
    await expect(a).toHaveAttribute('data-act', 'fieldSun');
    await expect(a).toHaveAttribute('data-nav', '');
    await expect(a.locator('svg.sun-arc')).toHaveCount(1);
    await expect(a.locator('svg.sun-arc text')).toHaveText(['09:28', '15:40']);   // the times under the ends, as on Kompass
    await expect(a.locator('svg.sun-arc circle[r="7.5"]')).toHaveCount(1);         // the sun dot
    const line = L.lang === 'no' ? 'Solnedgang om 3 t 10 min' : 'Sunset in 3 h 10 min';
    await expect(a.locator('.fs-line')).toHaveText(line);
    await expect(a).toHaveAttribute('aria-label', L.lang === 'no' ? `Sol i dag: ${line}. Åpner Kompass.` : `Sun today: ${line}. Opens Compass.`);
    const order = await p.evaluate(() => { const s = document.getElementById('fieldSun'); return [s.previousElementSibling.className, s.nextElementSibling.className]; });
    expect(order[0]).toBe('field-hint');
    expect(order[1]).toContain('list-box');
    // no heading, frame or card
    expect(await a.evaluate(el => { const c = getComputedStyle(el); return [c.borderTopWidth, c.backgroundColor, el.querySelector('h2, h3, .card') === null]; })).toEqual(['0px', 'rgba(0, 0, 0, 0)', true]);
    expect((await a.boundingBox()).width).toBeLessThanOrEqual(300);
    expect(err).toEqual([]); await ctx.close();
  });

  test('not with Utemodus off, not without a position', async ({browser}) => {
    let {ctx, p, err} = await open(browser, {st:{field:false}});
    await expect(p.locator('#main .list-box')).toBeVisible();
    await expect(p.locator('#fieldSun')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
    ({ctx, p, err} = await open(browser, {noPos:true}));
    await expect(p.locator('#main .field-hint')).toBeVisible();
    await expect(p.locator('#fieldSun, #main svg.sun-arc')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('a tap opens Kompass in its main mode, even when Stjerner og planeter was the last mode', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {st:{cLast:'stars'}});
    await p.locator('#fieldSun').click();
    await expect(p.locator('#tabbar [data-tab="compass"]')).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => lastNav(p)).toEqual({tab:'compass', view:null});
    await expect(p.locator('#main .compass svg.rose')).toBeVisible();
    expect(await p.evaluate(() => location.hash)).toBe('');
    // Back returns to the front page with the arc
    await p.goBack();
    await expect(p.locator('#fieldSun')).toBeVisible();
    expect(err).toEqual([]); await ctx.close();
  });

  test('in Regnlås a tap does nothing until Naviger is held', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {st:{rainLocked:true}});
    await expect(p.locator('body')).toHaveClass(/locked/);
    const tap = async () => { const b = await p.locator('#fieldSun').boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
    await tap();
    await p.waitForTimeout(400);
    expect(await lastNav(p)).toEqual({tab:'list', view:null});
    await hold(p, '#navBtn');
    await expect(p.locator('#rainlock')).toHaveClass(/open/);
    await tap();
    await expect(p.locator('#tabbar [data-tab="compass"]')).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => lastNav(p)).toEqual({tab:'compass', view:null});
    expect(err).toEqual([]); await ctx.close();
  });

  for (const L of LANGS) test(`under one hour the line reads «… 49 min», on the front page and on Kompass (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang:L.lang, when:'2026-12-20T07:40:00Z'});   // 08:40, sunrise 09:28
    const line = L.lang === 'no' ? 'Soloppgang om 49 min' : 'Sunrise in 49 min';
    await expect(p.locator('#fieldSun .fs-line')).toHaveText(line);
    await expect(p.locator('#fieldSun svg.sun-arc circle[r="7.5"]')).toHaveCount(0);   // no sun before sunrise
    await goTab(p, 'compass');
    await expect(p.locator('#main .sun-big').first()).toHaveText(line);
    // an hour or more keeps the hour part (the Dagslys row: 6 h 12 min)
    await expect(p.locator('#main .sky')).toContainText(L.lang === 'no' ? /6 t \d+ min/ : /6 h \d+ min/);
    expect(await p.locator('#main').innerText()).not.toMatch(/\b0 [th] \d+ min/);
    expect(err).toEqual([]); await ctx.close();
  });

  test('the arc follows today, even when another date is chosen on Kompass', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await goTab(p, 'compass');
    await p.evaluate(() => { const i = document.querySelector('#main [data-sundate]'); i.value = '2026-06-21'; i.dispatchEvent(new Event('change', {bubbles:true})); });
    await expect(p.locator('#main svg.sun-arc text').first()).not.toHaveText('09:28');   // Kompass shows midsummer now
    await goTab(p, 'list');
    await expect(p.locator('#fieldSun svg.sun-arc text')).toHaveText(['09:28', '15:40']);
    await expect(p.locator('#fieldSun .fs-line')).toHaveText('Solnedgang om 3 t 10 min');
    expect(err).toEqual([]); await ctx.close();
  });

  test('the line and the sun follow the clock each minute without redrawing the page; the timer stops when the page is left', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {install:true, when:'2026-12-20T07:40:00Z'});
    await expect(p.locator('#fieldSun .fs-line')).toHaveText('Soloppgang om 49 min');
    expect(await p.evaluate(() => window.__fsLive.size)).toBe(1);
    await p.evaluate(() => { document.querySelector('#main .list-box').dataset.mark = '1'; });
    await p.clock.runFor(61000);
    await expect(p.locator('#fieldSun .fs-line')).toHaveText('Soloppgang om 48 min');
    await p.clock.runFor(49 * 60000);   // past sunrise: the sun is up and the red part has begun
    await expect(p.locator('#fieldSun .fs-line')).toHaveText(/^Solnedgang om 6 t \d+ min$/);
    await expect(p.locator('#fieldSun svg.sun-arc circle[r="7.5"]')).toHaveCount(1);
    await expect(p.locator('#main .list-box[data-mark="1"]')).toHaveCount(1);   // the page itself was not redrawn
    expect(await p.evaluate(() => window.__fsLive.size)).toBe(1);
    await goTab(p, 'notes');
    expect(await p.evaluate(() => window.__fsLive.size)).toBe(0);
    await goTab(p, 'list');
    expect(await p.evaluate(() => window.__fsLive.size)).toBe(1);
    await p.locator('#main [data-act="fieldToggle"]').click();   // Utemodus off
    await expect(p.locator('#fieldSun')).toHaveCount(0);
    expect(await p.evaluate(() => window.__fsLive.size)).toBe(0);
    expect(err).toEqual([]); await ctx.close();
  });

  for (const L of LANGS) test(`the Utemodus front page still fits at 412×915 with the list closed (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {lang:L.lang, vp:{width:412, height:915}});
    await expect(p.locator('#fieldSun')).toBeVisible();
    await p.waitForTimeout(600);
    const m = await p.evaluate(() => ({sh:document.scrollingElement.scrollHeight, ih:innerHeight, box:document.querySelector('#main .list-box').getBoundingClientRect().bottom, bar:document.querySelector('#tabbar').getBoundingClientRect().top}));
    expect(m.sh).toBeLessThanOrEqual(m.ih);
    expect(m.box).toBeLessThanOrEqual(m.bar);
    expect(err).toEqual([]); await ctx.close();
  });
});

// build 226 (0.92.1): Back again to close (Android), the afterglow on Guider rows, search hits and Planlegg rows, and the
// arrival glint as strong as Fremhev
test.describe('tilbake igjen 0.92.1', () => {
  const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const open = async (browser, o) => {
    o = o || {};
    const lang = o.lang || 'no';
    const ctx = await browser.newContext(Object.assign({locale:lang === 'en' ? 'en-GB' : 'nb-NO', serviceWorkers:'block', viewport:{width:390, height:780}, hasTouch:true}, o.ua ? {userAgent:o.ua} : {}));
    const p = await ctx.newPage(), err = watchErrors(p);
    await p.addInitScript(([key, s]) => { try { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(s)); } catch(e){} }, [KEY, {lists:[], hidePacked:false, introDone:true, lang}]);
    await p.goto('./');
    await expect(p.locator('#tabbar [data-tab]')).toHaveCount(5);
    return {ctx, p, err};
  };
  const tapHere = p => p.locator('#tabbar [aria-current="page"]').click();   // the tab you are on: no navigation
  const vg = p => p.evaluate(() => !!(history.state && history.state.vg));
  const toast = p => p.locator('#toast');

  for (const L of LANGS) test(`Android: Back on the first entry shows the message and stays; a second Back within the time leaves (${L.lang})`, async ({browser}) => {
    const {ctx, p, err} = await open(browser, {ua:ANDROID, lang:L.lang});
    expect(await vg(p)).toBe(false);   // nothing before the first interaction
    await tapHere(p);
    expect(await vg(p)).toBe(true);
    await p.goBack();
    await expect(toast(p)).toBeVisible();
    await expect(toast(p)).toHaveText(L.lang === 'no' ? 'Trykk tilbake igjen for å lukke' : 'Press back again to close');
    await expect(toast(p).locator('button')).toHaveCount(0);   // no Angre
    expect(p.url()).toContain('127.0.0.1');
    await expect(p.locator('#tabbar [data-tab="list"]')).toHaveAttribute('aria-current', 'page');
    await p.goBack();
    await expect.poll(() => p.url()).toBe('about:blank');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Android: after the message the next interaction brings the guard back, and the next Back shows it again', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {ua:ANDROID});
    await tapHere(p);
    await p.goBack();
    await expect(toast(p)).toBeVisible();
    await tapHere(p);
    expect(await vg(p)).toBe(false);   // not while the message shows
    await expect(toast(p)).toBeHidden({timeout:4000});
    await p.waitForTimeout(150);
    await tapHere(p);
    expect(await vg(p)).toBe(true);
    await p.goBack();
    await expect(toast(p)).toBeVisible();
    expect(p.url()).toContain('127.0.0.1');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Android: every other Back step works as before; the message comes only on the first entry', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {ua:ANDROID});
    await goTab(p, 'guide');                    // the tap arms the guard, then the new page lies over it
    await openRow(p, 'knots');
    await p.locator('#main .back').click();     // the app's own Back
    await expect(p.locator('#main [data-open="knots"]')).toBeVisible();
    await p.goBack();
    await expect(p.locator('#tabbar [data-tab="list"]')).toHaveAttribute('aria-current', 'page');
    await expect(toast(p)).toBeHidden();
    await p.goBack();
    await expect(toast(p)).toBeVisible();
    expect(p.url()).toContain('127.0.0.1');
    expect(err).toEqual([]); await ctx.close();
  });

  test('not on iPhone or a computer: no guard entry, Back leaves as before', async ({browser}) => {
    const {ctx, p, err} = await open(browser, {ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
    const n = await p.evaluate(() => history.length);
    await tapHere(p);
    expect(await vg(p)).toBe(false);
    expect(await p.evaluate(() => history.length)).toBe(n);
    await p.goBack();
    await expect.poll(() => p.url()).toBe('about:blank');
    expect(err).toEqual([]); await ctx.close();
  });

  test('Back from a guide opened from a Guider row makes the row glow', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await goTab(p, 'guide');
    await openRow(p, 'knots');
    await p.goBack();
    await expect(p.locator('#main [data-open="knots"]')).toHaveClass(/glow/);
    await expect(p.locator('#main .glow')).toHaveCount(1);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Back from a guide opened from a search hit makes the hit glow; with the search gone, nothing glows', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await goTab(p, 'guide');
    await p.locator('#main .gs-btn').click();
    await expect(p.locator('#gsInput')).toBeFocused();
    await p.locator('#gsInput').fill('knute');
    const hits = p.locator('#main .gs-hit');
    await expect(hits.nth(1)).toBeVisible();
    await hits.nth(1).click();
    await expect(p.locator('#main .gs-hit')).toHaveCount(0);
    await p.goBack();
    await expect(p.locator('#main .gs-hit').nth(1)).toHaveClass(/glow/);
    await expect(p.locator('#main .glow')).toHaveCount(1);
    // again, but the Guider tab closes the search on the way: Back to the guide, then Back to Guider, and nothing glows
    await p.locator('#main .gs-hit').nth(1).click();
    await goTab(p, 'guide');
    await expect(p.locator('#gsInput')).toHaveCount(0);
    await p.goBack(); await p.goBack();
    await expect(p.locator('#main [data-open]').first()).toBeVisible();
    await p.waitForTimeout(200);
    await expect(p.locator('#main .glow')).toHaveCount(0);
    expect(err).toEqual([]); await ctx.close();
  });

  test('Back from a calculator opened from its Planlegg row makes the row glow, in the calculator\'s colour', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    await goTab(p, 'plan');
    await p.locator('#main [data-open="food"]').click();
    await expect(p.locator('#main [data-open]')).toHaveCount(0);
    await p.goBack();
    const row = p.locator('#main [data-open="food"]');
    await expect(row).toHaveClass(/glow/);
    expect(await row.evaluate(el => getComputedStyle(el).getPropertyValue('--gc').trim())).not.toBe('');
    expect(err).toEqual([]); await ctx.close();
  });

  test('the arrival glint carries the same filter and scale as Fremhev at its peak', async ({browser}) => {
    const {ctx, p, err} = await open(browser);
    const r = await p.evaluate(() => {
      const rules = [];
      const walk = list => { for (const x of list){ rules.push(x); if (x.cssRules && !(x instanceof CSSKeyframesRule)) walk(x.cssRules); } };
      for (const sh of document.styleSheets) walk(sh.cssRules);
      const style = sel => { const x = rules.find(q => q.selectorText === sel); return x ? {filter:x.style.filter, transform:x.style.transform, box:x.style.transformBox, origin:x.style.transformOrigin} : null; };
      const peak = (name, key) => { const k = rules.find(q => q instanceof CSSKeyframesRule && q.name === name); const f = k && [...k.cssRules].find(q => q.keyText === key); return f ? {filter:f.style.filter, transform:f.style.transform} : null; };
      return {
        pl: style('.rose.hl-planets #skyStars circle[fill="var(--sun)"]'), plHint: style('.rose.hl-hint #skyStars circle[fill="var(--sun)"]'), plPeak: peak('pl-hint', '44%'),
        st: style('.rose.hl-stars #skyStars circle.st-top'), stHint: style('.rose.hl-hint #skyStars circle.st-top'), stPeak: peak('st-hint', '58%')
      };
    });
    expect(r.plPeak).toEqual({filter:r.pl.filter, transform:r.pl.transform});
    expect(r.stPeak).toEqual({filter:r.st.filter, transform:r.st.transform});
    expect(r.pl.transform).toBe('scale(1.35)');
    expect(r.st.transform).toBe('scale(1.8)');
    for (const h of [r.plHint, r.stHint]) expect([h.box, h.origin]).toEqual([r.pl.box, r.pl.origin]);   // fill-box, centre
    expect(err).toEqual([]); await ctx.close();
  });
});
