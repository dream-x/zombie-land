import type { CityScore } from '../core/cityScores';
import { collectStamp, finishCity, finishDaily, type DailyResult } from '../core/runResults';
import type { CityPlan } from '../systems/cityGen';
import { closeShift, startSearch, type CityEvent, type CityRun } from '../systems/cityRun';
import { contractOffer, contractOffers, type Offer } from '../systems/contracts';
import type { DailyRoute } from '../systems/daily';

type Delivery = Extract<CityEvent, { type: 'cityCleared' }>;

/** Один адрес. Разделяет правила обычной смены и рейса дня, не зависит от Phaser и таймеров плакатов. */
export class CityDispatch {
  readonly offers: Offer[];
  readonly daily: DailyRoute | null;
  private readonly run: CityRun;
  private readonly city: string;
  delivery?: Delivery;
  dailyResult?: DailyResult;
  newStamp = false;
  finalScores?: CityScore[];

  constructor(run: CityRun, plan: CityPlan, city: string, daily: DailyRoute | null) {
    this.run = run;
    this.city = city;
    this.daily = daily;
    this.offers = daily ? [contractOffer(daily.kind, plan)] : contractOffers(run.seed, plan, run.chain);
  }

  begin(index?: number): void {
    const offer = this.daily ? this.offers[0] : index === undefined ? undefined : this.offers[index];
    startSearch(this.run, offer);
  }

  /** Расчёт сразу после победы. Дневной рейс состоит из одного города. */
  delivered(event: Delivery): void {
    if (this.delivery) return;
    this.delivery = event;
    const c = this.run.contract;
    this.newStamp = c?.status === 'met' && collectStamp(c.kind);
    if (this.daily && closeShift(this.run)) {
      this.dailyResult = finishDaily(this.daily.date, this.run.time, c?.status === 'met');
    }
  }

  /** Обычную смену закрывает сам игрок, либо она заканчивается гибелью. */
  finish(): boolean {
    const run = this.run;
    if (this.daily || this.finalScores || (run.phase !== 'dead' && !closeShift(run))) return false;
    this.finalScores = finishCity({
      level: run.level,
      score: run.score,
      kills: run.kills,
      cities: run.cleared,
      city: this.city,
    });
    return true;
  }
}
