#!/usr/bin/env node
// Браузерный бот-игрок: играет НАСТОЯЩИМ вводом (клавиши WASD/1/2/3/пробел/Enter и мышь через Playwright, Chromium),
// смотрит в игру через window.__GAME__.peek() и route() — только чтение (src/debug/botPeek.ts). Без телепортов и state=.
// Кадры каждого этапа и лог — .studioigor/captures/playbot/<сценарий>/, сводка — .studioigor/captures/playbot/summary.json.
//
//   npm run build && node tools/play-bot.mjs                    все сценарии: 4 цели × 2 сида, длинный поход, арена из меню
//   node tools/play-bot.mjs --only daily [--date YYYY-MM-DD]   рейс дня из меню, дата меняется только в тестовой вкладке
//   node tools/play-bot.mjs --only city1-key --seeds 14 --order 1 --finish 1   талон 1 или 2, закрыть смену после N городов
//   node tools/play-bot.mjs --only city3-carrier --seeds 5,6 --speed 1
//   node tools/play-bot.mjs --only trek --seeds 1,2 --speed 3
//   node tools/play-bot.mjs --site http://127.0.0.1:8890        рекорд из сыгранного забега на настоящем сервере
//                                                               (сервер уже поднят со STATIC_DIR=dist, см. server/README.md)
// Ключи: --base URL (иначе встроенный сервер dist/), --jobs N (параллельно, 3), --speed N (2-й и дальше сиды; 1-й — всегда ×1),
//        --headed, --out DIR, --outbox DIR (письма сервера для --site), --max-cities N (поход из меню на --site, 3).
import { chromium } from 'playwright';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

// ------------------------------------------------------------------ аргументы
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const OUT = path.resolve(opt('out', '.studioigor/captures/playbot'));
const JOBS = Number(opt('jobs', 3));
const SPEED = Number(opt('speed', 3));
const SEEDS = String(opt('seeds', '1,2')).split(',').map(Number);
const ONLY = opt('only', null);
const DATE = opt('date', null);
if (DATE) {
  const ms = Date.parse(DATE);
  if (ONLY !== 'daily' || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== DATE)
    throw new Error('--only daily --date YYYY-MM-DD');
}
const ORDER = Number(opt('order', 0));
const FINISH = Number(opt('finish', 0));
if (!Number.isSafeInteger(FINISH) || FINISH < 0) throw new Error('--finish N');
if (![0, 1, 2].includes(ORDER)) throw new Error('--order 1 or 2');
const HEADED = opt('headed', false) === true;
const SITE = opt('site', null);
const OUTBOX = opt('outbox', 'server/.outbox');
const MAX_CITIES = Number(opt('max-cities', 3));
// «человеческая» рука: разброс прицела, градусы (меняется 4 раза в секунду), и задержка перед огнём по новой цели, мс
const AIM_ERROR = Number(opt('aim-error', 0));
const REACT_MS = Number(opt('react', 0));

