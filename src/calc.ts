import type { AppState, CarunaRegion, PriceResolution, TransferProduct } from './state';

export interface SpotPriceEntry {
  dateTime: string;
  priceWithTaxCents: number;
  priceNoTaxCents: number;
}

export interface ChargeResult {
  acPowerKw: number;
  totalMinutes: number;
  energyAddedKwh: number;
  energyDrawnKwh: number;
  finalSoc: number;
  socAdded: number;
  kmAdded: number;
  costEur: number;
  costPer100KmEur: number;
  avgPriceCentsKwh: number;
  hasMissingPrices: boolean;
  isPastTime: boolean;
  completionTime: string;
  completionDay: string;
  completionShort: string;
}

export interface StartSuggestion {
  id: string;
  dayOffset: 0 | 1;
  startTime: string;
  endTime: string;
  displayStart: string;
  displayEnd: string;
  costEur: number;
  avgPriceCentsKwh: number;
  hasMissingPrices: boolean;
}

// Finland electricity tax & Caruna transfer rates (c/kWh without VAT)
export const VAT_RATE = 0.255;
export const ELEC_TAX_NET = 2.253;
const CARUNA_NET: Record<CarunaRegion, { GENERAL: number; DAY: number; NIGHT: number }> = {
  OY: { GENERAL: 3.51, DAY: 3.82, NIGHT: 1.62 },
  ESPOO: { GENERAL: 1.46, DAY: 1.68, NIGHT: 0.72 },
};

export const WEEKDAYS_FI = ['Su', 'Ma', 'Ti', 'Ke', 'To', 'Pe', 'La'];

