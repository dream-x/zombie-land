import { playSound } from '../core/audio';
import { getLang, t } from '../core/i18n';
import {
  exportRecipe,
  recipeLink,
  importRecipe,
  LAB_GROUPS,
  LAB_PRESETS,
  labChanged,
  labCount,
  labLastCount,
  labParam,
  labValue,
  onLab,
  parseRecipe,
  presetOn,
  resetAllLab,
  resetLab,
  restoreLastLab,
  setLab,
  togglePreset,
  type LabGroup,
  type LabParam,
} from '../core/lab';
import { isLabRun } from '../core/runGuard';
import './lab.css';

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const has = (k: string): boolean => t(k) !== k;

/** «3 изменения» / «1 change»: формы по-русски — 1, 2–4, 5+ */
export function changesText(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const form = getLang() === 'ru' ? (m10 === 1 && m100 !== 11 ? 'one' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'few' : 'many') : n === 1 ? 'one' : 'many';
  return t(`lab.changes.${form}`, { n });
}

/** Имя звена пути: своё для этого места → улучшение, сделка, сложность, место в городе из словаря игры → общее → ключ */
function segName(group: string, path: string[], seg: string): string {
  const own = `lab.g.${path.join('.')}`;
  if (has(own)) return t(own);
  const parent = path[path.length - 2];
  const game =
    group === 'cityUpgrades'
      ? `up.${seg}.name`
      : group === 'deals'
        ? `deal.${seg}.name`
        : group === 'difficulty'
          ? `settings.diff.${seg}`
          : parent === 'pois'
            ? `poi.${seg}.name`
            : '';
  if (game && has(game)) return t(game);
  return has(`lab.s.${seg}`) ? t(`lab.s.${seg}`) : seg;
}
const subName = (p: LabParam): string =>
  p.sub.map((s, i) => segName(p.group, [p.group, ...p.sub.slice(0, i + 1)], s)).join(' · ');
function paramName(p: LabParam): string {
  const own = `lab.p.${[p.group, ...p.sub, p.key].join('.')}`;
  const name = has(own) ? t(own) : has(`lab.k.${p.key}`) ? t(`lab.k.${p.key}`) : p.key;
  return p.idx < 0 ? name : `${name} · ${p.idx === 0 ? t('lab.from') : p.idx === 1 ? t('lab.to') : `#${p.idx + 1}`}`;
}

/** Поле ввода: буквы не доходят до игры и меню; Esc, F2 и ` / ~ (не Ё — это буква) работают как всегда */
function guardTyping(field: HTMLElement): void {
  field.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' || e.code === 'F2') return;
    if (e.code === 'Backquote' && (e.key === '`' || e.key === '~')) return e.preventDefault();
    e.stopPropagation();
  });
}

export interface LabPanel {
  /** сверить с моделью (открыли паузу, сменили вкладку) */
  render(): void;
  destroy(): void;
}

/**
 * Панель лаборатории: рецепты одной кнопкой, поиск, «только изменённые», копировать / вставить рецепт,
 * «Сбросить всё», группы чисел (раскрываются по щелчку). У каждого ползунка — исходное число и сброс к нему.
 * float — поверх идущей игры (F2): ползунок после отпускания отдаёт фокус, чтобы стрелки снова водили героя.
 */