const CELL = 16;
const UP_PREF = ['hp', 'pump', 'pellets', 'heavy', 'medkit', 'uzi', 'guard', 'reach', 'speed', 'kit', 'scavenger', 'blast'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const norm = (x, y) => {
  const l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
};
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const r1 = (v) => Math.round(v * 10) / 10;

// ------------------------------------------------------------------ геометрия опасностей (как inBossZone в симуляции)
function inZone(z, x, y, pad) {
  if (z.type === 'circles') return z.points.some((c) => Math.hypot(x - c.x, y - c.y) <= z.r + pad);
  const dx = x - z.x;
  const dy = y - z.y;
  const d = Math.hypot(dx, dy);
  if (z.type === 'ring') return d >= z.inner - pad && d <= z.outer + pad;
  if (z.type === 'cone') {
    if (d > z.range + pad) return false;
    return d < 1e-6 || Math.abs(angDiff(Math.atan2(dy, dx), z.angle)) <= z.half + Math.atan2(pad, d);
  }
  const c = Math.cos(z.angle);
  const s = Math.sin(z.angle);
  const along = dx * c + dy * s;
  const side = -dx * s + dy * c;
  return along >= -pad && along <= z.length + pad && Math.abs(side) <= z.width / 2 + pad;
}

/** Куда уходить из зоны удара */
function escapeZone(z, p) {
  if (z.type === 'circles') {
    let best = z.points[0];
    for (const c of z.points) if (dist(c, p) < dist(best, p)) best = c;
    return norm(p.x - best.x, p.y - best.y);
  }
  const dx = p.x - z.x;
  const dy = p.y - z.y;
  if (z.type === 'ring') return Math.hypot(dx, dy) - z.inner < 10 ? norm(-dx, -dy) : norm(dx, dy);
  const c = Math.cos(z.angle);
  const s = Math.sin(z.angle);
  const sgn = -dx * s + dy * c >= 0 ? 1 : -1;
  // огонь у края дальности — назад, за его предел; ближе — поперёк оси и прочь от вершины
  if (z.type === 'cone' && Math.hypot(dx, dy) > z.range * 0.6) return norm(dx, dy);
  const k = z.type === 'cone' ? 0.6 : 0;
  return norm(-s * sgn + (dx / (Math.hypot(dx, dy) || 1)) * k, c * sgn + (dy / (Math.hypot(dx, dy) || 1)) * k);
}

function solidAt(s, x, y) {
  const w = s.walls;
  const cx = Math.floor(x / CELL) - w.cx;
  const cy = Math.floor(y / CELL) - w.cy;
  if (cx < 0 || cy < 0 || cx >= w.n || cy >= w.n) return false;
  return w.bits[cy * w.n + cx] === '1';
}

/** Направление v, повёрнутое до первого свободного: чтобы отход не упирался в стену */
function freeDir(s, v) {
  const p = s.player;
  for (const a of [0, 0.5, -0.5, 1, -1, 1.57, -1.57, 2.3, -2.3]) {
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const x = v.x * c - v.y * sn;
    const y = v.x * sn + v.y * c;
    if (!solidAt(s, p.x + x * 9, p.y + y * 9) && !solidAt(s, p.x + x * 20, p.y + y * 20)) return { x, y };
  }
  return v;
}

// ------------------------------------------------------------------ мозг: бой
const RANGE = { crowbar: 24, shotgun: 85, uzi: 175 };

/** Чем и в кого бить. target — зомби или босс; weapon — желаемое оружие; fire — жать огонь */
function chooseFight(s, mem) {
  const p = s.player;
  const live = s.zombies.filter((z) => z.state !== 'dead' && (z.los || dist(z, p) < 26));
  const bosses = s.bosses.filter((b) => b.state !== 'dead' && b.los);
  const silent = s.phase === 'search' && s.contract?.kind === 'silent';
  const hasShells = !silent && p.shells > 0;
  const hasUzi = !silent && p.uzi > 0;
  let target = null;
  let weapon = 'crowbar';
  const carrierId = s.goal?.kind === 'carrier' ? s.goal.carrier : -1;
  const carrier = live.find((z) => z.id === carrierId);
  const nearest = live.reduce((a, z) => (!a || dist(z, p) < dist(a, p) ? z : a), null);
  const crowd = live.filter((z) => dist(z, p) < 70 && !z.flee).length;
  const boss = bosses.find((b) => !b.mini) ?? bosses[0];

  if (nearest && dist(nearest, p) < 40 && !nearest.flee) target = nearest;
  else if (carrier && dist(carrier, p) < 200) target = carrier;
  else if (boss) target = boss;
  else if (nearest && dist(nearest, p) < 200) target = nearest;
  if (!target) return { target: null, weapon: null, fire: false };

  const d = dist(target, p);
  const isBoss = !!target.chassis;
  if (isBoss) {
    weapon = hasUzi && d > 50 ? 'uzi' : hasShells && d < 75 ? 'shotgun' : hasUzi ? 'uzi' : 'crowbar';
  } else if (target.id === carrierId) {
    weapon = hasUzi ? 'uzi' : hasShells && d < 70 ? 'shotgun' : 'crowbar';
  } else if (target.kind === 'fatty') {
    weapon = hasShells && d < 80 ? 'shotgun' : hasUzi ? 'uzi' : 'crowbar';
  } else if (crowd >= 3 && hasShells) {
    weapon = 'shotgun';
  } else if ((target.kind === 'runner' || target.kind === 'spitter') && hasUzi) {
    weapon = 'uzi';
  } else if (p.hp < p.maxHp * 0.4 && (hasUzi || hasShells)) {
    weapon = hasShells && d < 60 ? 'shotgun' : hasUzi ? 'uzi' : 'shotgun';
  } else if (crowd >= 2 && hasUzi && d < 90) {
    weapon = 'uzi';
  }
  // монтировка по дальнему — подойти; стволы — бить в пределах дальности
  const reach = weapon === 'crowbar' ? RANGE.crowbar + (target.r ?? 5) : RANGE[weapon];
  const fire = d <= reach && (target.los !== false || d < 26);
  // реакция: по новой цели огонь не сразу
  if (mem.lastTarget?.id !== target.id || !!mem.lastTarget?.chassis !== isBoss) mem.reactUntil = s.time + REACT_MS / 1000;
  mem.lastTarget = target;
  return { target, weapon, fire: fire && s.time >= (mem.reactUntil ?? 0), crowd, d, isBoss };
}

/** Угрозы, от которых надо уйти прямо сейчас: зона удара босса, мина, граната, тело босса, плевок */
function danger(s) {
  const p = s.player;
  const pad = p.r + 7;
  for (const b of s.bosses) {
    if (b.zone && inZone(b.zone, p.x, p.y, pad)) return { v: escapeZone(b.zone, p), why: `dodge ${b.attack}` };
    if (b.state !== 'dead' && dist(b, p) < b.r + p.r + 14) return { v: norm(p.x - b.x, p.y - b.y), why: 'boss body' };
  }
  for (const m of s.mines) if (dist(m, p) < m.r + pad) return { v: norm(p.x - m.x, p.y - m.y), why: 'mine' };
  for (const g of s.grenades) if (dist(g, p) < s.blast + 6) return { v: norm(p.x - g.x, p.y - g.y), why: 'grenade' };
  for (const q of s.shots) {
    // летит в игрока: ближайшая точка траектории за 0.5 с ближе 9 px
    const rx = p.x - q.x;
    const ry = p.y - q.y;
    const vv = q.vx * q.vx + q.vy * q.vy || 1;
    const t = Math.max(0, Math.min(0.5, (rx * q.vx + ry * q.vy) / vv));
    const cx = q.x + q.vx * t - p.x;
    const cy = q.y + q.vy * t - p.y;
    if (t > 0 && Math.hypot(cx, cy) < 9) {
      const n = norm(-q.vy, q.vx);
      const sgn = n.x * rx + n.y * ry >= 0 ? 1 : -1;
      return { v: { x: n.x * sgn, y: n.y * sgn }, why: 'shot' };
    }
  }
  return null;
}

// ------------------------------------------------------------------ бот: ввод через Playwright
class Bot {
  constructor(page, name, log) {
    this.page = page;
    this.name = name;
    this.log = log;
    this.held = new Set();
    this.mem = { skip: new Map(), strafe: 1, strafeT: 0, stuckT: 0, lastPos: null, jiggle: 0, jiggleV: null, swapAt: 0, lastTarget: null };
  }
  /** Снимок; заодно путь к цели прошлого тика — один заход в страницу вместо двух */
  async peek() {
    const g = this.mem.lastGoal ?? null;
    const s = await this.page
      .evaluate((goal) => {
        const G = window.__GAME__;
        if (!G?.peek) return null;
        const snap = G.peek();
        if (goal) snap.prefetch = { x: goal.x, y: goal.y, route: G.route(goal.x, goal.y, 4) };
        return snap;
      }, g)
      .catch(() => null);
    return s;
  }
  async route(x, y, steps = 4) {
    return this.page.evaluate(([a, b, n]) => window.__GAME__.route(a, b, n), [x, y, steps]).catch(() => null);
  }
  async keys(want) {
    for (const k of [...this.held]) if (!want.has(k)) {
      await this.page.keyboard.up(k);
      this.held.delete(k);
    }
    for (const k of want) if (!this.held.has(k)) {
      await this.page.keyboard.down(k);
      this.held.add(k);
    }
  }
  async release() {
    await this.keys(new Set());
  }
  async tap(code) {
    await this.page.keyboard.press(code, { delay: 40 });
  }
  /** Игровой ввод одного тика: движение (8 направлений WASD), прицел мышью, огонь пробелом, оружие цифрой */
  async apply(s, act) {
    const want = new Set();
    if (act.move) {
      const a = Math.atan2(act.move.y, act.move.x);
      const k = Math.round(a / (Math.PI / 4));
      const dx = Math.round(Math.cos(k * (Math.PI / 4)));
      const dy = Math.round(Math.sin(k * (Math.PI / 4)));
      if (dx > 0) want.add('KeyD');
      if (dx < 0) want.add('KeyA');
      if (dy > 0) want.add('KeyS');
      if (dy < 0) want.add('KeyW');
    }
    if (act.fire) want.add('Space');
    if (act.aim && AIM_ERROR > 0) {
      // разброс руки: прицел повёрнут вокруг игрока на случайный угол
      if (s.time > (this.mem.aimT ?? 0)) {
        this.mem.aimT = s.time + 0.25;
        this.mem.aimOff = (Math.random() + Math.random() + Math.random() - 1.5) * 2 * AIM_ERROR * (Math.PI / 180);
      }
      const p = s.player;
      const a = this.mem.aimOff;
      const dx = act.aim.x - p.x;
      const dy = act.aim.y - p.y;
      act.aim = { x: p.x + dx * Math.cos(a) - dy * Math.sin(a), y: p.y + dx * Math.sin(a) + dy * Math.cos(a) };
    }
    if (act.aim) {
      const c = s.cam;
      const vp = this.page.viewportSize();
      const x = Math.max(2, Math.min(vp.width - 2, c.left + (act.aim.x - c.wx) * c.k));
      const y = Math.max(2, Math.min(vp.height - 2, c.top + (act.aim.y - c.wy) * c.k));
      // мышь двигается, только если точка заметно сместилась: каждый вызов — заход в браузер
      const last = this.mem.mouse;
      if (!last || Math.abs(last.x - x) + Math.abs(last.y - y) > 3) {
        this.mem.mouse = { x, y };
        await this.page.mouse.move(x, y);
      }
    }
    const now = Date.now();
    if (act.weapon && act.weapon !== s.player.weapon && now > this.mem.swapAt) {
      this.mem.swapAt = now + 150;
      await this.page.keyboard.press({ crowbar: 'Digit1', shotgun: 'Digit2', uzi: 'Digit3' }[act.weapon]);
    }
    await this.keys(want);
  }
  /** След последних секунд: что было рядом, когда падало здоровье, — для разбора смерти */
  trace(s, act) {
    const p = s.player;
    const m = this.mem;
    m.ticks = (m.ticks ?? 0) + 1;
    m.trail ??= [];
    if (m.prevHp !== undefined && p.hp < m.prevHp) {
      const near = s.zombies
        .filter((z) => dist(z, p) < 40)
        .map((z) => `${z.kind}@${Math.round(dist(z, p))}`)
        .join(' ');
      const props = s.props.filter((q) => dist(q, p) < 40).map((q) => q.kind);
      const boss = s.bosses.map((b) => `${b.chassis}:${b.state}${b.attack ? `/${b.attack}` : ''}@${Math.round(dist(b, p))}`).join(' ');
      const extra = [s.mines.length ? `mines ${s.mines.length}` : '', s.grenades.length ? `grenades ${s.grenades.length}` : '', s.shots.length ? `shots ${s.shots.length}` : '']
        .filter(Boolean)
        .join(' ');
      m.trail.push(`t=${s.time.toFixed(1)} -${r1(m.prevHp - p.hp)} hp→${r1(p.hp)} [${act?.why ?? ''} ${p.weapon} ${p.shells}/${p.uzi}] near: ${near || '-'} ${boss} ${props.join(',')} ${extra}`.trim());
      if (m.trail.length > 12) m.trail.shift();
    }
    m.prevHp = p.hp;
  }
  /** Застревание: стоит на месте, хотя идёт, — пара шагов вбок */
  unstick(s, act) {
    const m = this.mem;
    const p = s.player;
    const t = s.time;
    if (m.jiggle > t && m.jiggleV) {
      act.move = m.jiggleV;
      return;
    }
    if (!act.move) {
      m.lastPos = { x: p.x, y: p.y, t };
      return;
    }
    if (!m.lastPos || dist(m.lastPos, p) > 8) m.lastPos = { x: p.x, y: p.y, t };
    else if (t - m.lastPos.t > 1.2) {
      const side = Math.random() < 0.5 ? 1 : -1;
      m.jiggleV = freeDir(s, { x: -act.move.y * side, y: act.move.x * side });
      m.jiggle = t + 0.5;
      m.lastPos = { x: p.x, y: p.y, t };
      m.stuck = (m.stuck ?? 0) + 1;
      act.move = m.jiggleV;
    }
  }
}

/**
 * Решение тика для обычной улицы и арены: дойти до точки goal (через route), по пути драться.
 * goal — {x, y, kind}; kind: 'switch' — бить по телу вплотную, 'hold' — стоять, 'exit' — войти в выход.
 */
async function think(bot, s, goal) {
  const p = s.player;
  const m = bot.mem;
  const act = { move: null, aim: null, fire: false, weapon: null, why: '' };
  const fight = chooseFight(s, m);
  const dz = danger(s);

  // путь к цели
  let step = null;
  let crate = null;
  if (goal && goal.kind !== 'hold') {
    const pre = s.prefetch;
    const r = pre && pre.x === goal.x && pre.y === goal.y ? pre.route : await bot.route(goal.x, goal.y, 4);
    m.lastGoal = { x: goal.x, y: goal.y };
    // крюк за находкой или ящиком — только если по пути близко; иначе забыть о нём на время
    const detour = { pickup: goal.far ? 40 : goal.what === 'medkit' ? 22 : 12, crate: goal.far ? 300 : 6 }[goal.kind];
    if (detour && (!r || r.cells > detour)) {
      m.skip.set(`${goal.x},${goal.y}`, s.time + 30);
      return null;
    }
    if (r && r.path.length) {
      const wp = r.path[Math.min(1, r.path.length - 1)];
      step = norm(wp.x - p.x, wp.y - p.y);
      if (r.crate && dist(r.crate, p) < CELL * 2.2) crate = r.crate;
    } else if (r && !r.path.length) step = null;
    else step = norm(goal.x - p.x, goal.y - p.y);
    if (goal.kind === 'exit' || goal.kind === 'pickup' || goal.kind === 'goal') {
      // на точку: последние пиксели — прямо к ней
      if (dist(goal, p) < CELL * 1.2) step = norm(goal.x - p.x, goal.y - p.y);
    }
  }

  if (fight.target) {
    act.aim = { x: fight.target.x, y: fight.target.y };
    act.weapon = fight.weapon;
    act.fire = fight.fire;
  }

  // обступили: уходить туда, где реже, — сумма отталкиваний от ближних, стреляя на ходу
  const close = s.zombies.filter((z) => z.state !== 'dead' && !z.flee && dist(z, p) < 48);
  let crowdAway = null;
  if (close.length >= 3) {
    let rx = 0;
    let ry = 0;
    for (const z of close) {
      const d = Math.max(4, dist(z, p));
      rx += (p.x - z.x) / (d * d);
      ry += (p.y - z.y) / (d * d);
    }
    crowdAway = freeDir(s, norm(rx, ry));
  }

  if (dz) {
    act.move = freeDir(s, dz.v);
    act.why = dz.why;
  } else if (crowdAway) {
    act.move = crowdAway;
    act.why = `crowd ${close.length}`;
  } else if (fight.target && fight.isBoss) {
    // за патронами — по пути стреляя; иначе дистанция и обход
    const fetch = goal?.kind === 'pickup' && step;
    act.move = fetch ? step : bossMove(s, fight, m);
    act.why = fetch ? `boss, fetch ${goal.what}` : 'boss';
  } else if (fight.target && fight.target.kind === 'spitter' && fight.weapon === 'crowbar' && fight.d < 190) {
    // плевун держит дистанцию и плюётся: без патронов — догнать и добить монтировкой
    act.move = norm(fight.target.x - p.x, fight.target.y - p.y);
    act.why = 'chase spitter';
  } else if (fight.target && fight.d < 90 && !fight.target.flee) {
    const t = fight.target;
    if (fight.weapon === 'crowbar') {
      // вплотную: подойти на дистанцию удара, толпа — отступать
      const crowd = fight.crowd ?? 0;
      if (crowd >= 3 && p.hp < p.maxHp * 0.5) act.move = freeDir(s, norm(p.x - t.x, p.y - t.y));
      else if (fight.d > RANGE.crowbar + t.r - 6) act.move = norm(t.x - p.x, t.y - p.y);
      act.why = 'melee';
    } else {
      // ствол: держать дистанцию, иначе идти по делу и стрелять на ходу
      const keep = fight.weapon === 'shotgun' ? 34 : 55;
      if (fight.d < keep && t.kind !== 'spitter') act.move = freeDir(s, norm(p.x - t.x, p.y - t.y));
      else act.move = step;
      act.why = `gun ${fight.weapon}`;
    }
  } else if (fight.target && fight.target.flee && fight.target.id === s.goal?.carrier) {
    // Без стрельбы нужно догнать носителя, с узи достаточно держать в пределах выстрела.
    const t = fight.target;
    act.move = fight.weapon === 'crowbar' || fight.d > 120 || !t.los ? step : null;
    act.why = 'carrier';
  } else {
    act.move = step;
    act.why = goal ? goal.kind : 'idle';
  }

  // ящик на пути или цель — тело: монтировкой
  const hitBody = crate ?? ((goal?.kind === 'switch' || goal?.kind === 'crate') && dist(goal, p) < CELL * 1.9 ? goal : null);
  if (!dz && hitBody && (!fight.target || fight.d > 50)) {
    act.aim = { x: hitBody.x, y: hitBody.y };
    act.weapon = 'crowbar';
    act.fire = p.weapon === 'crowbar';
    act.move = dist(hitBody, p) > CELL * 1.25 ? norm(hitBody.x - p.x, hitBody.y - p.y) : null;
    act.why = crate ? 'crate' : 'switch';
  }
  if (!act.aim && act.move) act.aim = { x: p.x + act.move.x * 60, y: p.y + act.move.y * 60 };
  bot.unstick(s, act);
  return act;
}

/** Бой с боссом: дистанция по оружию, обход по кругу, без лобового стояния */
function bossMove(s, fight, m) {
  const p = s.player;
  const b = fight.target;
  const want = fight.weapon === 'uzi' ? 105 : fight.weapon === 'shotgun' ? 55 : b.r + 16;
  const d = fight.d;
  const radial = norm(b.x - p.x, b.y - p.y);
  if (s.time > m.strafeT) {
    m.strafe = -m.strafe;
    m.strafeT = s.time + 2 + Math.random() * 2;
  }
  // во время замаха босса монтировкой не лезть
  if (fight.weapon === 'crowbar' && (b.state === 'telegraph' || b.state === 'attack'))
    return freeDir(s, { x: -radial.x, y: -radial.y });
  const perp = { x: -radial.y * m.strafe, y: radial.x * m.strafe };
  const k = d > want + 12 ? 1 : d < want - 12 ? -1 : 0;
  const v = freeDir(s, norm(radial.x * k + perp.x * 0.8, radial.y * k + perp.y * 0.8));
  // стена по ходу обхода — развернуться
  if (Math.abs(v.x - norm(radial.x * k + perp.x * 0.8, radial.y * k + perp.y * 0.8).x) > 0.5) m.strafe = -m.strafe;
  return v;
}

// ------------------------------------------------------------------ цели города и арены
const skipped = (s, mem, q) => (mem.skip.get(`${q.x},${q.y}`) ?? -1) > s.time;

function nearestPickup(s, mem, kinds, maxD) {
  const p = s.player;
  let best = null;
  for (const q of s.pickups)
    if (kinds.includes(q.kind) && dist(q, p) < maxD && !skipped(s, mem, q) && (!best || dist(q, p) < dist(best, p))) best = q;
  return best;
}

function wantPickup(s, mem) {
  const p = s.player;
  if (p.hp < p.maxHp * 0.65) {
    const med = nearestPickup(s, mem, ['medkit'], 260);
    if (med) return { ...med, kind: 'pickup', what: 'medkit' };
  }
  const kinds = [];
  if (p.shells < 16) kinds.push('shells');
  if (p.uzi < 120) kinds.push('uziAmmo');
  const ammo = nearestPickup(s, mem, kinds, 110);
  return ammo ? { ...ammo, kind: 'pickup', what: ammo.kind } : null;
}

function cityGoal(s, mem) {
  const p = s.player;
  if (s.phase === 'bossFight') {
    // в зале: всё, что рядом, — подобрать; кончились патроны или здоровье — за находкой через весь зал
    const low = p.shells + p.uzi < 6 || p.hp < p.maxHp * 0.5;
    const kinds = ['shells', 'uziAmmo', ...(p.hp < p.maxHp * 0.8 ? ['medkit'] : [])];
    const q = nearestPickup(s, mem, kinds, low ? 400 : 60);
    if (q) return { ...q, kind: 'pickup', what: q.kind, far: low };
    // босс за колонной: идти к нему, бой начнётся, когда станет виден
    const b = s.bosses.find((o) => o.state !== 'dead');
    return b && !b.los ? { x: b.x, y: b.y, kind: 'boss' } : { ...s.hall, kind: 'hold' };
  }
  const pick = wantPickup(s, mem);
  if (pick) return pick;
  if (s.salvage && !skipped(s, mem, s.salvage)) return { ...s.salvage, kind: 'crate', far: true };
  const crate = s.crates.find((c) => dist(c, p) < CELL * 3.5 && !skipped(s, mem, c));
  if (crate && !s.zombies.some((z) => dist(z, p) < 70)) return { ...crate, kind: 'crate' };
  if (!s.hasKey) {
    const g = s.goal;
    if (g.kind === 'switches') return { ...g.spot, kind: 'switch' };
    return { ...g.spot, kind: 'goal' };
  }
  return { ...s.hall, kind: 'hall' };
}

function arenaGoal(s, mem, bankAt) {
  const p = s.player;
  if (s.phase === 'exitOpen' && (s.level >= bankAt || p.hp < p.maxHp * 0.4)) return { ...s.exit, kind: 'exit' };
  const pick = wantPickup(s, mem);
  if (pick) return pick;
  const crate = s.crates.find((c) => dist(c, p) < CELL * 4 && !skipped(s, mem, c));
  if (crate && !s.zombies.some((z) => dist(z, p) < 80)) return { ...crate, kind: 'crate' };
  // выход открыт, но остаёмся на ×2: подальше от него, чтобы не вынести случайно
  if (s.phase === 'exitOpen' && dist(s.exit, p) < 60) return { x: p.x + (p.x - s.exit.x), y: p.y + (p.y - s.exit.y), kind: 'goal' };
  return null;
}

// ------------------------------------------------------------------ запись сценария
class Record {
  constructor(name, page) {
    this.name = name;
    this.dir = path.join(OUT, name);
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    this.page = page;
    this.t0 = Date.now();
    this.lines = [];
    this.errors = [];
    this.shotN = 0;
    this.result = { scenario: name };
  }
  real() {
    return r1((Date.now() - this.t0) / 1000);
  }
  say(text) {
    const line = `[${String(this.real()).padStart(6)}s] ${text}`;
    this.lines.push(line);
    console.log(`${this.name.padEnd(22)} ${line}`);
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, 'log.txt'), this.lines.join('\n') + '\n');
  }
  async shot(stage) {
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, `${String(this.shotN++).padStart(2, '0')}-${stage}.png`);
    await this.page.screenshot({ path: file }).catch(() => undefined);
    return file;
  }
  done(extra) {
    fs.mkdirSync(this.dir, { recursive: true });
    Object.assign(this.result, extra, { realSeconds: this.real(), consoleErrors: this.errors.length, errors: this.errors.slice(0, 10) });
    fs.writeFileSync(path.join(this.dir, 'result.json'), JSON.stringify(this.result, null, 2) + '\n');
    return this.result;
  }
}

