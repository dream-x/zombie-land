// Звук: SFX синтезируются на лету из src/data/sfx.json, музыка — зацикленный ogg из public/assets/music.
import sfxData from '../data/sfx.json';

export type SoundName =
  | 'decoy'
  | 'decoyPop'
  | 'swing'
  | 'crowbarHit'
  | 'shotgun'
  | 'uzi'
  | 'empty'
  | 'weaponSwitch'
  | 'zombieHit'
  | 'zombieDie'
  | 'zombieWindup'
  | 'spit'
  | 'playerHurt'
  | 'playerDie'
  | 'pickupAmmo'
  | 'pickupMedkit'
  | 'crateOpen'
  | 'dealAccept'
  | 'waveStart'
  | 'exitOpen'
  | 'exitTick'
  | 'bankScore'
  | 'uiClick'
  | 'pump'
  | 'crateHit'
  | 'grenadeTick'
  | 'explosion'
  | 'bossRoar'
  | 'bossTelegraph'
  | 'bossWave'
  | 'bossClang';

interface Layer {
  wave: 'sine' | 'square' | 'saw' | 'triangle' | 'noise';
  f0?: number; // Гц, старт
  f1?: number; // Гц, конец (экспоненциальный слайд)
  steps?: number[]; // арпеджио: множители f0
  stepDur?: number;
  dur: number; // с
  delay?: number;
  attack?: number;
  hold?: number; // сколько держать пик перед затуханием
  gain?: number;
  bits?: number; // бит-краш осциллятора
  crush?: number; // шум: удержание сэмпла (чем больше, тем грубее)
  filter?: 'lp' | 'bp' | 'hp';
  c0?: number; // срез, старт
  c1?: number; // срез, конец
  q?: number;
  lfoRate?: number; // вибрато, Гц
  lfoDepth?: number; // доля от частоты
}

interface SoundDef {
  gain?: number;
  jitter?: number; // случайный разброс высоты ±
  minGap?: number; // мс между одинаковыми звуками
  layers: Layer[];
}

const SOUNDS = sfxData as unknown as Record<SoundName, SoundDef>;
const WAVES = { sine: 'sine', square: 'square', saw: 'sawtooth', triangle: 'triangle' } as const;
const FILTERS = { lp: 'lowpass', bp: 'bandpass', hp: 'highpass' } as const;

let ctx: AudioContext | null = null;
let sfxBus: GainNode | null = null;
let musicBus: GainNode | null = null;
const volume = { sfx: 0.28, music: 0.5 };
// множители игрока (ползунки в паузе) поверх базовых уровней
const user = { sfx: 1, music: 1 };
let musicPaused = false;
const lastPlayed = new Map<SoundName, number>();
const noiseCache = new Map<number, AudioBuffer>();
const crushCache = new Map<number, Float32Array<ArrayBuffer>>();

interface MusicState {
  key: string;
  volume: number;
  rate: number;
  src: AudioBufferSourceNode | null;
  gain: GainNode | null;
}
let music: MusicState | null = null;
const musicBuffers = new Map<string, Promise<AudioBuffer>>();

function unlock(): void {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    // Лимитер на шине SFX: 30 выстрелов узи в секунду не должны клиповать
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.knee.value = 6;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    limiter.connect(ctx.destination);
    sfxBus = ctx.createGain();
    sfxBus.gain.value = volume.sfx * user.sfx;
    sfxBus.connect(limiter);
    musicBus = ctx.createGain();
    musicBus.gain.value = musicPaused ? 0 : volume.music * user.music;
    musicBus.connect(ctx.destination);
  }
  const c = ctx;
  void c.resume().then(() => {
    if (c.state !== 'running') return;
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    if (music && !music.src) startMusic(music);
  });
}