export function mountLabPanel(host: HTMLElement, opts: { float?: boolean } = {}): LabPanel {
  const el = document.createElement('div');
  el.className = 'lab';
  el.innerHTML =
    `<div class="lab-top"><div class="lab-title"><b>${t('lab.title')}</b><span>${t('lab.tagline')}</span></div>` +
    `<div class="lab-status"></div></div>` +
    `<div class="lab-presets"><span class="lab-cap">${t('lab.presets')}</span>` +
    LAB_PRESETS.map((p) => `<button class="lab-preset" data-id="${p.id}">${t(`lab.preset.${p.id}`)}</button>`).join('') +
    `</div>` +
    `<div class="lab-tools"><input class="lab-search" type="search" spellcheck="false" placeholder="${t('lab.search')}" aria-label="${t('lab.search')}" />` +
    `<button data-a="changed" aria-pressed="false">${t('lab.onlyChanged')}</button>` +
    `<button data-a="copy">${t('lab.copy')}</button><button data-a="link">${t('lab.link')}</button><button data-a="paste">${t('lab.paste')}</button>` +
    `<button data-a="reset" class="lab-reset-all"></button></div>` +
    `<div class="lab-paste" hidden><textarea spellcheck="false" placeholder="${t('lab.paste.hint')}"></textarea>` +
    `<div><button data-a="apply">${t('lab.paste.apply')}</button><button data-a="cancel">${t('lab.paste.cancel')}</button></div></div>` +
    `<div class="lab-msg"></div>` +
    `<div class="lab-list"></div>`;
  host.append(el);
  const q = <T extends HTMLElement>(sel: string): T => el.querySelector<T>(sel)!;
  const status = q('.lab-status');
  const msg = q('.lab-msg');
  const search = q<HTMLInputElement>('.lab-search');
  const pasteBox = q('.lab-paste');
  const area = q<HTMLTextAreaElement>('.lab-paste textarea');
  const list = q('.lab-list');
  const resetBtn = q<HTMLButtonElement>('[data-a="reset"]');
  const onlyBtn = q<HTMLButtonElement>('[data-a="changed"]');
  guardTyping(search);
  guardTyping(area);

  let onlyChanged = false;
  let query = '';
  const open = new Set<string>();
  let msgTimer = 0;
  // для поиска: подпись, место и путь числа на языке игры
  const haystack = new Map<string, string>();
  for (const g of LAB_GROUPS)
    for (const p of g.params)
      haystack.set(p.path, `${paramName(p)} ${subName(p)} ${t(`lab.g.${g.id}`)} ${p.path}`.toLowerCase());

  const say = (text: string, bad = false): void => {
    msg.textContent = text;
    msg.classList.toggle('bad', bad);
    window.clearTimeout(msgTimer);
    msgTimer = window.setTimeout(() => (msg.textContent = ''), 4000);
  };

  const visible = (p: LabParam): boolean =>
    (!onlyChanged || labChanged(p.path)) && (!query || haystack.get(p.path)!.includes(query));

  const rowHtml = (p: LabParam): string => {
    const name = paramName(p);
    const pos = ((p.def - p.min) / (p.max - p.min || 1)) * 100;
    return (
      `<div class="lab-row" data-p="${p.path}"><span class="lab-name" title="${esc(name)} — ${p.path}">${esc(name)}</span>` +
      `<input type="range" min="${p.min}" max="${p.max}" step="${p.step}" value="${labValue(p.path)}" style="--def: ${pos}%" aria-label="${esc(name)}" />` +
      `<output></output><button class="lab-def"></button></div>`
    );
  };
  const groupRows = (g: LabGroup): string => {
    let sub = '';
    let html = '';
    for (const p of g.params) {
      if (!visible(p)) continue;
      const s = subName(p);
      if (s !== sub) html += `<div class="lab-sub">${esc(s || t('lab.more'))}</div>`;
      sub = s;
      html += rowHtml(p);
    }
    return html;
  };

  /** Список групп заново: при смене поиска или фильтра; открытые группы рисуют строки */
  const build = (): void => {
    const filtering = onlyChanged || query !== '';
    list.innerHTML = LAB_GROUPS.map((g) => {
      const n = g.params.filter(visible).length;
      if (filtering && n === 0) return '';
      const expanded = filtering || open.has(g.id);
      const mode = g.mode ? `<i class="lab-mode">${t(`lab.mode.${g.mode}`)}</i>` : '';
      return (
        `<section class="lab-group${expanded ? ' open' : ''}" data-g="${g.id}">` +
        `<button class="lab-gh" aria-expanded="${expanded}"><b>${t(`lab.g.${g.id}`)}</b>${mode}<span class="lab-n">${n}</span><em></em></button>` +
        `<div class="lab-rows">${expanded ? groupRows(g) : ''}</div></section>`
      );
    }).join('');
    if (filtering && !list.children.length) list.innerHTML = `<div class="lab-empty">${t('lab.nothing')}</div>`;
    sync();
  };

  /** Числа, подсветка, счётчики, кнопки — из модели; строки не пересоздаются (ползунок под пальцем не теряется) */
  const sync = (): void => {
    const count = labCount();
    status.innerHTML =
      count > 0
        ? `<b>${t('lab.status.on', { changes: changesText(count) })}</b><span>${t('lab.noRecords')}</span>`
        : `<span>${t(isLabRun() ? 'lab.status.tainted' : 'lab.status.off')}</span>`;
    status.classList.toggle('on', count > 0);
    for (const b of el.querySelectorAll<HTMLButtonElement>('.lab-preset')) {
      const on = presetOn(b.dataset.id!);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const restore = count === 0 && labLastCount() > 0;
    resetBtn.textContent = restore ? t('lab.restore', { changes: changesText(labLastCount()) }) : t('lab.resetAll');
    resetBtn.classList.toggle('restore', restore);
    resetBtn.disabled = count === 0 && !restore;
    onlyBtn.classList.toggle('on', onlyChanged);
    onlyBtn.setAttribute('aria-pressed', String(onlyChanged));
    for (const sec of list.querySelectorAll<HTMLElement>('.lab-group')) {
      const g = LAB_GROUPS.find((x) => x.id === sec.dataset.g)!;
      const n = g.params.filter((p) => labChanged(p.path)).length;
      const em = sec.querySelector('em')!;
      em.textContent = n > 0 ? String(n) : '';
      em.title = n > 0 ? changesText(n) : '';
    }
    for (const row of list.querySelectorAll<HTMLElement>('.lab-row')) {
      const path = row.dataset.p!;
      const p = labParam(path)!;
      const v = labValue(path);
      const on = labChanged(path);
      const input = row.querySelector('input')!;
      if (Number(input.value) !== v) input.value = String(v);
      row.querySelector('output')!.textContent = String(v);
      row.classList.toggle('on', on);
      const def = row.querySelector<HTMLButtonElement>('.lab-def')!;
      def.textContent = on ? `↺ ${p.def}` : String(p.def);
      def.disabled = !on;
      def.title = t('lab.default', { v: p.def });
    }
  };

  // ------------------------------------------------------------------ действия
  list.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const head = target.closest<HTMLButtonElement>('.lab-gh');
    if (head) {
      const id = head.parentElement!.dataset.g!;
      if (onlyChanged || query) return;
      if (open.has(id)) open.delete(id);
      else open.add(id);
      playSound('uiClick');
      build();
      list.querySelector<HTMLButtonElement>(`[data-g="${id}"] .lab-gh`)?.focus();
      return;
    }
    const def = target.closest<HTMLButtonElement>('.lab-def');
    if (def) {
      resetLab(def.parentElement!.dataset.p!);
      playSound('uiClick');
      def.parentElement!.querySelector('input')!.focus();
    }
  });
  list.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    const row = input.closest<HTMLElement>('.lab-row');
    if (row) setLab(row.dataset.p!, Number(input.value));
  });
  // поверх игры фокус на ползунке перехватывал бы стрелки и пробел
  if (opts.float) list.addEventListener('change', (e) => (e.target as HTMLElement).blur());
  // стрелки влево-вправо двигают ползунок и не должны доходить до меню
  list.addEventListener('keydown', (e) => {
    if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && e.target instanceof HTMLInputElement) e.stopPropagation();
  });

  for (const b of el.querySelectorAll<HTMLButtonElement>('.lab-preset')) {
    const id = b.dataset.id!;
    b.title = t(`lab.preset.${id}.desc`);
    b.addEventListener('click', () => {
      const was = presetOn(id);
      togglePreset(id);
      playSound(was ? 'uiClick' : 'dealAccept');
      say(`${t(`lab.preset.${id}`)}: ${t(was ? 'lab.preset.off' : 'lab.preset.on')} — ${t(`lab.preset.${id}.desc`)}`);
    });
    b.addEventListener('mouseenter', () => say(`${t(`lab.preset.${id}`)} — ${t(`lab.preset.${id}.desc`)}`));
  }
  search.addEventListener('input', () => {
    query = search.value.trim().toLowerCase();
    build();
  });
  const showPaste = (text: string): void => {
    pasteBox.hidden = false;
    area.value = text;
    area.focus();
    area.select();
  };
  const tools: Record<string, () => void> = {
    changed: () => {
      onlyChanged = !onlyChanged;
      build();
    },
    copy: () => {
      if (labCount() === 0) return say(t('lab.copy.empty'), true);
      const text = exportRecipe();
      const done = (): void => say(t('lab.copy.done', { changes: changesText(labCount()) }));
      const manual = (): void => {
        showPaste(text);
        say(t('lab.copy.manual'));
      };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, manual);
      else manual();
    },
    link: () => {
      if (labCount() === 0) return say(t('lab.copy.empty'), true);
      const text = recipeLink();
      const manual = (): void => {
        showPaste(text);
        say(t('lab.copy.manual'));
      };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => say(t('lab.link.done')), manual);
      else manual();
    },
    paste: () => showPaste(''),
    cancel: () => {
      pasteBox.hidden = true;
      q<HTMLButtonElement>('[data-a="paste"]').focus();
    },
    apply: () => {
      const parsed = parseRecipe(area.value);
      const r = importRecipe(area.value);
      if (!parsed) return say(t('lab.paste.bad'), true);
      if (r.applied === 0) return say(t('lab.paste.none'), true);
      pasteBox.hidden = true;
      playSound('dealAccept');
      say(t('lab.paste.done', { changes: changesText(r.applied) }) + (r.skipped ? ` · ${t('lab.paste.skipped', { n: r.skipped })}` : ''));
    },
    reset: () => {
      if (labCount() > 0) {
        resetAllLab();
        say(t('lab.reset.done'));
      } else restoreLastLab();
      playSound('uiClick');
    },
  };
  for (const b of el.querySelectorAll<HTMLButtonElement>('.lab-tools button, .lab-paste button'))
    b.addEventListener('click', () => tools[b.dataset.a!]());

  // чужая правка (пресет, другая панель, «Выключить» на плашке): «только изменённые» пересобирают список
  const off = onLab(() => (onlyChanged ? build() : sync()));
  build();
  return {
    render: build,
    destroy() {
      off();
      window.clearTimeout(msgTimer);
      el.remove();
    },
  };
}