function watchErrors(page, rec) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/favicon\.ico/.test(text) || /favicon\.ico/.test(m.location()?.url ?? '')) return;
    rec.errors.push(`console: ${text}`);
    rec.say(`CONSOLE ERROR: ${text}`);
  });
  page.on('pageerror', (e) => {
    rec.errors.push(`pageerror: ${e.message}`);
    rec.say(`PAGE ERROR: ${e.message}`);
  });
}

// ------------------------------------------------------------------ сценарий: поход по городам
/**
 * Играть город за городом. stop: 'nextCity' — после выбора улучшения дождаться брифинга следующего города и сыграть
 * в нём пару секунд; 'death' — до смерти (после maxCities городов бот перестаёт драться и ждёт конца).
 */
async function playCity(page, rec, o) {
  const bot = new Bot(page, rec.name, rec);
  const cities = [];
  let cur = null;
  let lastPhase = null;
  let lastHp = null;
  let startLevel = null;
  let giveUp = false;
  let lastLog = 0;
  let lastGoalDone = 0;
  let finished = null;
  let last = null;
  const shotsTaken = new Set();
  const once = async (key, stage) => {
    if (shotsTaken.has(key)) return;
    shotsTaken.add(key);
    await rec.shot(stage);
  };

  while (!finished) {
    const s = await bot.peek();
    if (!s) {
      await sleep(100);
      continue;
    }
    startLevel ??= s.level;
    last = s;
    if (!cur || cur.level !== s.level) {
      cur = {
        level: s.level,
        goal: s.goal.kind,
        weather: s.weather,
        hpStart: s.player.hp,
        maxHp: s.player.maxHp,
        hpLost: { search: 0, boss: 0 },
        healed: 0,
        parts: [],
        tGoal: null,
        tDoor: null,
        tBoss: null,
        boss: null,
        result: null,
        upgrade: null,
        stuck: 0,
        realStart: rec.real(),
      };
      cities.push(cur);
      lastGoalDone = 0;
      if (cities.length > 1 && o.stop === 'nextCity') {
        await once(`brief${s.level}`, `city${s.level}-briefing`);
        rec.say(`next city ${s.level} briefing (${s.goal.kind}, ${s.weather}) — entering`);
      }
    }
    const p = s.player;
    if (lastHp !== null && s.phase !== 'briefing') {
      const dh = p.hp - lastHp;
      if (dh < 0) cur.hpLost[s.phase === 'bossFight' ? 'boss' : 'search'] += -dh;
      else if (dh > 0 && s.phase !== 'cleared') cur.healed += dh;
    }
    lastHp = p.hp;

    // ---------------- плакаты
    if (s.ui.briefing) {
      await bot.release();
      await once(`brief${s.level}`, `city${s.level}-briefing`);
      if (cities.length > 1 && o.stop === 'nextCity' && cur.nextStarted) {
        finished = 'next city started';
        break;
      }
      const key = ORDER ? `Digit${ORDER}` : 'Enter';
      rec.say(`city ${s.level}: briefing, goal=${s.goal.kind}, weather=${s.weather}, hp ${p.hp}/${p.maxHp} → ${key}`);
      await bot.tap(key);
      await sleep(250);
      if (cities.length > 1 && o.stop === 'nextCity') {
        cur.nextStarted = true;
        await sleep(3000 / (o.speed || 1));
        const after = await bot.peek();
        await rec.shot(`city${s.level}-started`);
        rec.say(`city ${s.level} started: phase=${after?.phase}, t=${after?.runTime?.toFixed(1)}s`);
        finished = 'next city started';
        break;
      }
      continue;
    }
    if (s.ui.intro) {
      await bot.release();
      await once(`intro${s.level}`, `city${s.level}-boss-intro`);
      continue;
    }
    if (s.ui.closed) {
      await bot.release();
      await page.waitForSelector('.city-poster.closed', { timeout: 10000 });
      await rec.shot('daily-finish');
      cur.result = s.contract?.status === 'met' ? 'order complete' : 'order missed';
      cur.contract = s.contract;
      cur.tBoss = s.runTime;
      rec.say(`daily: ${cur.result}, t=${s.runTime.toFixed(1)}s, ${JSON.stringify(s.contract)}`);
      finished = 'daily';
      break;
    }
    if (s.ui.cleared) {
      await bot.release();
      await once(`clr${s.level}`, `city${s.level}-cleared`);
      cur.contract = s.contract;
      if (FINISH && s.cleared >= FINISH) {
        await bot.tap('KeyF');
        await page.waitForSelector('.city-poster.closed', { timeout: 5000 });
        await rec.shot('shift-closed');
        rec.say(`closed shift: ${s.score}, ${JSON.stringify(s.contract)}`);
        finished = 'shift closed';
        break;
      }
      rec.say(`city ${s.level}: cleared plate (score ${s.score}, kills ${s.kills}) → Enter`);
      await bot.tap('Enter');
      await sleep(300);
      continue;
    }
    if (s.ui.upgrade) {
      await bot.release();
      await once(`up${s.level}`, `city${s.level}-upgrade`);
      const offer = s.ui.upgrade;
      let i = 0;
      for (const id of UP_PREF) {
        const k = offer.indexOf(id);
        if (k >= 0) {
          i = k;
          break;
        }
      }
      cur.upgrade = offer[i];
      cur.offer = offer;
      rec.say(`city ${s.level}: upgrades offered [${offer.join(', ')}] → key ${i + 1} (${offer[i]})`);
      await bot.tap(`Digit${i + 1}`);
      await sleep(400);
      await rec.shot(`city${s.level}-upgrade-picked`);
      continue;
    }
    if (s.phase === 'dead') {
      await bot.release();
      if (!cur.result) {
        cur.result = 'died';
        cur.rate = r1((cur.ticks ?? 0) / Math.max(1, s.runTime));
        cur.tBoss = lastPhase === 'bossFight' ? s.runTime : null;
        cur.diedIn = lastPhase;
        cur.lastHits = bot.mem.trail ?? [];
        for (const line of cur.lastHits) rec.say(`    hit ${line}`);
        rec.say(`city ${s.level}: DIED in ${lastPhase} at t=${s.runTime.toFixed(1)}s (score ${s.score}, cleared ${s.cleared})`);
        await rec.shot(`city${s.level}-died`);
      }
      if (s.ui.dead) {
        await sleep(300);
        await rec.shot('dead-plate');
        finished = 'dead';
        rec.result.menuAfter = await backToMenu(page, rec);
        break;
      }
      await sleep(100);
      continue;
    }
    if (s.phase === 'cleared') {
      await bot.release();
      if (!cur.result) {
        cur.result = 'boss killed';
        cur.rate = r1((cur.ticks ?? 0) / Math.max(1, s.runTime));
        cur.tBoss = s.runTime;
        rec.say(`city ${s.level}: BOSS DOWN at t=${s.runTime.toFixed(1)}s, hp ${p.hp.toFixed(0)}/${p.maxHp}, lost in fight ${cur.hpLost.boss.toFixed(0)}`);
        await rec.shot(`city${s.level}-boss-down`);
        if (o.stop === 'death' && s.cleared >= o.maxCities) giveUp = true;
      }
      await sleep(80);
      continue;
    }

    // ---------------- этапы
    if (lastPhase !== s.phase) {
      if (s.phase === 'search') {
        rec.say(`city ${s.level}: search started`);
      } else if (s.phase === 'bossFight') {
        cur.tDoor = s.runTime;
        const b = s.bosses[0];
        cur.boss = b ? `${b.chassis} ${b.maxHp}hp` : '?';
        rec.say(`city ${s.level}: entered hall at t=${s.runTime.toFixed(1)}s, boss ${cur.boss}, hp ${p.hp.toFixed(0)}/${p.maxHp}, ammo ${p.shells}/${p.uzi}`);
        await rec.shot(`city${s.level}-hall`);
      }
      lastPhase = s.phase;
    }
    const doneN = s.goal.done.filter(Boolean).length;
    if (doneN > lastGoalDone) {
      lastGoalDone = doneN;
      cur.parts.push(r1(s.runTime));
      rec.say(`city ${s.level}: goal part ${doneN}/${s.goal.done.length} at t=${s.runTime.toFixed(1)}s`);
      await rec.shot(`city${s.level}-part${doneN}`);
    }
    if (s.hasKey && cur.tGoal === null) {
      cur.tGoal = s.runTime;
      rec.say(`city ${s.level}: GOAL DONE (door open) at t=${s.runTime.toFixed(1)}s, hp ${p.hp.toFixed(0)}/${p.maxHp}`);
      await rec.shot(`city${s.level}-goal-done`);
    }
    if (s.phase === 'search' && s.runTime > 5 && !shotsTaken.has(`walk${s.level}`)) await once(`walk${s.level}`, `city${s.level}-walking`);
    if (s.phase === 'bossFight' && s.bosses[0] && s.bosses[0].hp < s.bosses[0].maxHp * 0.5)
      await once(`bosshalf${s.level}`, `city${s.level}-boss-half`);

    // тайм-ауты в игровых секундах
    const limit = s.phase === 'search' ? (s.hasKey ? 600 : 480) : 600;
    if (s.runTime > limit) {
      cur.result = `timeout in ${s.phase}`;
      rec.say(`city ${s.level}: TIMEOUT in ${s.phase} at (${p.x},${p.y}), goal ${JSON.stringify(s.goal.spot)}`);
      await rec.shot(`city${s.level}-timeout`);
      finished = 'timeout';
      break;
    }

    // ---------------- игра
    if ((ORDER || s.daily) && !giveUp && s.phase === 'search' && s.decoy && !s.decoy.left &&
        s.decoy.remaining === 0 && s.zombies.filter((z) => z.los && dist(z, p) < 100).length >= 3) {
      await bot.tap('KeyQ');
      rec.say(`decoy at ${s.runTime.toFixed(1)}s`);
    }
    if (giveUp) {
      // поход отыгран: сдаться — стоять без оружия, пока не съедят
      await bot.apply(s, { move: null, aim: null, fire: false, weapon: null });
      await sleep(100);
      continue;
    }
    // крюк за находкой оказался длинным — think вернул null и запомнил её; следующая цель
    let goal = null;
    let act = null;
    for (let i = 0; i < 5 && !act; i++) act = await think(bot, s, (goal = cityGoal(s, bot.mem)));
    act ??= { move: null, aim: null, fire: false, weapon: null, why: 'no goal' };
    cur.stuck = bot.mem.stuck ?? 0;
    bot.trace(s, act);
    cur.ticks = (cur.ticks ?? 0) + 1;
    await bot.apply(s, act);
    if (Date.now() - lastLog > 10000) {
      lastLog = Date.now();
      rec.say(
        `  t=${s.runTime.toFixed(0)}s ${s.phase} hp ${p.hp.toFixed(0)}/${p.maxHp} ammo ${p.shells}/${p.uzi} ${p.weapon} ` +
          `zombies ${s.zombies.length} → ${goal?.kind}${goal?.what ? `:${goal.what}` : ''} (${act.why})` +
          (s.bosses[0] ? ` boss ${s.bosses[0].hp}/${s.bosses[0].maxHp}` : ''),
      );
    }
  }
  await bot.release();
  // итог — по последнему снимку игры: после M страница уже в меню
  const s = last;
  return {
    finished,
    startLevel,
    cities: cities.map((c) => ({ ...c, tGoal: c.tGoal && r1(c.tGoal), tDoor: c.tDoor && r1(c.tDoor), tBoss: c.tBoss && r1(c.tBoss), hpLost: { search: Math.round(c.hpLost.search), boss: Math.round(c.hpLost.boss) }, healed: Math.round(c.healed) })),
    score: s?.score,
    cleared: s?.cleared,
    kills: s?.kills,
    upgrades: s?.upgrades,
  };
}

