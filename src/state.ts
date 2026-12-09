export type TabId = 'calc' | 'vehicle' | 'charger' | 'electricity';
export type LimitMode = 'soc' | 'time_range';
export type CarunaRegion = 'OY' | 'ESPOO';
export type TransferProduct = 'GENERAL' | 'NIGHT';
export type PriceResolution = 'hourly' | '15min';

export interface AppState {
  activeTab: TabId;
  startSoc: number;
  targetSoc: number;
  limitMode: LimitMode;
  startDayOffset: 0 | 1;
  startTime: string;
  endTime: string;
  acPhases: 1 | 3;
  acAmps: number;
  acLimitPct: number;
  batteryKwh: number;
  consumptionKwh100: number;
  efficiencyPct: number;
  overheadKw: number;
  useSpot: boolean;
  fixedPriceCents: number;
  marginCents: number;
  includeVat: boolean;
  carunaRegion: CarunaRegion;
  transferProduct: TransferProduct;
  priceResolution: PriceResolution;
  includeTransferInList: boolean;
}

export const DEFAULT_STATE: AppState = {
  activeTab: 'calc',
  startSoc: 10,
  targetSoc: 80,
  limitMode: 'soc',
  startDayOffset: 0,
  startTime: '18:00',
  endTime: '07:00',
  acPhases: 3,
  acAmps: 16,
  acLimitPct: 100,
  batteryKwh: 75,
  consumptionKwh100: 17,
  efficiencyPct: 90,
  overheadKw: 0.3,
  useSpot: true,
  fixedPriceCents: 8.5,
  marginCents: 0.5,
  includeVat: true,
  carunaRegion: 'OY',
  transferProduct: 'NIGHT',
  priceResolution: 'hourly',
  includeTransferInList: false,
};

const STORAGE_KEY = 'latauskaveri_v2_state';

function readLegacy<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const VALID_TABS: readonly TabId[] = ['calc', 'vehicle', 'charger', 'electricity'];
const VALID_AMPS = [8, 10, 13, 16] as const;

