#!/usr/bin/env node
// Кадры игры для лендинга: public/site/shots/<имя>-<ru|en>-<1280|640>.webp. Нужны запущенный dev-сервер и cwebp.
//   node tools/site-shots.mjs [--base http://localhost:5173] [--only swarm,boss]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const arg = (n, d) => (process.argv.includes(`--${n}`) ? process.argv[process.argv.indexOf(`--${n}`) + 1] : d);
const base = arg('base', 'http://localhost:5173');
const only = arg('only', '').split(',').filter(Boolean);
const OUT = 'public/site/shots';
const TMP = '.studioigor/captures/site-shots';
fs.mkdirSync(TMP, { recursive: true });

const fire = async (p, ms) => { await p.mouse.down(); await p.waitForTimeout(ms); };
// имя → адрес и действия до снимка
const SHOTS = {
  swarm: ['gym=level&seed=5&level=4', async (p) => { await p.keyboard.press('Enter'); await p.keyboard.press('3'); await p.waitForTimeout(5200); await p.mouse.move(900, 250); await fire(p, 350); }],
  crowd: ['gym=combat&seed=1', async (p) => { await p.keyboard.press('Enter'); await p.keyboard.press('h'); await p.keyboard.press('b'); await p.keyboard.press('2'); await p.waitForTimeout(2600); await p.mouse.move(950, 300); await fire(p, 45); }],
  exit: ['gym=level&seed=3&state=exit', async (p) => { await p.keyboard.press('Enter'); await p.waitForTimeout(2200); }],
  deal: ['gym=level&seed=3&state=deal', async (p) => { await p.keyboard.press('Enter'); await p.waitForTimeout(2200); }],
  brief: ['gym=city&seed=14&level=2', async (p) => { await p.waitForSelector('.dispatch-sheet'); await p.keyboard.press('F1'); await p.waitForTimeout(350); }],
  bossintro: ['gym=city&seed=14&level=2&state=boss', async (p) => { await p.keyboard.press('Enter'); await p.waitForTimeout(1300); }],
  boss: ['gym=city&seed=14&level=2&state=boss', async (p) => { await p.keyboard.press('Enter'); await p.keyboard.press('2'); await p.waitForTimeout(4200); await p.mouse.move(640, 200); await fire(p, 45); }],
  dead: ['gym=level&seed=3&state=dead', async (p) => { await p.keyboard.press('Enter'); await p.waitForTimeout(2800); }],
};

const browser = await chromium.launch();
for (const lang of ['ru', 'en']) {
  for (const [name, [query, act]] of Object.entries(SHOTS)) {
    if (only.length && !only.includes(name)) continue;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`${base}/play.html?${query}&lang=${lang}`);
    await page.waitForTimeout(2500);
    await act(page);
    const png = path.join(TMP, `${name}-${lang}.png`);
    await page.screenshot({ path: png });
    await page.close();
    for (const w of [1280, 640])
      execFileSync('cwebp', ['-quiet', '-q', '82', '-resize', String(w), '0', png, '-o', path.join(OUT, `${name}-${lang}-${w}.webp`)]);
    console.log('ok', name, lang);
  }
}
await browser.close();