// ------------------------------------------------------------------ сценарий: арена
async function playArena(page, rec, o) {
  const bot = new Bot(page, rec.name, rec);
  let lastLevel = 0;
  let lastWave = 0;
  let lastHp = null;
  let hpLost = 0;
  let lastLog = 0;
  const t0 = Date.now();
  while (true) {
    const s = await bot.peek();
    if (!s) {
      await sleep(100);
      continue;
    }
    const p = s.player;
    if (lastHp !== null && p.hp < lastHp) hpLost += lastHp - p.hp;
    lastHp = p.hp;
    if (s.level !== lastLevel) {
      lastLevel = s.level;
      rec.say(`arena level ${s.level} ×${s.mult}, hp ${p.hp.toFixed(0)}/${p.maxHp}, at stake ${s.atStake}`);
      await rec.shot(`level${s.level}`);
    }
    if (s.wave !== lastWave) {
      lastWave = s.wave;
      if (s.wave > 0) rec.say(`  wave ${s.wave}/${s.waves} at t=${s.runTime.toFixed(1)}s, hp ${p.hp.toFixed(0)}`);
    }
    if (s.phase === 'banked' && s.ui.banked) {
      await bot.release();
      rec.say(`BANKED ${s.banked} on level ${s.level} at t=${s.runTime.toFixed(1)}s, kills ${s.kills}`);
      await sleep(500);
      await rec.shot('banked');
      const menuAfter = await backToMenu(page, rec);
      return { menuAfter, result: 'banked', score: s.banked, level: s.level, kills: s.kills, hpLost: Math.round(hpLost), t: r1(s.runTime) };
    }
    if (s.phase === 'dead') {
      await bot.release();
      if (s.ui.dead) {
        rec.say(`DIED on level ${s.level} at t=${s.runTime.toFixed(1)}s, kills ${s.kills}`);
        for (const line of bot.mem.trail ?? []) rec.say(`    hit ${line}`);
        await sleep(400);
        await rec.shot('dead');
        const menuAfter = await backToMenu(page, rec);
        return { menuAfter, result: 'died', score: 0, level: s.level, kills: s.kills, hpLost: Math.round(hpLost), t: r1(s.runTime) };
      }
      await sleep(100);
      continue;
    }
    if (Date.now() - t0 > (o.maxSeconds ?? 900) * 1000) {
      rec.say('TIMEOUT');
      await rec.shot('timeout');
      return { result: 'timeout', level: s.level, kills: s.kills };
    }
    if (s.phase === 'exitOpen' && !rec._exitShot?.[s.level]) {
      rec._exitShot = { ...rec._exitShot, [s.level]: true };
      rec.say(`  exit open on level ${s.level}, at stake ${s.atStake}, hp ${p.hp.toFixed(0)} → ${s.level >= o.bankAt || p.hp < p.maxHp * 0.4 ? 'bank' : 'stay ×2'}`);
      await rec.shot(`level${s.level}-exit-open`);
    }
    let act = null;
    for (let i = 0; i < 5 && !act; i++) act = await think(bot, s, arenaGoal(s, bot.mem, o.bankAt) ?? { kind: 'hold' });
    act ??= await think(bot, s, { kind: 'hold' });
    bot.trace(s, act);
    await bot.apply(s, act);
    if (Date.now() - lastLog > 10000) {
      lastLog = Date.now();
      rec.say(`  t=${s.runTime.toFixed(0)}s ${s.phase} hp ${p.hp.toFixed(0)}/${p.maxHp} ammo ${p.shells}/${p.uzi} zombies ${s.zombies.length} (${act.why})`);
    }
  }
}