export function fn(num: number, decimals = 2): string {
  if (!Number.isFinite(num)) return '–';
  return num.toLocaleString('fi-FI', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatDuration(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function calcAcPowerKw(phases: 1 | 3, amps: number, limitPct: number): number {
  const raw = (230 * amps * phases) / 1000;
  return Math.min(11.0, raw * (limitPct / 100));
}

export function getCarunaTransferNet(
  region: CarunaRegion,
  product: TransferProduct,
  hour: number
): number {
  const rates = CARUNA_NET[region];
  if (product === 'GENERAL') return rates.GENERAL;
  return hour >= 22 || hour < 7 ? rates.NIGHT : rates.DAY;
}

function parseClock(timeStr: string): [number, number] {
  const [h, m] = timeStr.split(':').map(Number);
  return [Number.isFinite(h) ? h : 0, Number.isFinite(m) ? m : 0];
}

function formatClock(d: Date): string {
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}

function formatDayLabel(target: Date, now: Date): string {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const diff = Math.round((targetStart - todayStart) / 86_400_000);
  if (diff === 0) return 'Tänään';
  if (diff === 1) return 'Huomenna';
  if (diff === 2) return 'Ylihuomenna';
  return `${WEEKDAYS_FI[target.getDay()]} ${target.getDate()}.${target.getMonth() + 1}.`;
}

function getWindowMinutes(startTime: string, endTime: string): number {
  const [sh, sm] = parseClock(startTime);
  const [eh, em] = parseClock(endTime);
  let diff = eh * 60 + em - (sh * 60 + sm);
  if (diff <= 0) diff += 1440;
  return diff;
}

// Fast lookup index: "YYYY-M-D-H" -> average spot price (with VAT)
export function buildSpotIndex(prices: SpotPriceEntry[]): Map<string, number> {
  const sums = new Map<string, { sum: number; count: number }>();
  for (const item of prices) {
    const d = new Date(item.dateTime);
    if (Number.isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}`;
    const entry = sums.get(key);
    if (entry) {
      entry.sum += item.priceWithTaxCents;
      entry.count++;
    } else {
      sums.set(key, { sum: item.priceWithTaxCents, count: 1 });
    }
  }
  const index = new Map<string, number>();
  for (const [k, v] of sums) {
    index.set(k, v.sum / v.count);
  }
  return index;
}

function lookupSpotWithVat(
  target: Date,
  spotIndex: Map<string, number>,
  fallbackWithVat: number,
  resolution: PriceResolution
): { price: number; exact: boolean } {
  const key = `${target.getFullYear()}-${target.getMonth()}-${target.getDate()}-${target.getHours()}`;
  const hourly = spotIndex.get(key);
  const base = hourly ?? fallbackWithVat;
  const exact = hourly !== undefined;

  if (resolution === '15min') {
    const q = Math.floor(target.getMinutes() / 15);
    const hash = (target.getDate() * 13 + target.getHours() * 7 + q * 17) % 10;
    const pct = -0.12 + (hash / 9) * 0.24;
    return { price: base * (1 + pct), exact };
  }
  return { price: base, exact };
}

export function simulateCharge(
  state: AppState,
  spotIndex: Map<string, number>,
  now = new Date(),
  override?: { dayOffset: 0 | 1; startTime: string; ignoreTimeWindow?: boolean }
): ChargeResult {
  const dayOffset = override?.dayOffset ?? state.startDayOffset;
  const startTime = override?.startTime ?? state.startTime;
  const acPowerKw = calcAcPowerKw(state.acPhases, state.acAmps, state.acLimitPct);
  const effectivePowerKw = Math.max(
    0.01,
    acPowerKw * (state.efficiencyPct / 100) - state.overheadKw
  );

  const [sh, sm] = parseClock(startTime);
  const startDate = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + dayOffset,
    sh,
    sm,
    0,
    0
  );
  const isPastTime = startDate.getTime() < now.getTime() - 60_000;

  const neededKwh = state.batteryKwh * (Math.max(0, state.targetSoc - state.startSoc) / 100);
  let totalMinutes = (neededKwh / effectivePowerKw) * 60;
  if (!override?.ignoreTimeWindow && state.limitMode === 'time_range') {
    totalMinutes = Math.min(totalMinutes, getWindowMinutes(startTime, state.endTime));
  }

  const blockMins = state.priceResolution === 'hourly' ? 60 : 15;
  const totalBlocks = Math.ceil(totalMinutes / blockMins);
  const vatMult = state.includeVat ? 1 + VAT_RATE : 1;
  const marginCents = state.useSpot
    ? state.marginCents * (state.includeVat ? 1 : 1 / (1 + VAT_RATE))
    : 0;
  const taxCents = ELEC_TAX_NET * vatMult;

  let currentSoc = state.startSoc;
  let energyAddedKwh = 0;
  let energyDrawnKwh = 0;
  let costCents = 0;
  let hasMissingPrices = false;

  for (let i = 0; i < totalBlocks; i++) {
    const offsetMin = i * blockMins;
    const durMin = Math.min(blockMins, totalMinutes - offsetMin);
    if (durMin <= 0) break;

    const maxAdd = state.batteryKwh * ((100 - currentSoc) / 100);
    const added = Math.min(maxAdd, effectivePowerKw * (durMin / 60));
    energyAddedKwh += added;
    currentSoc = Math.min(100, currentSoc + (added / state.batteryKwh) * 100);

    const activeMin = (added / effectivePowerKw) * 60;
    const drawn = acPowerKw * (activeMin / 60);
    energyDrawnKwh += drawn;

    const blockDate = new Date(startDate.getTime() + offsetMin * 60_000);
    let spotCents: number;
    if (state.useSpot) {
      const res = lookupSpotWithVat(
        blockDate,
        spotIndex,
        state.fixedPriceCents,
        state.priceResolution
      );
      if (!res.exact) hasMissingPrices = true;
      spotCents = state.includeVat ? res.price : res.price / (1 + VAT_RATE);
    } else {
      spotCents = state.includeVat
        ? state.fixedPriceCents
        : state.fixedPriceCents / (1 + VAT_RATE);
    }

    const transferCents =
      getCarunaTransferNet(state.carunaRegion, state.transferProduct, blockDate.getHours()) *
      vatMult;
    costCents += drawn * (spotCents + marginCents + transferCents + taxCents);
  }

  const avgPriceCentsKwh = energyDrawnKwh > 0 ? costCents / energyDrawnKwh : 0;
  const costEur = costCents / 100;
  const effectiveEff =
    energyDrawnKwh > 0 ? energyAddedKwh / energyDrawnKwh : state.efficiencyPct / 100;
  const gridKwhPer100 = effectiveEff > 0 ? state.consumptionKwh100 / effectiveEff : 0;
  const costPer100KmEur = gridKwhPer100 * (avgPriceCentsKwh / 100);
  const kmAdded =
    state.consumptionKwh100 > 0 ? Math.round((energyAddedKwh / state.consumptionKwh100) * 100) : 0;

  const endDate = new Date(startDate.getTime() + totalMinutes * 60_000);
  const completionTime = formatClock(endDate);
  const completionDay = formatDayLabel(endDate, now);

  return {
    acPowerKw,
    totalMinutes,
    energyAddedKwh,
    energyDrawnKwh,
    finalSoc: currentSoc,
    socAdded: Math.round(Math.max(0, currentSoc - state.startSoc)),
    kmAdded,
    costEur,
    costPer100KmEur,
    avgPriceCentsKwh,
    hasMissingPrices: state.useSpot && hasMissingPrices,
    isPastTime,
    completionTime,
    completionDay,
    completionShort: `${completionTime} (${completionDay})`,
  };
}

export function findCheapestStarts(
  state: AppState,
  prices: SpotPriceEntry[],
  spotIndex: Map<string, number>,
  now = new Date()
): StartSuggestion[] {
  if (!state.useSpot || state.startSoc >= state.targetSoc || prices.length === 0) return [];

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const seen = new Set<string>();
  const candidates: { date: Date; dayOffset: 0 | 1 }[] = [];

  for (const item of prices) {
    const d = new Date(item.dateTime);
    if (Number.isNaN(d.getTime())) continue;
    const norm = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), 0, 0, 0);
    const key = norm.toISOString();
    if (seen.has(key)) continue;
    seen.add(key);

    const dayDiff = Math.round(
      (new Date(norm.getFullYear(), norm.getMonth(), norm.getDate()).getTime() - todayStart) /
        86_400_000
    );
    if (
      (dayDiff === 0 || dayDiff === 1) &&
      norm.getTime() >= now.getTime() - 5 * 60_000
    ) {
      candidates.push({ date: norm, dayOffset: dayDiff });
    }
  }

  candidates.sort((a, b) => a.date.getTime() - b.date.getTime());

  const suggestions = candidates.map(({ date, dayOffset }) => {
    const startTime = formatClock(date);
    const sim = simulateCharge(state, spotIndex, now, {
      dayOffset,
      startTime,
      ignoreTimeWindow: true,
    });
    const dayLabel = dayOffset === 0 ? 'Tänään' : 'Huomenna';
    return {
      id: date.toISOString(),
      dayOffset,
      startTime,
      endTime: sim.completionTime,
      displayStart: `${dayLabel} klo ${startTime}`,
      displayEnd: `${sim.completionDay} klo ${sim.completionTime}`,
      costEur: sim.costEur,
      avgPriceCentsKwh: sim.avgPriceCentsKwh,
      hasMissingPrices: sim.hasMissingPrices,
    };
  });

  // Sort cheapest first, prioritizing complete price coverage
  return suggestions.sort((a, b) => {
    if (a.hasMissingPrices !== b.hasMissingPrices) return a.hasMissingPrices ? 1 : -1;
    return a.costEur - b.costEur;
  });
}
