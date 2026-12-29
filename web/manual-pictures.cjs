/**
 * Takes the pictures of the user manual (public/manual) from the real screens, with a made-up
 * company, in English and French. How to run it: docs/MANUAL.md.
 *
 *   VITE_API_URL= npx vite --port 5199        (in one window)
 *   node manual-pictures.cjs [en|fr] [name,name]   (in another; needs Playwright and Pillow)
 */
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, 'public/manual');
const TMP = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'manual-'));
const URL_ = 'http://localhost:5199/';
const [, , onlyLang, onlyName] = process.argv;
const NAMES = { 'Amara Okafor': 'Nadège Mballa', 'Daniel Mensah': 'Aïcha Bello', 'Léa Fontaine': 'Paul Tchoua', 'Kofi Asante': 'Brice Nana', 'Priya Nair': 'Grace Fotso', 'Scotty N.': 'Serge Mbarga' };
const DATA = {
  en: {
    ws: 'Mbarga & Sons', rooms: ['general', 'etoa-file', 'accounts', 'management', 'invoices'], about: 'Contract, quotes and messages with Mr Etoa.',
    jobs: { 'Product lead': 'Manager', 'Engineering lead': 'Sales', 'Design lead': 'Account manager', 'Finance manager': 'Accountant', 'Brand designer': 'Designer' },
    talk: [['u-ka', 'The contract is signed. Filing it here.', 'Etoa-contract.pdf'], ['u-dm', 'Thanks Brice! I’m preparing the invoice.'], ['u-sn', 'Perfect. Can you send it before noon?'], ['u-ao', 'Mr Etoa asks for a call at 3pm. Who can join?']],
    others: { 'c-general': 'Welcome to Grace, who joins us today!', 'c-cs': 'The December statements are ready.', 'c-design': 'Meeting on Monday at 9.', 'c-finance': 'Invoice 0412 has been paid.' },
    dm: ['Do you have a minute before the 3pm call?', 'Yes, I’m sending Mr Etoa the link.'], group: 'Etoa project', meet: 'Review with Mr Etoa', guest: 'Mr Etoa', words: 'Paul couldn’t hear me, and after two minutes the call stopped.',
    titles: { 'Daily launch huddle': 'Morning briefing', 'Client review — Northwind': 'Review with Mr Etoa', 'Onboarding flow walkthrough': 'New client forms', 'Finance weekly sync': 'Invoices of the week', 'Leadership priorities': 'Plans for January', 'Design critique': 'New brochure' },
  },
  fr: {
    ws: 'Mbarga & Fils', rooms: ['general', 'dossier-etoa', 'compta', 'direction', 'factures'], about: 'Contrat, devis et échanges avec M. Etoa.',
    jobs: { 'Product lead': 'Gérant', 'Engineering lead': 'Commercial', 'Design lead': 'Chargée de clientèle', 'Finance manager': 'Comptable', 'Brand designer': 'Graphiste' },
    talk: [['u-ka', 'Le contrat est signé. Je le range ici.', 'Contrat-Etoa.pdf'], ['u-dm', 'Merci Brice ! Je prépare la facture.'], ['u-sn', 'Parfait. Tu peux l’envoyer avant midi ?'], ['u-ao', 'M. Etoa demande un appel à 15 h. Qui peut venir ?']],
    others: { 'c-general': 'Bienvenue à Grace, qui nous rejoint aujourd’hui !', 'c-cs': 'Les relevés de décembre sont prêts.', 'c-design': 'Réunion lundi à 9 h.', 'c-finance': 'La facture 0412 est payée.' },
    dm: ['Tu as une minute avant l’appel de 15 h ?', 'Oui, j’envoie le lien à M. Etoa.'], group: 'Projet Etoa', meet: 'Point avec M. Etoa', guest: 'M. Etoa', words: 'Paul ne m’entendait pas, et l’appel s’est coupé après deux minutes.',
    titles: { 'Daily launch huddle': 'Point du matin', 'Client review — Northwind': 'Point avec M. Etoa', 'Onboarding flow walkthrough': 'Formulaires des nouveaux clients', 'Finance weekly sync': 'Factures de la semaine', 'Leadership priorities': 'Projets de janvier', 'Design critique': 'Nouvelle brochure' },
  },
};