// ------------------------------------------------------------------ меню
/** M на итоговом плакате → снова стартовый плакат; true — меню открылось */
async function backToMenu(page, rec) {
  await page.keyboard.press('KeyM');
  const ok = await page
    .waitForSelector('.menu .menu-play', { timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  await sleep(300);
  await rec.shot('menu-after');
  const board = ok ? (await page.locator('.menu').innerText()).replace(/\s+/g, ' ').slice(0, 300) : '';
  rec.say(`M → menu ${ok ? 'opened' : 'DID NOT OPEN'}${ok ? `: ${board}` : ''}`);
  return ok;
}
async function menuPlay(page, rec, mode, name) {
  await page.waitForSelector('.menu .menu-play', { timeout: 20000 });
  const input = page.locator('.menu-name input');
  if (name && !(await input.getAttribute('readonly'))) await input.fill(name);
  for (let i = 0; i < 3; i++) {
    const cur = await page.locator('.menu-mode.on').getAttribute('data-mode');
    if (cur === mode) break;
    await page.keyboard.press('ArrowDown');
    await sleep(150);
  }
  await rec.shot(`menu-${mode}`);
  rec.say(`menu: mode ${mode}, account line: ${(await page.locator('.menu-account').innerText()).trim()} → Enter`);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__GAME__?.ready && window.__GAME__.peek, null, { timeout: 30000 });
}

// ------------------------------------------------------------------ сервер dist/
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain', '.xml': 'application/xml' };
async function serveDist() {
  const root = path.resolve('dist');
  if (!fs.existsSync(path.join(root, 'play.html'))) throw new Error('no dist/play.html — run npm run build');
  const server = http.createServer((req, res) => {
    let f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!f.startsWith(root)) return res.writeHead(403).end();
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// ------------------------------------------------------------------ сценарии
const GOALS = [
  ['city1-key', 1, 'key'],
  ['city2-halves', 2, 'halves'],
  ['city3-carrier', 3, 'carrier'],
  ['city4-switches', 4, 'switches'],
];

function scenarioList() {
  if (ONLY === 'daily') return [{ name: 'daily', group: 'daily', kind: 'daily', query: 'lang=ru&bot=1', speed: 1 }];
  const list = [];
  const tag = AIM_ERROR || REACT_MS ? `-aim${AIM_ERROR}r${REACT_MS}` : '';
  SEEDS.forEach((seed, i) => {
    const speed = i === 0 ? 1 : SPEED;
    for (const [name, level, goal] of GOALS)
      list.push({ name: `${name}-s${seed}-x${speed}${tag}`, group: name, kind: 'city', seed, speed, query: `gym=city&seed=${seed}&level=${level}&goal=${goal}&lang=ru&speed=${speed}`, stop: FINISH ? 'shift' : 'nextCity' });
    list.push({ name: `trek-s${seed}-x${SPEED}${tag}`, group: 'trek', kind: 'city', seed, speed: SPEED, query: `gym=city&seed=${seed}&level=1&lang=ru&speed=${SPEED}`, stop: FINISH ? 'shift' : 'death', maxCities: 5 });
  });
  list.push({ name: `arena-menu${tag}`, group: 'arena-menu', kind: 'arena', speed: 1, query: 'lang=ru&bot=1', bankAt: 2 });
  return ONLY ? list.filter((s) => s.group === ONLY || s.name.startsWith(ONLY)) : list;
}

async function runScenario(browser, base, sc) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  if (DATE) await page.clock.setFixedTime(new Date(`${DATE}T12:00:00Z`));
  const rec = new Record(sc.name, page);
  watchErrors(page, rec);
  rec.say(`open ${base}/play.html?${sc.query}`);
  await page.goto(`${base}/play.html?${sc.query}`, { waitUntil: 'load' });
  let res;
  try {
    if (sc.kind === 'daily') {
      await page.click('.menu-mode[data-mode=city]');
      await page.click('.daily-button');
      await page.waitForFunction(() => window.__GAME__?.ready && window.__GAME__.peek, null, { timeout: 30000 });
      res = await playCity(page, rec, { stop: 'daily', speed: 1 });
    } else if (sc.kind === 'arena') {
      await menuPlay(page, rec, 'arena', 'Бот');
      res = await playArena(page, rec, { bankAt: sc.bankAt });
    } else {
      await page.waitForFunction(() => window.__GAME__?.ready && window.__GAME__.peek, null, { timeout: 30000 });
      res = await playCity(page, rec, { stop: sc.stop, maxCities: sc.maxCities ?? 99, speed: sc.speed });
    }
  } catch (e) {
    rec.say(`BOT CRASH: ${e.stack ?? e}`);
    await rec.shot('crash');
    res = { result: 'bot crash', error: String(e) };
  }
  await ctx.close();
  return rec.done({ ...sc, ...res });
}

// ------------------------------------------------------------------ рекорд из сыгранного забега (--site)
function lastCode(outbox) {
  const files = fs.readdirSync(outbox).filter((f) => f.endsWith('.eml')).sort();
  const eml = fs.readFileSync(path.join(outbox, files[files.length - 1]), 'utf8');
  const body = Buffer.from(eml.split(/\r?\n\r?\n/).slice(1).join('').replace(/\s/g, ''), 'base64').toString('utf8');
  return body.match(/\b(\d{6})\b/)[1];
}

async function siteRun(browser, base) {
  const out = [];
  const check = (ok, what) => {
    out.push({ ok, what });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  };

  // 1) не вошёл: забег арены до выноса, к /api никаких запросов, консоль чистая
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const rec = new Record('site-anon-arena', page);
    watchErrors(page, rec);
    const api = [];
    page.on('request', (r) => r.url().includes('/api/') && api.push(`${r.method()} ${new URL(r.url()).pathname}`));
    await page.goto(`${base}/play.html?lang=ru&bot=1`);
    await menuPlay(page, rec, 'arena', 'Аноним');
    const res = await playArena(page, rec, { bankAt: 1 });
    await sleep(1500);
    rec.done({ ...res, apiRequests: api });
    check(res.result === 'banked' || res.result === 'died', `anon arena run ended: ${res.result} ${res.score ?? ''}`);
    check(api.length === 0, `anon: no /api requests (${api.join(', ') || 'none'})`);
    check(rec.errors.length === 0, `anon: no console errors (${rec.errors.length})`);
    await ctx.close();
  }

  // 2) вошёл: вход на сайте, арена из меню, поход из меню — результаты сами в общей таблице
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const rec = new Record('site-signed-in', page);
  watchErrors(page, rec);
  const posts = [];
  page.on('request', (r) => r.url().includes('/api/scores') && r.method() === 'POST' && posts.push(r.postData()));
  page.on('response', (r) => r.url().includes('/api/scores') && r.request().method() === 'POST' && rec.say(`POST /api/scores → ${r.status()}`));
  await page.goto(`${base}/login.html?lang=ru`);
  const accept = page.locator('[data-cookie-accept], .cookie-banner button').first();
  if (await accept.isVisible().catch(() => false)) await accept.click();
  await page.fill('#login-email', `bot${Date.now()}@example.com`);
  for (const box of await page.locator('input[type=checkbox][required]').all()) await box.check();
  await page.locator('form button[type=submit]').first().click();
  await page.waitForSelector('#login-code');
  await sleep(300);
  await page.fill('#login-code', lastCode(OUTBOX));
  await page.locator('form button[type=submit]').first().click();
  await page.waitForURL(/account|play|index|\/$/, { timeout: 10000 });
  const me = await page.evaluate(() => fetch('/api/me').then((r) => r.json()));
  check(!!me.user, `signed in as "${me.user?.name}"`);
  await rec.shot('signed-in');

  // в игру — по ссылке «Играть» с главной страницы, затем тот же адрес с ?bot=1 (снимок для бота)
  await page.goto(`${base}/?lang=ru`);
  const playLink = page.locator('a[href*="play.html"]').first();
  check(await playLink.isVisible().catch(() => false), `landing has a play link (${await playLink.getAttribute('href').catch(() => '?')})`);
  await page.goto(`${base}/play.html?lang=ru&bot=1`);
  await menuPlay(page, rec, 'arena');
  const arena = await playArena(page, rec, { bankAt: 2 });
  rec.say(`arena result: ${JSON.stringify(arena)}`);
  await sleep(2500);
  const arenaBoard = await page.evaluate(() => fetch('/api/scores?mode=arena').then((r) => r.json()));
  rec.say(`GET /api/scores?mode=arena → ${JSON.stringify(arenaBoard).slice(0, 400)}`);
  const arenaRow = (arenaBoard.top ?? arenaBoard.scores ?? []).find((r) => r.name === me.user.name);
  if (arena.result === 'banked') {
    check(!!arenaRow && arenaRow.score === arena.score && arenaRow.level === arena.level, `arena record on server: ${JSON.stringify(arenaRow)} vs played ${arena.score} lvl ${arena.level}`);
    check(arenaBoard.me?.score === arena.score, `arena "me" block: ${JSON.stringify(arenaBoard.me)}`);
  } else check(!arenaRow, `arena died → nothing sent (${JSON.stringify(arenaRow)})`);
  await sleep(11000); // сервер принимает результат не чаще раза в 10 с

  await page.goto(`${base}/play.html?lang=ru&bot=1`);
  await menuPlay(page, rec, 'city');
  const city = await playCity(page, rec, { stop: FINISH ? 'shift' : 'death', maxCities: MAX_CITIES, speed: 1 });
  rec.say(`city result: score ${city.score}, cleared ${city.cleared}`);
  await sleep(2500);
  const cityBoard = await page.evaluate(() => fetch('/api/scores?mode=city').then((r) => r.json()));
  rec.say(`GET /api/scores?mode=city → ${JSON.stringify(cityBoard).slice(0, 400)}`);
  const cityRow = (cityBoard.top ?? cityBoard.scores ?? []).find((r) => r.name === me.user.name);
  check(!!cityRow && cityRow.score === city.score && cityRow.level === city.cleared + (city.finished === 'shift closed' ? 0 : 1), `city record on server: ${JSON.stringify(cityRow)} vs played ${city.score}, cleared ${city.cleared}`);

  for (const [mode, rec2] of [['arena', arena], ['city', city]]) {
    await page.goto(`${base}/leaderboard.html?lang=ru${mode === 'city' ? '&mode=city' : ''}`);
    await page.waitForLoadState('networkidle');
    await rec.shot(`leaderboard-${mode}`);
    // своя строка таблицы: место, имя, очки, уровень (арена) или «город N · название» (города)
    const mine = await page
      .locator('tr.me td')
      .allInnerTexts()
      .catch(() => []);
    rec.say(`leaderboard ${mode}: my row = ${JSON.stringify(mine)}`);
    const score = mode === 'arena' ? (rec2.result === 'banked' ? rec2.score : null) : rec2.score;
    const level = mode === 'arena' ? rec2.level : rec2.cleared + (rec2.finished === 'shift closed' ? 0 : 1);
    if (score)
      check(
        mine.length === 4 && mine[1].includes(me.user.name) && mine[2].replace(/\D/g, '') === String(score) && mine[3].replace(/\D/g, ' ').trim().split(/\s+/)[0] === String(level),
        `leaderboard page (${mode}) row ${JSON.stringify(mine)} = ${me.user.name}, ${score}, level ${level}`,
      );
  }
  check(rec.errors.length === 0, `signed-in: no console errors (${rec.errors.length})`);
  rec.done({ arena, city, posts, me: me.user.name, checks: out });
  await ctx.close();
  return out;
}

// ------------------------------------------------------------------ запуск
const browser = await chromium.launch({ headless: !HEADED });
let server = null;
let exit = 0;
try {
  if (SITE) {
    const res = await siteRun(browser, String(SITE).replace(/\/$/, ''));
    exit = res.every((c) => c.ok) ? 0 : 1;
  } else {
    let base = opt('base', null);
    if (!base) ({ server, base } = await serveDist());
    const queue = scenarioList();
    const results = [];
    await Promise.all(
      Array.from({ length: Math.min(JOBS, queue.length) }, async () => {
        while (queue.length) results.push(await runScenario(browser, base, queue.shift()));
      }),
    );
    fs.mkdirSync(OUT, { recursive: true });
    const summaryFile = path.join(OUT, ONLY ? `summary-${ONLY}.json` : 'summary.json');
    fs.writeFileSync(summaryFile, JSON.stringify(results, null, 2) + '\n');
    console.log('\nscenario                     result              goal  door  boss   lost(s/b)  errors');
    for (const r of results) {
      const c = r.cities?.[0];
      console.log(
        `${r.name.padEnd(28)} ${String(c?.result ?? r.result ?? r.finished).padEnd(18)} ${String(c?.tGoal ?? '-').padStart(5)} ${String(c?.tDoor ?? '-').padStart(5)} ${String(c?.tBoss ?? '-').padStart(5)}  ${c ? `${c.hpLost.search}/${c.hpLost.boss}` : String(r.hpLost ?? '')}`.padEnd(90) +
          ` ${r.consoleErrors}`,
      );
    }
    console.log(`summary → ${summaryFile}`);
    exit = results.some((r) => r.consoleErrors > 0 || r.result === 'bot crash' || r.finished === 'timeout') ? 1 : 0;
  }
} finally {
  await browser.close();
  server?.close();
}
process.exit(exit);