export function initAudio(): void {
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

function noiseBuffer(c: AudioContext, crush: number): AudioBuffer {
  let buf = noiseCache.get(crush);
  if (!buf) {
    buf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = buf.getChannelData(0);
    let v = 0;
    for (let i = 0; i < d.length; i++) {
      if (i % crush === 0) v = Math.random() * 2 - 1;
      d[i] = v;
    }
    noiseCache.set(crush, buf);
  }
  return buf;
}

function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  let curve = crushCache.get(bits);
  if (!curve) {
    const n = 2048;
    const levels = 2 ** bits / 2;
    curve = new Float32Array(n);
    for (let i = 0; i < n; i++) curve[i] = Math.round(((i / (n - 1)) * 2 - 1) * levels) / levels;
    crushCache.set(bits, curve);
  }
  return curve;
}

function playLayer(c: AudioContext, out: AudioNode, l: Layer, t0: number, pitch: number, gain: number): void {
  const start = t0 + (l.delay ?? 0);
  const end = start + l.dur;
  let node: AudioNode;
  let src: AudioScheduledSourceNode;
  let freq: AudioParam | null = null;

  if (l.wave === 'noise') {
    const n = c.createBufferSource();
    n.buffer = noiseBuffer(c, Math.max(1, Math.round(l.crush ?? 1)));
    n.loop = true;
    n.playbackRate.value = pitch;
    n.start(start, Math.random() * 0.9);
    src = n;
    node = n;
  } else {
    const o = c.createOscillator();
    o.type = WAVES[l.wave];
    const f0 = (l.f0 ?? 440) * pitch;
    o.frequency.setValueAtTime(f0, start);
    if (l.steps) {
      const step = l.stepDur ?? 0.05;
      l.steps.forEach((m, i) => o.frequency.setValueAtTime(f0 * m, start + i * step));
    } else if (l.f1 !== undefined && l.f1 !== l.f0) {
      o.frequency.exponentialRampToValueAtTime(Math.max(1, l.f1 * pitch), end);
    }
    o.start(start);
    freq = o.frequency;
    src = o;
    node = o;
    if (l.bits) {
      const ws = c.createWaveShaper();
      ws.curve = crushCurve(l.bits);
      node.connect(ws);
      node = ws;
    }
  }

  if (l.filter) {
    const f = c.createBiquadFilter();
    f.type = FILTERS[l.filter];
    f.Q.value = l.q ?? 0.7;
    const c0 = l.c0 ?? 2000;
    f.frequency.setValueAtTime(c0, start);
    if (l.c1 !== undefined && l.c1 !== c0) f.frequency.exponentialRampToValueAtTime(Math.max(20, l.c1), end);
    node.connect(f);
    node = f;
    if (!freq) freq = f.detune; // вибрато шума — по срезу фильтра (в центах)
  }

  if (l.lfoRate && l.lfoDepth && freq) {
    const lfo = c.createOscillator();
    lfo.frequency.value = l.lfoRate;
    const depth = c.createGain();
    // осциллятор: detune в центах, чтобы глубина не зависела от слайда частоты
    const target = l.wave === 'noise' ? freq : (src as OscillatorNode).detune;
    depth.gain.value = 1200 * Math.log2(1 + l.lfoDepth);
    lfo.connect(depth).connect(target);
    lfo.start(start);
    lfo.stop(end + 0.02);
  }

  const env = c.createGain();
  const peak = Math.max(0.0001, (l.gain ?? 1) * gain);
  const attack = Math.min(l.attack ?? 0.002, l.dur * 0.8);
  const hold = Math.min(l.hold ?? 0, Math.max(0, l.dur - attack - 0.005));
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(peak, start + attack);
  env.gain.setValueAtTime(peak, start + attack + hold);
  env.gain.exponentialRampToValueAtTime(0.0001, end);
  env.gain.setValueAtTime(0, end);
  node.connect(env).connect(out);
  src.stop(end + 0.02);
}

