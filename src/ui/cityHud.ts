import { t } from '../core/i18n';
import cityJson from '../data/tuning/city.json';
import { cargoIntact, cargoPct } from '../systems/cargo';
import { rouletteCost, rouletteInRange } from '../systems/cityPois';
import { goalProgress, type CityRun, type CityStage } from '../systems/cityRun';
import type { DifficultyId } from '../systems/difficulty';
import { PROGRESS_GOALS, type CityStory } from '../systems/storyGen';
import { STREAK } from '../systems/streak';
import type { CityPlates } from './cityPlates';
import { formatRaceTime } from './daily';
import type { Hud } from './hud';
import type { PauseInfo } from './pause';
import { roman } from './upgradePlate';

/** Сводка для паузы: город, к оплате за груз, сохранность, выплачено за маршрут, время, прокачка и сделки */
export function cityPauseInfo(run: CityRun, story: CityStory, difficulty: DifficultyId, daily: boolean): PauseInfo {
  const weather = run.weather === 'clear' ? '' : ` · ${t(`city.weather.tag.${run.weather}`)}`;
  return {
    where: `${t(daily ? 'daily.title' : 'menu.mode.city')} · ${t('city.hud.small', { level: run.level, name: story.cityName })}${weather}`,
    stats: [
      { label: t('hud.atStake'), value: run.stake },
      { label: t('pause.stat.cargo'), value: cargoPct(run.cargo) },
      { label: t('city.score'), value: run.score },
      { label: t('pause.stat.time'), value: run.totalTime, kind: 'time' },
    ],
    chips: [
      {
        label: t('dispatch.title'),
        items: run.contract ? [{ name: t(`dispatch.${run.contract.kind}.task`, { n: run.contract.target }) }] : [],
      },
      {
        label: t('hud.upgrades'),
        items: Object.entries(run.upgrades).map(([id, n]) => ({ name: t(`up.${id}.short`), rank: roman(n) })),
      },
      { label: t('hud.deals'), items: run.deals.map((id) => ({ name: t(`deal.${id}.name`) })) },
    ],
    difficulty,
    next: 'city',
  };
}

export function renderCityHud(
  hud: Hud,
  plates: CityPlates,
  run: CityRun,
  stage: CityStage,
  story: CityStory,
  daily: boolean,
): void {
  const w = stage.world;
  const p = w.player;
  hud.update({
    contract: run.contract,
    hp: p.hp,
    maxHp: p.maxHp,
    weapon: p.weapon,
    shells: p.ammo.shells,
    uzi: p.ammo.uzi,
    stamina: p.stamina / w.tuning.weapons.crowbar.stamina,
    score: run.stake,
    mult: run.level,
    level: run.level,
    wave: 1,
    waves: 1,
    exitSeconds: null,
    cargo: { pct: cargoPct(run.cargo), intact: cargoIntact(run.cargo), name: story.waybill.cargo },
    delivered: run.score,
    deals: run.deals,
    streak: { mult: run.streak.mult, left: run.streak.timer / STREAK.window },
    upgrades: Object.entries(run.upgrades).map(([id, n]) => `${t(`up.${id}.short`)} ${roman(n)}`),
    small: daily
      ? t('daily.clock', { time: formatRaceTime(Math.round(run.time * 1000)) })
      : t('city.hud.small', { level: run.level, name: story.cityName }) +
        (run.weather === 'clear' ? '' : ` · ${t(`city.weather.tag.${run.weather}`)}`),
  });
  const { done, total } = goalProgress(run);
  const goalLine = PROGRESS_GOALS.includes(run.goal.kind)
    ? `${story.objectiveKey} ${done}/${total}`
    : story.objectiveKey;
  const steps = [t('goal.step.key'), t('goal.step.door'), t('goal.step.boss'), t('goal.step.hand')];
  if (!p.alive) plates.objective(null);
  else if (run.phase === 'search')
    plates.objective(run.hasKey ? story.objectiveBoss : goalLine, steps, run.hasKey ? 1 : 0);
  // в бою с боссом верх экрана занят его полосой
  else plates.objective(null);
  // подсказка мест: цена прокрута, таймер засады, сирены, фонаря
  const pois = stage.pois;
  let hint: string | null = null;
  if (run.phase === 'search' && p.alive) {
    const slot = rouletteInRange(pois, p);
    const timed = (kind: string): number =>
      Math.ceil(pois.list.find((s) => s.poi.kind === kind && s.state === 'active')?.timer ?? 0);
    if (slot)
      hint =
        slot.state === 'active'
          ? t('poi.hint.spinning')
          : t('poi.hint.roulette', { cost: rouletteCost(run), left: cityJson.pois.roulette.spins - slot.count });
    else if (pois.lockdown) hint = t('poi.hint.ambush', { s: timed('ambush') });
    else if (pois.siren) hint = t('poi.hint.siren', { s: timed('siren') });
    else if (pois.lantern > 0) hint = t('poi.hint.lantern', { s: Math.ceil(pois.lantern) });
  }
  plates.hint(hint);
}