/** Puts the made-up company into the preview's own made-up data, as the page loads it. */
async function dress(page, d) {
  await page.route(/lib\/(demo\w+|config)\.ts/, async (route) => {
    const res = await route.fetch();
    let s = await res.text();
    for (const [a, b] of [['Acme Advisory', d.ws], ['Grace Mbarga', d.guest], ...Object.entries(NAMES), ...Object.entries(d.jobs), ...Object.entries(d.titles)]) s = s.split(a).join(b);
    if (/demoChat\.ts/.test(route.request().url())) {
      ['general', 'product-launch', 'client-success', 'design-review', 'finance-ops'].forEach((n, i) => { s = s.replace(new RegExp(`(["'])${n}\\1`), JSON.stringify(d.rooms[i])); });
      s = s.replace(/Everything for the Q1 launch[^"']*/, d.about).replace(/pinnedMessageId: ?(["'])m-pin\1/, 'pinnedMessageId: null').replace(/(["'])Q1 Launch Squad\1/, JSON.stringify(d.group));
      const a = Math.max(s.indexOf('msg("m-pin"'), s.indexOf("msg('m-pin'"));
      const z = s.indexOf('];', a);
      if (a < 0 || z < 0) throw new Error('The preview’s messages have changed: update dress() in manual-pictures.cjs');
      let t = '';
      d.talk.forEach(([who, words, file], i) => {
        const when = `at(8,${10 + i * 6})`;
        t += `msg("n${i}","c-launch","${who}",${JSON.stringify(words)},${when}${file ? `,{files:[file("nf${i}","n${i}","c-launch","${who}",${JSON.stringify(file)},"application/pdf",440401,${when})]}` : ''}),`;
      });
      for (const [c, words] of Object.entries(d.others)) t += `msg("o-${c}","${c}","u-pn",${JSON.stringify(words)},at(8,${10 + c.length})),`;
      t += `msg("a1","d-ao","u-ao",${JSON.stringify(d.dm[0])},at(8,2)),msg("a2","d-ao","u-sn",${JSON.stringify(d.dm[1])},at(8,3)),`;
      s = s.slice(0, a) + t + s.slice(z);
      s = s.replace(/return \{\s*conversations,\s*messages\s*\}/, 'return { conversations: conversations.filter((x)=>!/^(g-lead|d-dm)/.test(x.id)), messages }');
    }
    await route.fulfill({ response: res, body: s });
  });
}

