// Кадры мест интереса из сборки dist/: node tools/poi-capture.mjs [вид ...] [--lang ru] [--duration 9]
// Для каждого вида ищет первый город (сид с 1, уровень из таблицы), где он есть, и снимает сцену с ботом
// из tools/inputs/poi-<вид>.json. Кадры: .studioigor/captures/city-poi/<вид>[-en]/sheet.png
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const LEVEL = {
  barrels: 1,
  slime: 1,
  nest: 1,
  vault: 1,
  ambush: 1,
  roulette: 1,
  courier: 1,
  mines: 2,
  shortcut: 2,
  siren: 3,
  dark: 3,
  warden: 4,
};
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args.splice(i, 2)[1] : def;
};
const lang = opt('lang', 'ru');
const duration = opt('duration', '9');
const kinds = args.length ? args : Object.keys(LEVEL);

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { generateCity } = await vite.ssrLoadModule('/src/systems/cityGen.ts');
const found = kinds.map((kind) => {
  for (let seed = 1; ; seed++) if (generateCity(seed, LEVEL[kind]).pois.some((p) => p.kind === kind)) return { kind, seed };
});
await vite.close();

let failed = 0;
for (const { kind, seed } of found) {
  const url = `/play.html?gym=city&seed=${seed}&level=${LEVEL[kind]}&lang=${lang}&state=poi&poi=${kind}`;
  const out = `.studioigor/captures/city-poi/${kind}${lang === 'ru' ? '' : `-${lang}`}`;
  const r = spawnSync(
    'node',
    ['tools/capture.mjs', '--dir', 'dist', '--url', url, '--out', out, '--duration', duration, '--every', '1',
     '--inputs', `tools/inputs/poi-${kind}.json`, '--wait-for', 'window.__GAME__?.ready'],
    { encoding: 'utf8' },
  );
  const ok = r.status === 0;
  if (!ok) failed++;
  let note = '';
  try {
    const m = JSON.parse(readFileSync(`${out}/metrics.json`, 'utf8'));
    note = `fps_min ${m.fps_min ?? m.fps?.min ?? '?'} · last ${m.game?.poi ?? '-'} · hp ${Math.round(m.game?.playerHp ?? -1)} · score ${m.game?.score ?? '?'}`;
  } catch {
    note = 'no metrics';
  }
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${kind.padEnd(9)} ${url} · ${note}`);
  if (!ok) console.log((r.stdout + r.stderr).trim().split('\n').slice(-6).join('\n'));
}
process.exit(failed ? 1 : 0);
