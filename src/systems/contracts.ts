import { createRng } from '../core/rng';
import T from '../data/tuning/contracts.json';
import { mixSeed } from './arenaGen/grid';
import type { CityPlan } from './cityGen';
import type { SimEvent } from './types';

export type ContractKind = keyof typeof T.percent;
export const CONTRACT_KINDS: readonly ContractKind[] = Object.keys(T.percent) as ContractKind[];

export interface Offer {
  kind: ContractKind;
  target: number;
  percent: number;
}

export interface Contract extends Offer {
  status: 'active' | 'met' | 'failed';
  progress: number;
  bonus: number;
}

/** Пара поручений не зависит от того, сколько случайных чисел потратил бой или генератор. */
export function contractOffers(seed: number, plan: CityPlan, chain: number): Offer[] {
  const rng = createRng(mixSeed(seed, plan.level, 0x504f5354));
  const first = rng.pick(CONTRACT_KINDS);
  const second = rng.pick(CONTRACT_KINDS.filter((k) => k !== first));
  return [first, second].map((kind) => contractOffer(kind, plan, chain));
}

export function contractOffer(kind: ContractKind, plan: CityPlan, chain = 0): Offer {
  const E = T.express;
  // Путь до первой цели и от неё к двери, плюс время на остальные части задания.
  const cells = plan.kindCounts.pathStartKey + plan.kindCounts.pathKeyDoor;
  const seconds =
    E.base +
    cells * E.secondsPerCell +
    (plan.parts.length - 1) * E.extraPart +
    (plan.goal === 'carrier' ? E.carrier : 0);
  const targets = {
    express: Math.ceil(seconds / 5) * 5,
    silent: 0,
    glass: T.glass,
    sweep: T.sweep,
    salvage: T.salvage,
  };
  const extra = Math.min(chain * T.chainStep, T.chainCap);
  return { kind, target: targets[kind], percent: T.percent[kind] + extra };
}

export function acceptContract(offer: Offer): Contract {
  const progress = offer.kind === 'glass' ? 100 : offer.kind === 'express' ? offer.target : 0;
  return { ...offer, status: 'active', progress, bonus: 0 };
}

/** Проверяем после обработки урона. Вход в зал закрывает все условия, кроме сохранности груза. */
export function trackContract(
  c: Contract,
  events: readonly SimEvent[],
  seconds: number,
  cargo: number,
  entered: boolean,
): void {
  if (c.status !== 'active') return;
  switch (c.kind) {
    case 'glass':
      c.progress = cargo;
      if (cargo < c.target) c.status = 'failed';
      return;
    case 'silent':
      if (events.some((e) => e.type === 'shot')) c.status = 'failed';
      else if (entered) c.status = 'met';
      return;
    case 'express':
      c.progress = Math.max(0, Math.ceil(c.target - seconds - 1e-6));
      if (seconds > c.target + 1e-6) c.status = 'failed';
      else if (entered) c.status = 'met';
      return;
    case 'salvage':
    case 'sweep': {
      const type = c.kind === 'salvage' ? 'crateOpened' : 'zombieDied';
      for (const e of events) if (e.type === type && c.progress < c.target) c.progress++;
      if (c.progress >= c.target) c.status = 'met';
      else if (entered) c.status = 'failed';
    }
  }
}

/** Условия закрепляются в зале, деньги выплачиваются только при вручении. */
export function settleContract(c: Contract, cargo: number, basePay: number, room: number): number {
  if (c.status === 'active') c.status = c.kind === 'glass' && cargo >= c.target ? 'met' : 'failed';
  c.bonus = c.status === 'met' ? Math.min(room, Math.round((basePay * c.percent) / 100)) : 0;
  return c.bonus;
}