async function start(browser, lang, phone) {
  const c = await browser.newContext({
    viewport: phone ? { width: 390, height: 780 } : { width: 1240, height: 760 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 2,
    locale: lang === 'fr' ? 'fr-FR' : 'en-GB', timezoneId: 'Africa/Douala', permissions: ['microphone', 'camera', 'clipboard-read', 'clipboard-write', 'notifications'],
  });
  c.setDefaultTimeout(7000);
  const p = await c.newPage();
  p.on('pageerror', (e) => console.log(lang, 'page error:', e.message));
  await dress(p, DATA[lang]);
  await p.clock.install({ time: new Date('2027-01-12T09:42:00+01:00') });
  await p.goto(`${URL_}#/login`);
  await p.locator('input[type=email]').fill('scotty@acme.com');
  await p.locator('input[type=password]').fill('eameet-demo1');
  await p.locator('button[type=submit]').click();
  await p.locator(phone ? '.tabbar' : '.rail').waitFor();
  await p.clock.runFor(1500);
  // The company's own letter instead of the stripes of the company that runs EA Meet.
  await p.addStyleTag({ content: '.ws-mark svg{display:none}.ws-mark::after{content:"M";color:#fff;font-weight:700}.ws-mark{background:#C2473B!important;border-radius:12px;display:flex;align-items:center;justify-content:center}*{caret-color:transparent!important}.toast{display:none!important}' });
  return p;
}

/** Numbers on the picture, next to what the manual explains. */
const mark = (p, list, size = 26) => p.evaluate(({ items, size }) => {
  document.querySelectorAll('.man-mark').forEach((x) => x.remove());
  items.forEach(([sel, where = 'tl', nth = 0], i) => {
    const el = [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden')[nth];
    if (!el) throw new Error(`nothing to point at: ${sel}`);
    const r = el.getBoundingClientRect();
    const m = document.createElement('i');
    m.className = 'man-mark';
    m.textContent = i + 1;
    const x = where.includes('r') ? r.right : where.includes('l') ? r.left : r.left + r.width / 2;
    const y = where.includes('t') ? r.top : where.includes('b') ? r.bottom : r.top + r.height / 2;
    m.style.cssText = `position:fixed;z-index:9999;left:${Math.max(14, Math.min(innerWidth - 14, x)) - size / 2}px;top:${Math.max(14, Math.min(innerHeight - 14, y)) - size / 2}px;width:${size}px;height:${size}px;border-radius:50%;background:#C2473B;color:#fff;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.45);font:700 ${size / 2}px/${size - 4}px Inter,Arial,sans-serif;text-align:center;box-sizing:border-box`;
    document.body.append(m);
  });
}, { items: list, size });

const rail = (p, n) => p.locator('.rail > button:not(.ws-btn)').nth(n).click();
const box = async (p, sel, pad = 0) => {
  const b = await p.locator(`${sel} >> visible=true`).first().boundingBox();
  const v = p.viewportSize();
  const x = Math.max(0, b.x - pad); const y = Math.max(0, b.y - pad);
  return { x, y, width: Math.min(v.width, b.x + b.width + pad) - x, height: Math.min(v.height, b.y + b.height + pad) - y };
};

async function computer(p, d, take, browser, lang) {
  const room = p.locator('.side .ch').filter({ hasText: d.rooms[1] }).first();
  await room.click();
  await p.locator('.d-app .right button').first().click().catch(() => {});
  await p.clock.runFor(800);
  await take('around', async () => mark(p, [['.d-app .search', 'r'], ['.rail > button', 'r', 2], ['.side .sec', 'r'], ['.d-app .main .msg', 't', 0], ['.d-app .composer', 'tl'], ['.bell-btn', 'r'], ['.rail > button', 'r', 7], ['.rail > button', 'r', 8]], 36));
  await take('write', async () => {
    await p.locator('.d-app .composer textarea').fill('@Nadège ');
    await p.clock.runFor(300);
    await p.keyboard.press('Escape');
    await mark(p, [['.d-app .composer .icon-btn[title]', 't', 5], ['.d-app .composer .icon-btn', 't', 6], ['.d-app .composer .icon-btn', 't', 7], ['.d-app .composer .icon-btn', 't', 8], ['.d-app .composer .send', 'tr']]);
    return box(p, '.d-app .composer', 26);
  });
  await p.locator('.d-app .composer textarea').fill('');
  await take('message', async () => {
    const m = p.locator('.d-app .msg.mine').last();
    await m.hover();
    await m.locator('.mactions button').last().click();
    await p.clock.runFor(300);
    await mark(p, [['.d-app .mactions button', 't', 0], ['.d-app .mactions button', 't', 1], ['.d-app .mactions button', 't', 2]]);
    const b = await box(p, '.d-app .main');
    return { ...b, y: 60, height: 640 };
  });
  await p.keyboard.press('Escape');
  await take('group', async () => {
    await p.locator('.quick button').first().click();
    await p.locator('.modal input').first().fill(d.group);
    for (const i of [0, 1]) await p.locator('.modal [role=checkbox]').filter({ hasText: Object.values(NAMES)[i] }).first().click();
    await p.clock.runFor(300);
    return box(p, '.modal', 18);
  });
  await p.locator('.modal .mh .icon-btn').click();
  await take('files', async () => { await rail(p, 3); await p.clock.runFor(500); return box(p, '.d-app .main'); });
  await take('meetings', async () => { await rail(p, 4); await p.clock.runFor(500); return box(p, '.d-app .main'); });
  await take('schedule', async () => {
    await p.locator('.d-app .main .top .btn').first().click();
    await p.locator('.modal input').first().fill(d.meet);
    await p.clock.runFor(300);
    return box(p, '.modal', 18);
  });
  await p.locator('.modal .mh .icon-btn').click();
  await take('start', async () => { await p.locator('.quick button').last().click(); await p.clock.runFor(300); return box(p, '.modal', 18); });
  await p.locator('.modal .brow').first().click();
  await p.locator('.controls').waitFor();
  await p.clock.runFor(4500);
  await take('call', async () => {
    await mark(p, Array.from({ length: 10 }, (_, i) => ['.controls .cb', 't', i]), 34);
    return box(p, '.stage');
  });
  await take('controls', async () => { await mark(p, Array.from({ length: 10 }, (_, i) => ['.controls .cb', 't', i])); return box(p, '.stage .controls', 16); });
  await mark(p, []);
  await take('record', async () => {
    await p.locator('.stage .rec-btn').click();
    await p.locator('.modal .btn-primary').click();
    await p.clock.runFor(400);
    await mark(p, [['.stage .rec-btn', 'tl'], ['.stage .call-warn.rec', 'l']], 30);
    const b = await box(p, '.stage');
    return { ...b, height: Math.min(b.height, 400) };
  });
  await p.locator('.stage .rec-btn').click(); // stop: the preview "saves" an empty recording
  await p.clock.runFor(900);
  await p.locator('.rec-saves .btn').last().click().catch(() => {});
  await take('guest', async () => {
    await p.locator('.controls .cb').nth(6).click();
    await p.locator('.glink .btn').first().click();
    await p.clock.runFor(400);
    return box(p, '.modal', 18);
  });
  await p.locator('.modal .mh .icon-btn').click();
  await take('letin', async () => { await p.clock.runFor(9000); await p.locator('.guest-ask').first().waitFor(); return box(p, '.stage'); });
  await take('share', async () => {
    await p.locator('.guest-ask .btn-ok').first().click().catch(() => {});
    await p.locator('.controls .cb').nth(3).click();
    await p.clock.runFor(1200);
    // The test browser's pretend screen is plain green: show a document there.
    await p.addStyleTag({ content: `.shared video{visibility:hidden}.shared{position:relative}.shared::after{content:"";position:absolute;inset:48px 22px 22px;border-radius:8px;background:linear-gradient(#2B2F36,#2B2F36) 7% 10%/36% 20px no-repeat,linear-gradient(#D9594C,#D9594C) 7% 19%/13% 8px no-repeat,repeating-linear-gradient(#E5E1DB 0 9px,#fff 9px 30px) 50% 70%/86% 54% no-repeat,#fff}` });
    return box(p, '.stage');
  });
  await p.locator('.controls .cb.end').click();
  await p.clock.runFor(800);
  const settings = async (i) => { await rail(p, 7); await p.locator('.set-nav button').nth(i).click(); await p.clock.runFor(400); };
  await take('alerts', async () => { await settings(1); return box(p, '.settings-page'); });
  await take('security', async () => { await settings(4); await p.locator('.set-body .set-card').nth(1).scrollIntoViewIfNeeded(); return box(p, '.settings-page'); });
  await take('people', async () => { await settings(5); await p.locator('.set-body .set-card').nth(2).evaluate((e) => e.scrollIntoView({ block: 'start' })); return box(p, '.settings-page'); });
  await take('report', async () => {
    await settings(7);
    await p.locator('.set-body .btn-ghost').last().click();
    await p.locator('.report-t label').nth(1).click();
    await p.locator('.report-w textarea').fill(d.words);
    return box(p, '.modal', 18);
  });
}

async function phone(p, d, take) {
  await take('phone-chats', async () => {});
  await take('phone-chat', async () => { await p.locator('.m button:visible').filter({ hasText: d.rooms[1] }).first().click(); await p.clock.runFor(600); });
  await p.locator('.m button.back:visible').first().click();
  await p.locator('.tabbar').waitFor();
  await take('phone-calls', async () => { await p.locator('.tabbar button').nth(1).click(); await p.clock.runFor(400); });
  await take('phone-profile', async () => { await p.locator('.tabbar button').nth(4).click(); await p.clock.runFor(400); await p.locator('.mob-status').scrollIntoViewIfNeeded(); });
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  let bad = 0;
  await Promise.all(['en', 'fr'].filter((l) => !onlyLang || l === onlyLang).flatMap((lang) => [false, true].map(async (small) => {
    fs.mkdirSync(path.join(OUT, lang), { recursive: true });
    const p = await start(browser, lang, small);
    const take = async (name, prepare) => {
      try {
        const clip = await prepare();
        await p.waitForTimeout(150);
        const file = path.join(TMP, `${lang}-${name}.png`);
        await p.screenshot({ path: file, ...(clip ? { clip } : {}) });
        await mark(p, []);
        if (!onlyName || onlyName.split(',').includes(name)) execFileSync('python3', ['-c', 'import sys;from PIL import Image\nim=Image.open(sys.argv[1]).convert("RGB");w=int(sys.argv[3]);w=min(w,im.width)\nim.resize((w,round(im.height*w/im.width)),Image.LANCZOS).save(sys.argv[2],quality=80,method=6)', file, path.join(OUT, lang, `${name}.webp`), small ? '600' : '1400']);
      } catch (e) {
        bad++;
        console.log(lang, name, 'FAILED:', e.message.split('\n')[0]);
        await p.screenshot({ path: path.join(TMP, `${lang}-${name}-failed.png`) }).catch(() => {});
      }
    };
    await (small ? phone : computer)(p, DATA[lang], take, browser, lang).catch((e) => { bad++; console.log(lang, small ? 'phone' : 'computer', 'stopped:', e.message.split('\n')[0]); });
  })));
  await browser.close();
  console.log('Pictures in', OUT, 'and', TMP, bad ? `(${bad} failed)` : '');
  process.exit(bad ? 1 : 0);
})();
