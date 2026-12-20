// Лендинг: продаёт игру. Разметка — чистая функция (её же вызывает сборка для статической версии);
// mountLanding вешает поведение: копирование ссылки, «выдать ещё город», просмотр кадров, блок входа.
import { mobileGuide } from '../../src/core/mobileGuide';
import { loadAccount } from '../../src/core/account';
import { generateBoss } from '../../src/systems/bossGen';
import { generateStory } from '../../src/systems/storyGen';
import type { SiteCtx } from '../ctx';
import type { Lang } from '../region';
import { esc, fmt, text } from '../text';

const SHOT_W = 1280;
const SHOT_H = 720;
type Shot = 'swarm' | 'crowd' | 'exit' | 'deal' | 'brief' | 'boss' | 'bossintro' | 'dead';

function img(name: Shot, lang: Lang, alt: string, sizes: string, eager = false): string {
  const base = `/site/shots/${name}-${lang}`;
  return (
    `<img src="${base}-${SHOT_W}.webp" srcset="${base}-640.webp 640w, ${base}-${SHOT_W}.webp ${SHOT_W}w" sizes="${sizes}" ` +
    `width="${SHOT_W}" height="${SHOT_H}" alt="${esc(alt)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" />`
  );
}

const nf = (lang: Lang, n: number): string => n.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-GB');

/** Одна выписка из генератора: тот же сюжет и босс, что получит игрок в городе с этим сидом и номером */
export function cityExtract(seed: number, level: number, lang: Lang): string {
  const t = text(lang).landing;
  const boss = generateBoss((Math.imul(seed, 7919) + level) >>> 0, level);
  const s = generateStory(seed, level, lang, { chassis: boss.chassis, weapons: boss.weapons, mod: boss.mod });
  const districts = Object.values(s.districtNames).slice(0, 3).map(esc).join(', ');
  return (
    `<article class="reg-row">` +
    `<div class="reg-city"><span class="reg-label">${fmt(t.cityNo, { n: level })}</span>` +
    `<h3>${esc(s.cityName)}</h3><p><span class="reg-label">${t.districts}</span> ${districts}</p></div>` +
    `<div class="reg-order"><span class="reg-label">${t.order}</span><b>${esc(s.briefing.title)}</b>` +
    `<p>${esc(s.briefing.lines[0])}</p></div>` +
    `<div class="reg-boss"><span class="reg-label">${t.boss}</span><b>${esc(s.bossIntro.name)}</b>` +
    `<i>${esc(s.bossIntro.title)}</i><q>${esc(s.bossIntro.line)}</q>` +
    `<span class="reg-hp">${fmt(t.hp, { hp: nf(lang, boss.hp) })}</span></div>` +
    `</article>`
  );
}

/** Сиды статической выписки: стабильны, чтобы страница не менялась от сборки к сборке */
const REGISTER: [number, number][] = [
  [42, 5],
  [1337, 8],
  [21, 3],
];

/** Знак «осторожно: зомби» — трафаретный силуэт на жёлтом треугольнике, как пиктограммы на знаках безопасности */
const SIGN =
  `<svg class="hero-sign" viewBox="0 0 120 108" aria-hidden="true" focusable="false">` +
  `<path d="M60 7 113 100H7Z" fill="#ffd21f" stroke="#15101c" stroke-width="7" stroke-linejoin="round"/>` +
  `<g transform="translate(33 42) scale(3.4)" fill="#15101c" shape-rendering="crispEdges"><path d="` +
  `M5 0h5v1H5zM4 1h7v3H4zM5 4h5v1H5zM4 5h3v1H4zM2 6h11v1H2zM1 7h13v1H1zM1 8h6v1H1zM1 9h5v3H1z` +
  `M2 12h2v1H2zM5 12h2v1H5zM1 13h2v1H1zM6 13h2v1H6zM1 14h2v1H1zM7 14h2v1H7zM0 15h2v1H0zM8 15h2v1H8z"/></g></svg>`;

const keys = (s: string): string =>
  s
    .split(' ')
    .filter((k) => k !== '·')
    .map((k) => `<kbd>${esc(k)}</kbd>`)
    .join('');

