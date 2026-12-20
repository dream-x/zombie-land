#!/usr/bin/env node
// Картинки для превью ссылок и иконка: public/site/og-ru.jpg, og-en.jpg (1200×630) и apple-touch-icon.png (180×180).
// Собирает плакат из настоящего кадра игры и локальных шрифтов. Запуск: node tools/site-og.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = process.cwd();
const out = path.join(root, 'public/site');
const font = (pkg, file) => pathToFileURL(path.join(root, 'node_modules/@fontsource', pkg, 'files', file)).href;
const shot = (lang) => pathToFileURL(path.join(out, `shots/swarm-${lang}-1280.webp`)).href;
const SLOGAN = { ru: 'Доставь груз сквозь орду', en: 'Deliver the cargo through the horde' };
const SUB = { ru: 'Шутер с видом сверху. Бесплатно, в браузере', en: 'Top-down shooter. Free, in your browser' };

const css = `
@font-face { font-family: R; src: url(${font('russo-one', 'russo-one-cyrillic-400-normal.woff2')}); unicode-range: U+0400-04FF; }
@font-face { font-family: R; src: url(${font('russo-one', 'russo-one-latin-400-normal.woff2')}); }
@font-face { font-family: N; font-weight: 700; src: url(${font('pt-sans-narrow', 'pt-sans-narrow-cyrillic-700-normal.woff2')}); unicode-range: U+0400-04FF; }
@font-face { font-family: N; font-weight: 700; src: url(${font('pt-sans-narrow', 'pt-sans-narrow-latin-700-normal.woff2')}); }
* { box-sizing: border-box; margin: 0; }
body { width: 1200px; height: 630px; background: #0d0a14; overflow: hidden; position: relative; font-family: N; }
.poster { position: absolute; left: 40px; top: 36px; width: 700px; background: #f2e6c8; border: 5px solid #15101c; box-shadow: 10px 10px 0 rgba(0,0,0,.6); transform: rotate(-1.5deg); padding-bottom: 34px; }
.title { background: #e02b2b; color: #f2e6c8; font: 132px/0.88 R; text-transform: uppercase; padding: 26px 26px 14px; border-bottom: 5px solid #15101c; }
.wedge { display: inline-block; background: #ffd21f; color: #15101c; font: 38px/1.05 R; text-transform: uppercase; padding: 12px 60px 10px 24px; margin: -18px 0 0 -10px; transform: rotate(-2.4deg); border: 5px solid #15101c; border-left: 0; clip-path: polygon(0 0, 100% 0, calc(100% - 34px) 100%, 0 100%); position: relative; }
.sub { font: 700 30px/1.2 N; color: #15101c; padding: 18px 26px 0; }
.tape { position: absolute; left: 0; right: 0; bottom: 0; height: 22px; border-top: 4px solid #15101c; background: repeating-linear-gradient(-45deg, #ffd21f 0 18px, #15101c 18px 36px); }
.shot { position: absolute; right: 30px; bottom: 40px; width: 560px; border: 6px solid #15101c; transform: rotate(2.5deg); box-shadow: 10px 10px 0 rgba(0,0,0,.6); }
.shot img { display: block; width: 100%; }
`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-og-'));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const lang of ['ru', 'en']) {
  const file = path.join(tmp, `og-${lang}.html`);
  fs.writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><style>${css}</style>` +
      `<div class="shot"><img src="${shot(lang)}"></div>` +
      `<div class="poster"><div class="title">Zombie<br>Land</div><div class="wedge">${SLOGAN[lang]}</div>` +
      `<div class="sub">${SUB[lang]}</div><div class="tape"></div></div>`,
  );
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(out, `og-${lang}.jpg`), type: 'jpeg', quality: 86 });
  console.log(`ok public/site/og-${lang}.jpg`);
}
const icon = await browser.newPage({ viewport: { width: 180, height: 180 } });
const svg = fs.readFileSync(path.join(root, 'public/favicon.svg'), 'utf8');
await icon.setContent(`<style>*{margin:0}svg{display:block;width:180px;height:180px}</style>${svg}`);
await icon.screenshot({ path: path.join(out, 'apple-touch-icon.png') });
console.log('ok public/site/apple-touch-icon.png');
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
