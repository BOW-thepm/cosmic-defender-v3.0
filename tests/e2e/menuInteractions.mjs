// T24: main menu (command centre), driven with real clicks on desktop and real taps on
// phones in landscape and portrait. Build only: the original game has a different menu.
//
// T24a  the pilot profile and daily card show the saved progress (nothing is reset)
// T24b  HANGAR, RECORDS, MEDALS, HOW TO PLAY open the right screen and BACK returns; SETTINGS opens and closes
// T24c  the ship picked in the Hangar is what LAUNCH MISSION flies, and the menu remembers it
// T24d  daily challenge: starts a Viper run, completes on game over, then shows COMPLETED and cannot be replayed today
// T24e  the 3D ship showcase draws on the menu, hands its renderer to the Hangar and back, and stops off-menu
const THREE_ROUTE = /cdnjs\.cloudflare\.com/;
const SEED = { hiScore: 48210, totalKills: 612, bestWave: 7, achs: ['firstblood', 'combo5'], scores: [{ score: 48210, wave: 7, ship: 'VIPER MK-IV', kills: 90, date: 1 }] };

export async function runMenuInteractions({ browser, url, threeJs, log = () => {} }) {
  const res = { a: [], b: [], c: [], d: [], e: [] };
  let errorsAll = [];
  for (const [w, h, phone] of [[1366, 768, false], [844, 390, true], [390, 844, true]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    if (threeJs) await p.route(THREE_ROUTE, r => r.fulfill({ path: threeJs, contentType: 'application/javascript' }));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ body: '', contentType: 'text/css' }));
    await p.addInitScript(s => { if (!localStorage.getItem('cd_v3')) localStorage.setItem('cd_v3', s); }, JSON.stringify(SEED));
    await p.goto(url); await p.waitForTimeout(1200);
    const vp = `${w}x${h}`;
    const press = async sel => { if (phone) await p.tap(sel); else await p.click(sel); await p.waitForTimeout(450); };
    const visible = () => p.evaluate(() => [...document.querySelectorAll('.screen')].filter(s => !s.classList.contains('off')).map(s => s.id));
    const txt = id => p.evaluate(i => document.getElementById(i)?.textContent.trim(), id);
    const store = () => p.evaluate(() => JSON.parse(localStorage.getItem('cd_v3')));

    // a — profile
    const prof = { hi: await txt('sp-hi'), rank: await txt('cc-rn'), kills: await txt('cc-kl'), wave: await txt('cc-bw'), medals: await txt('cc-md'),
      ships: await txt('cc-ships'), next: await txt('cc-next'), daily: await txt('cc-dstat'), btn: await txt('daily-btn') };
    const s0 = await store();
    res.a.push({ vp, ok: prof.hi === '48.2K' && prof.rank === 'CAPTAIN' && prof.kills === '612' && prof.wave === '7' && prof.medals === '2/12'
      && prof.ships === 'SHIPS 5/7' && /ZEUS COMMAND/.test(prof.next) && prof.daily === 'AVAILABLE' && prof.btn === 'START DAILY'
      && s0.totalKills === 612 && s0.hiScore === 48210 && s0.achs.length === 2, prof });

    // b — navigation
    const nav = {};
    for (const [label, screen] of [['HANGAR', 'ship-select'], ['RECORDS', 'leaderboard'], ['MEDALS', 'achievements'], ['HOW TO PLAY', 'htp']]) {
      await press(`.cc-nb:has-text("${label}")`);
      const open = (await visible()).join();
      const extra = screen === 'leaderboard' ? await p.evaluate(() => document.querySelectorAll('#lb-rows .lb-row').length)
        : screen === 'achievements' ? await txt('ach-sub') : '';
      await press(`#${screen} .bbtn`);
      nav[label] = { open, extra, back: (await visible()).join() };
    }
    await press('.sp-set');
    const setOpen = await p.evaluate(() => !document.getElementById('settings-ov').classList.contains('off'));
    await press('#settings-ov [data-action="closeSettings"]');
    const setClosed = await p.evaluate(() => document.getElementById('settings-ov').classList.contains('off'));
    res.b.push({ vp, ok: Object.entries(nav).every(([l, n]) => n.back === 'splash' && n.open === { HANGAR: 'ship-select', RECORDS: 'leaderboard', MEDALS: 'achievements', 'HOW TO PLAY': 'htp' }[l])
      && nav.RECORDS.extra === 1 && nav.MEDALS.extra === '2 / 12 earned' && setOpen && setClosed, nav, setOpen, setClosed });

    // c — Hangar choice drives LAUNCH MISSION
    await press('.cc-nb:has-text("HANGAR")');
    await press('#vs-list .vsl-item:nth-child(3)');               // PHANTOM-X (free)
    await press('#ship-select .bbtn');
    const label = await txt('cc-launch-ship'), cap = await txt('cc-sn');
    await press('.cc-launch');
    const run = await p.evaluate(() => { const G = window.__CD__.G; return { running: G.running, sel: G.sel, daily: !!G.isDaily }; });
    await p.evaluate(() => window.__CD__.quitGame()); await p.waitForTimeout(400);
    const after = { label: await txt('cc-launch-ship'), last: (await store()).lastShip };
    res.c.push({ vp, ok: label === 'PHANTOM-X' && cap === 'PHANTOM-X' && run.running && run.sel === 2 && !run.daily && after.label === 'PHANTOM-X' && after.last === 'phantom', label, run, after });

    // d — daily challenge
    await press('#daily-btn');
    const d1 = await p.evaluate(() => { const G = window.__CD__.G; return { running: G.running, daily: !!G.isDaily, sel: G.sel }; });
    await p.evaluate(() => { const Q = window.__CD__; Q.G.shield = 0; Q.takeDmg(1e6); });
    await p.waitForFunction(() => !document.getElementById('gameover').classList.contains('off'), null, { timeout: 8000 }).catch(() => {});
    await press('#gameover [data-action="quitGame"]');
    const d2 = { screens: (await visible()).join(), stat: await txt('cc-dstat'), btn: await txt('daily-btn'), res: await txt('cc-dres'), ship: await txt('cc-launch-ship') };
    const st = await store();
    await press('#daily-btn');
    const d3 = await p.evaluate(() => ({ running: window.__CD__.G.running, toast: document.getElementById('toast').textContent }));
    res.d.push({ vp, ok: d1.running && d1.daily && d1.sel === 0 && d2.screens === 'splash' && d2.stat === 'COMPLETED' && /COMPLETED/.test(d2.btn)
      && /^Today: /.test(d2.res) && d2.ship === 'PHANTOM-X' && st.dailyDate === new Date().toDateString() && st.dailyLast && st.totalKills >= 612
      && !d3.running && /ALREADY COMPLETED/.test(d3.toast), d1, d2, d3 });

    // e — showcase canvas: drawn on the menu, handed to the Hangar and back
    const lit = async () => {
      const box = await p.locator('#cc-show-v').boundingBox();
      const png = await p.screenshot({ clip: box });
      return png.length;  // a drawn ship compresses far worse than an empty dark box
    };
    const inMenu = await p.evaluate(() => !!document.querySelector('#cc-show-v canvas'));
    const bytes = await lit();
    await press('.cc-nb:has-text("HANGAR")');
    const inHangar = await p.evaluate(() => !document.querySelector('#cc-show-v canvas'));
    await press('#ship-select .bbtn');
    const back = await p.evaluate(() => !!document.querySelector('#cc-show-v canvas'));
    // Off the menu the showcase loop must not draw: count frames drawn by the shared renderer while the Records screen is open.
    const idle = await p.evaluate(async () => {
      window.__CD__.goTo('leaderboard');
      const c = document.querySelector('canvas[style*="inset"]'); const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
      let n = 0; if (!gl) return -1;
      const orig = gl.drawElements.bind(gl); gl.drawElements = (...a) => { n++; return orig(...a); };
      await new Promise(r => setTimeout(r, 600)); gl.drawElements = orig;
      window.__CD__.goTo('splash');
      return n;
    });
    res.e.push({ vp, ok: inMenu && bytes > 6000 && inHangar && back && idle === 0, inMenu, bytes, inHangar, back, idle });

    errorsAll = errorsAll.concat(errors);
    log(`T24 ${vp} a=${res.a.at(-1).ok} b=${res.b.at(-1).ok} c=${res.c.at(-1).ok} d=${res.d.at(-1).ok} e=${res.e.at(-1).ok} errors=${errors.length}`);
    await ctx.close();
  }
  const row = (id, name, list) => ({ id, name, status: list.every(r => r.ok) && !errorsAll.length ? 'PASS' : 'FAIL', detail: JSON.stringify(errorsAll.length ? { list, errors: errorsAll.slice(0, 3) } : list) });
  return [
    row('T24a', 'Menu: pilot profile and daily card show saved progress', res.a),
    row('T24b', 'Menu: Hangar, Records, Medals, How to Play, Settings open and return', res.b),
    row('T24c', 'Menu: Launch Mission flies the ship chosen in the Hangar', res.c),
    row('T24d', 'Menu: daily challenge starts, completes and locks for the day', res.d),
    row('T24e', 'Menu: 3D showcase draws, shares its renderer with the Hangar, idles off-menu', res.e),
  ];
}

// Standalone: node tests/e2e/menuInteractions.mjs [url]
if (import.meta.url === `file://${process.argv[1]}`) {
  const { createRequire } = await import('node:module');
  const require = createRequire('/opt/node22/lib/node_modules/');
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const rows = await runMenuInteractions({ browser, url: process.argv[2] || 'http://localhost:4175/', log: console.log });
  rows.forEach(r => console.log(r.status, r.id, r.name, r.status === 'PASS' ? '' : r.detail));
  await browser.close();
}