export function renderLanding(ctx: SiteCtx): string {
  const L = ctx.lang;
  const t = text(L).landing;
  const phone = mobileGuide[L];
  const shots: Shot[] = ['swarm', 'exit', 'deal', 'brief', 'boss', 'dead'];
  return (
    // Герой: большой плакат с названием, жёлтым клином и кадром
    `<section class="hero wrap" aria-labelledby="hero-title"><div class="poster hero-poster">` +
    `<p class="poster-no">${t.posterNo}</p>${SIGN}` +
    `<h1 id="hero-title" class="hero-title"><span>Zombie</span> <span>Land</span></h1>` +
    `<p class="hero-slogan wedge">${t.slogan}</p>` +
    `<div class="hero-body"><div class="hero-copy"><p class="hero-lead">${t.lead}</p>` +
    `<div class="hero-cta desk-only"><a class="btn btn-big" href="/play.html?lang=${L}">${t.cta}</a><p class="note">${t.ctaNote} <a href="#how">${t.howTitle}</a></p></div>` +
    `<div class="hero-mobile touch-only"><a class="btn btn-big" href="/play.html?lang=${L}">${t.cta}</a><p>${t.mobileNote}</p><a class="phone-jump" href="#mobile">${phone.title}</a>` +
    `<button type="button" class="btn" data-copy-link>${t.copyLink}</button> <span class="note" role="status" data-copy-status></span></div>` +
    `</div><figure class="hero-shot">${img('swarm', L, t.heroAlt, '(min-width: 900px) 56vw, 100vw', true)}` +
    `<span class="stamp" aria-hidden="true">${t.stamp}</span></figure></div>` +
    `</div></section>` +
    // Два режима
    `<section class="modes wrap" aria-labelledby="modes-title"><h2 id="modes-title" class="section-title">${t.modesTitle}</h2>` +
    `<div class="modes-grid">` +
    `<article class="poster mode mode-arena"><h3 class="band">${t.arenaTitle}</h3>${img('exit', L, t.arenaAlt, '(min-width: 900px) 46vw, 100vw')}` +
    `<p class="mode-lead">${t.arenaLead}</p><ul class="rules">${t.arenaRules.map((r) => `<li>${r}</li>`).join('')}</ul>` +
    `<a class="btn btn-yellow mode-start" href="/play.html?lang=${L}&amp;mode=arena">${t.arenaStart}</a></article>` +
    `<article class="poster mode mode-city"><h3 class="band band-ink">${t.cityTitle}</h3>${img('boss', L, t.cityAlt, '(min-width: 900px) 46vw, 100vw')}` +
    `<p class="mode-lead">${t.cityLead}</p><ul class="rules">${t.cityRules.map((r) => `<li>${r}</li>`).join('')}</ul>` +
    `<a class="btn btn-yellow mode-start" href="/play.html?lang=${L}&amp;mode=city">${t.cityStart}</a></article>` +
    `</div></section>` +
    // Оружие и главное правило
    `<section class="kit wrap" aria-labelledby="kit-title"><div class="kit-grid">` +
    `<div class="poster kit-sheet"><h2 id="kit-title" class="band">${t.kitTitle}</h2><p class="kit-lead">${t.kitLead}</p>` +
    `<table class="kit-table"><thead><tr>${t.kitHead.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>` +
    t.kit
      .map(
        ([name, ammo, when], i) =>
          `<tr><td><span class="slot${i === 0 ? ' slot-on' : ''}">${i + 1}</span></td><th scope="row">${name}</th><td>${ammo}</td><td>${when}</td></tr>`,
      )
      .join('') +
    `</tbody></table></div>` +
    `<aside class="rule" aria-labelledby="rule-title"><h2 id="rule-title">${t.ruleTitle}</h2><p>${t.ruleText}</p></aside>` +
    `</div><p class="kit-extras">${t.extras}</p></section>` +
    // Генератор городов
    `<section class="cities wrap" aria-labelledby="cities-title"><h2 id="cities-title" class="section-title">${t.citiesTitle}</h2>` +
    `<p class="section-lead">${t.citiesLead}</p>` +
    `<div class="poster register"><div class="register-head"><h3>${t.registerCaption}</h3>` +
    `<button type="button" class="btn btn-yellow" data-more>${t.more}</button></div>` +
    `<div class="register-rows" data-rows aria-live="polite">${REGISTER.map(([s, l]) => cityExtract(s, l, L)).join('')}</div>` +
    `<p class="register-note">${t.moreNote}</p></div></section>` +
    // Кадры
    `<section class="gallery wrap" aria-labelledby="gallery-title"><h2 id="gallery-title" class="section-title">${t.galleryTitle}</h2>` +
    `<ul class="shots">` +
    shots
      .map(
        (s) =>
          `<li><figure><a href="/site/shots/${s}-${L}-${SHOT_W}.webp" data-lightbox>${img(s, L, t.shots[s as keyof typeof t.shots], '(min-width: 900px) 30vw, (min-width: 560px) 45vw, 100vw')}</a>` +
          `<figcaption>${t.shots[s as keyof typeof t.shots]}</figcaption></figure></li>`,
      )
      .join('') +
    `</ul><dialog class="lightbox" aria-label="${esc(t.galleryTitle)}"><form method="dialog"><button class="lightbox-close btn btn-paper" aria-label="✕">✕</button></form><img alt="" /></dialog></section>` +
    // Как играть: цель режимов, управление, тильда — настройки, оружие, серия, улучшения
    `<section class="howto wrap" id="how" aria-labelledby="how-title"><h2 id="how-title" class="section-title">${t.howTitle}</h2>` +
    `<section class="poster phone-guide" id="mobile" aria-labelledby="mobile-title"><h3 class="band" id="mobile-title">${phone.title}</h3>` +
    `<p>${phone.intro}</p><dl class="how-list">${phone.controls.map(([name, desc]) => `<div><dt>${name}</dt><dd>${desc}</dd></div>`).join('')}</dl></section>` +
    `<div class="how-grid">` +
    `<div class="poster how-goal"><h3 class="band">${t.goalTitle}</h3><dl class="how-list">` +
    t.goals.map(([m, d]) => `<div><dt>${m}</dt><dd>${d}</dd></div>`).join('') +
    `</dl></div>` +
    `<div class="poster controls"><h3 class="band band-ink">${t.controlsTitle}</h3>` +
    `<dl class="keys">${t.controls.map(([k, d]) => `<div><dt>${keys(k)}</dt><dd>${d}</dd></div>`).join('')}</dl>` +
    `<aside class="tilde" aria-labelledby="tilde-title"><div class="tilde-keys" aria-hidden="true">${t.tildeKeys.map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</div>` +
    `<div><h4 id="tilde-title">${t.tildeTitle}</h4><p>${t.tildeText}</p></div></aside>` +
    `<p class="note">${t.controlsNote}</p></div>` +
    `<div class="poster how-tips"><h3 class="band">${t.tipsTitle}</h3><dl class="how-list">` +
    t.tips.map(([h, d]) => `<div><dt>${h}</dt><dd>${d}</dd></div>`).join('') +
    `</dl></div>` +
    `</div></section>` +
    // Памятка
    `<section class="faq wrap" aria-labelledby="faq-title"><h2 id="faq-title" class="section-title">${t.faqTitle}</h2>` +
    t.faq.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('') +
    `</section>` +
    // Призыв войти
    `<section class="join wrap" aria-labelledby="join-title"><div class="poster join-poster">` +
    `<h2 id="join-title">${t.joinTitle}</h2><p data-join-text>${t.joinText}</p>` +
    `<div class="join-actions"><a class="btn btn-big" href="/login.html" data-join-btn>${t.joinBtn}</a>` +
    `<a class="join-board" href="/leaderboard.html">${t.joinBoard}</a></div></div></section>`
  );
}