function sanitizeNum(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeTime(val: unknown, fallback: string): string {
  return typeof val === 'string' && TIME_RE.test(val) ? val : fallback;
}

function sanitizeState(raw: Partial<Record<keyof AppState, unknown>>): AppState {
  const startSoc = Math.round(sanitizeNum(raw.startSoc, DEFAULT_STATE.startSoc, 0, 99));
  let targetSoc = Math.round(sanitizeNum(raw.targetSoc, DEFAULT_STATE.targetSoc, 1, 100));
  if (targetSoc <= startSoc) targetSoc = Math.min(100, startSoc + 1);

  const ampsRaw = Number(raw.acAmps);
  const acAmps = (VALID_AMPS as readonly number[]).includes(ampsRaw)
    ? ampsRaw
    : DEFAULT_STATE.acAmps;

  return {
    activeTab: VALID_TABS.includes(raw.activeTab as TabId)
      ? (raw.activeTab as TabId)
      : DEFAULT_STATE.activeTab,
    startSoc,
    targetSoc,
    limitMode: raw.limitMode === 'time_range' ? 'time_range' : 'soc',
    startDayOffset: raw.startDayOffset === 1 ? 1 : 0,
    startTime: sanitizeTime(raw.startTime, DEFAULT_STATE.startTime),
    endTime: sanitizeTime(raw.endTime, DEFAULT_STATE.endTime),
    acPhases: raw.acPhases === 1 ? 1 : 3,
    acAmps,
    acLimitPct: Math.round(sanitizeNum(raw.acLimitPct, DEFAULT_STATE.acLimitPct, 50, 100)),
    batteryKwh: sanitizeNum(raw.batteryKwh, DEFAULT_STATE.batteryKwh, 1, 300),
    consumptionKwh100: sanitizeNum(raw.consumptionKwh100, DEFAULT_STATE.consumptionKwh100, 1, 100),
    efficiencyPct: Math.round(sanitizeNum(raw.efficiencyPct, DEFAULT_STATE.efficiencyPct, 70, 98)),
    overheadKw: sanitizeNum(raw.overheadKw, DEFAULT_STATE.overheadKw, 0, 1.5),
    useSpot: typeof raw.useSpot === 'boolean' ? raw.useSpot : DEFAULT_STATE.useSpot,
    fixedPriceCents: sanitizeNum(raw.fixedPriceCents, DEFAULT_STATE.fixedPriceCents, 0, 500),
    marginCents: sanitizeNum(raw.marginCents, DEFAULT_STATE.marginCents, 0, 100),
    includeVat: typeof raw.includeVat === 'boolean' ? raw.includeVat : DEFAULT_STATE.includeVat,
    carunaRegion: raw.carunaRegion === 'ESPOO' ? 'ESPOO' : 'OY',
    transferProduct: raw.transferProduct === 'GENERAL' ? 'GENERAL' : 'NIGHT',
    priceResolution: raw.priceResolution === '15min' ? '15min' : 'hourly',
    includeTransferInList:
      typeof raw.includeTransferInList === 'boolean'
        ? raw.includeTransferInList
        : DEFAULT_STATE.includeTransferInList,
  };
}

export function loadState(): AppState {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        return sanitizeState(parsed as Partial<Record<keyof AppState, unknown>>);
      }
    }
    // Migrate from v1 keys if present
    const legacyCar = readLegacy<{ batteryCapacityKwh?: number; consumptionRate?: number } | null>(
      'latauskaveri_custom_vehicle',
      null
    );
    const amps = readLegacy<number>('latauskaveri_ac_amps', DEFAULT_STATE.acAmps);
    return sanitizeState({
      startSoc: readLegacy('latauskaveri_start_soc', DEFAULT_STATE.startSoc),
      targetSoc: readLegacy('latauskaveri_target_soc', DEFAULT_STATE.targetSoc),
      limitMode: readLegacy('latauskaveri_limit_mode', DEFAULT_STATE.limitMode),
      startTime: readLegacy('latauskaveri_start_time', DEFAULT_STATE.startTime),
      endTime: readLegacy('latauskaveri_end_time', DEFAULT_STATE.endTime),
      acPhases: readLegacy('latauskaveri_ac_phases', DEFAULT_STATE.acPhases),
      acAmps: amps === 32 ? 16 : amps,
      acLimitPct: readLegacy('latauskaveri_ac_acceptance_rate', DEFAULT_STATE.acLimitPct),
      batteryKwh: legacyCar?.batteryCapacityKwh ?? DEFAULT_STATE.batteryKwh,
      consumptionKwh100: legacyCar?.consumptionRate
        ? legacyCar.consumptionRate / 10
        : DEFAULT_STATE.consumptionKwh100,
      efficiencyPct: readLegacy('latauskaveri_charging_efficiency', DEFAULT_STATE.efficiencyPct),
      overheadKw: readLegacy('latauskaveri_car_overhead_power', DEFAULT_STATE.overheadKw),
      useSpot: readLegacy('latauskaveri_use_live_spot_price', DEFAULT_STATE.useSpot),
      fixedPriceCents: readLegacy('latauskaveri_spot_price', DEFAULT_STATE.fixedPriceCents),
      marginCents: readLegacy('latauskaveri_retailer_margin', DEFAULT_STATE.marginCents),
      includeVat: readLegacy('latauskaveri_include_vat', DEFAULT_STATE.includeVat),
      carunaRegion: readLegacy('latauskaveri_caruna_region', DEFAULT_STATE.carunaRegion),
      transferProduct: readLegacy('latauskaveri_transfer_product', DEFAULT_STATE.transferProduct),
      priceResolution: readLegacy('latauskaveri_price_resolution', DEFAULT_STATE.priceResolution),
      includeTransferInList: readLegacy(
        'latauskaveri_include_transfer_in_list',
        DEFAULT_STATE.includeTransferInList
      ),
    });
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}