/** F2: та же лаборатория справа поверх идущей игры — подкрутить на ходу, без паузы */
export function createLabFloat(): { destroy(): void } {
  const box = document.createElement('div');
  box.className = 'plate lab-float';
  box.hidden = true;
  box.innerHTML = `<div class="lab-float-head">${t('lab.float')}</div>`;
  document.getElementById('ui')!.append(box);
  const panel = mountLabPanel(box, { float: true });
  const onKey = (e: KeyboardEvent): void => {
    if (e.code !== 'F2' || e.repeat) return;
    e.preventDefault();
    box.hidden = !box.hidden;
    if (!box.hidden) panel.render();
    else if (document.activeElement instanceof HTMLElement && box.contains(document.activeElement)) document.activeElement.blur();
  };
  window.addEventListener('keydown', onKey);
  return {
    destroy() {
      window.removeEventListener('keydown', onKey);
      panel.destroy();
      box.remove();
    },
  };
}

/**
 * Плашка «Лаборатория включена: N изменений · рекорды не пишутся» с кнопкой «Выключить».
 * hud — в углу экрана во время забега; выключили посреди забега — остаётся строка «этот забег всё равно вне рекордов».
 */
export function createLabBadge(where: 'hud' | 'menu'): { el: HTMLElement; destroy(): void } {
  const el = document.createElement('div');
  el.className = `lab-badge lab-badge-${where}${where === 'hud' ? ' plate' : ''}`;
  const render = (): void => {
    const n = labCount();
    const tainted = where === 'hud' && n === 0 && isLabRun();
    el.hidden = n === 0 && !tainted;
    el.classList.toggle('tainted', tainted);
    el.innerHTML =
      n > 0
        ? `<b>${t('lab.status.on', { changes: changesText(n) })}</b><span>${t('lab.noRecords')}</span><button>${t('lab.off')}</button>`
        : `<b>${t('lab.badge.off')}</b><span>${t('lab.badge.tainted')}</span>`;
    el.querySelector('button')?.addEventListener('click', (e) => {
      e.stopPropagation();
      resetAllLab();
      playSound('uiClick');
    });
  };
  const off = onLab(render);
  render();
  return {
    el,
    destroy() {
      off();
      el.remove();
    },
  };
}