export function playSound(name: SoundName, opts?: { volume?: number; pitch?: number }): void {
  const def = SOUNDS[name];
  if (!def) return;
  const now = performance.now();
  if (now - (lastPlayed.get(name) ?? -Infinity) < (def.minGap ?? 0)) return;
  lastPlayed.set(name, now);

  const ev = window.__metrics?.events;
  if (ev && ev.length < 500) ev.push(`sfx:${name}`);

  if (!ctx || !sfxBus || ctx.state !== 'running') return;
  const jitter = def.jitter ?? 0;
  const pitch = (opts?.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * jitter);
  const gain = (def.gain ?? 1) * (opts?.volume ?? 1);
  const t0 = ctx.currentTime + 0.005;
  for (const l of def.layers) playLayer(ctx, sfxBus, l, t0, pitch, gain);
}

function loadMusic(c: AudioContext, key: string): Promise<AudioBuffer> {
  let p = musicBuffers.get(key);
  if (!p) {
    p = fetch(`${import.meta.env.BASE_URL}assets/music/${key}.ogg`)
      .then((r) => {
        if (!r.ok) throw new Error(`music ${key}: HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((data) => c.decodeAudioData(data));
    musicBuffers.set(key, p);
  }
  return p;
}

function startMusic(m: MusicState): void {
  const c = ctx;
  if (!c || !musicBus) return;
  loadMusic(c, m.key)
    .then((buf) => {
      if (music !== m || m.src || !musicBus) return; // пока грузилось, трек сменили или остановили
      const g = c.createGain();
      g.gain.value = m.volume;
      g.connect(musicBus);
      const s = c.createBufferSource();
      s.buffer = buf;
      s.loop = true; // буфер зацикливается без щелчка и паузы, в отличие от <audio loop>
      s.playbackRate.value = musicPaused ? 0.0001 : m.rate;
      s.connect(g);
      s.start();
      m.src = s;
      m.gain = g;
      const ev = window.__metrics?.events;
      if (ev && ev.length < 500) ev.push(`music:${m.key}`);
    })
    .catch((e: unknown) => {
      musicBuffers.delete(m.key);
      console.warn('[audio]', e);
    });
}

export function playMusic(key: string, opts?: { volume?: number; rate?: number }): void {
  const vol = opts?.volume ?? 1;
  const rate = opts?.rate ?? 1;
  if (music && music.key === key) {
    // тот же трек: меняем только громкость и скорость, без перезапуска
    music.volume = vol;
    music.rate = rate;
    if (ctx && music.src && music.gain) {
      music.gain.gain.setTargetAtTime(vol, ctx.currentTime, 0.1);
      if (!musicPaused) music.src.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.3);
    }
    return;
  }
  stopMusic();
  music = { key, volume: vol, rate, src: null, gain: null };
  if (ctx && ctx.state === 'running') startMusic(music);
}

export function stopMusic(): void {
  const m = music;
  music = null;
  if (!m || !m.src || !m.gain || !ctx) return;
  const t = ctx.currentTime;
  m.gain.gain.setTargetAtTime(0, t, 0.05);
  m.src.stop(t + 0.3);
}

function applyBus(kind: 'sfx' | 'music'): void {
  const bus = kind === 'sfx' ? sfxBus : musicBus;
  if (!ctx || !bus) return;
  const value = kind === 'music' && musicPaused ? 0 : volume[kind] * user[kind];
  bus.gain.setTargetAtTime(value, ctx.currentTime, 0.02);
}

export function setVolume(kind: 'sfx' | 'music', v: number): void {
  volume[kind] = Math.min(1, Math.max(0, v));
  applyBus(kind);
}

/** Громкость, выбранная игроком: 0..1 поверх базового уровня шины. */
export function setUserVolume(kind: 'sfx' | 'music', v: number): void {
  user[kind] = Math.min(1, Math.max(0, v));
  applyBus(kind);
}

/** Пауза музыки: трек замирает на месте и продолжается с той же ноты. */
export function setMusicPaused(paused: boolean): void {
  musicPaused = paused;
  applyBus('music');
  if (ctx && music?.src) music.src.playbackRate.setTargetAtTime(paused ? 0.0001 : music.rate, ctx.currentTime, 0.03);
}