export function mountLanding(root: HTMLElement, ctx: SiteCtx): void {
  const t = text(ctx.lang).landing;

  const copy = root.querySelector<HTMLButtonElement>('[data-copy-link]');
  const status = root.querySelector<HTMLElement>('[data-copy-status]');
  copy?.addEventListener('click', async () => {
    const url = `${location.origin}/`;
    try {
      await navigator.clipboard.writeText(url);
      if (status) status.textContent = t.copied;
    } catch {
      if (status) status.textContent = url; // буфер недоступен — хотя бы показать адрес
    }
  });

  const rows = root.querySelector<HTMLElement>('[data-rows]');
  root.querySelector('[data-more]')?.addEventListener('click', () => {
    if (!rows) return;
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const level = 1 + Math.floor(Math.random() * 9);
    rows.insertAdjacentHTML('afterbegin', cityExtract(seed, level, ctx.lang));
    rows.firstElementChild?.classList.add('reg-new');
    while (rows.children.length > 3) rows.lastElementChild?.remove();
  });

  const box = root.querySelector<HTMLDialogElement>('.lightbox');
  const big = box?.querySelector('img');
  for (const a of root.querySelectorAll<HTMLAnchorElement>('[data-lightbox]'))
    a.addEventListener('click', (e) => {
      if (!box || !big || typeof box.showModal !== 'function') return;
      e.preventDefault();
      big.src = a.href;
      big.alt = a.querySelector('img')?.alt ?? '';
      box.showModal();
    });
  box?.addEventListener('click', (e) => e.target === box && box.close());

  const acc = loadAccount();
  if (acc) {
    const p = root.querySelector('[data-join-text]');
    const b = root.querySelector<HTMLAnchorElement>('[data-join-btn]');
    if (p) p.innerHTML = fmt(t.joinIn, { name: esc(acc.name || text(ctx.lang).board.noname) });
    if (b) {
      b.href = `/play.html?lang=${ctx.lang}`;
      b.textContent = text(ctx.lang).nav.play;
    }
  }
}
