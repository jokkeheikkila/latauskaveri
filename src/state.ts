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

export function loadState(): AppState {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      return { ...DEFAULT_STATE, ...(JSON.parse(saved) as Partial<AppState>) };
    }
    // Migrate from v1 keys if present
    const legacyCar = readLegacy<{ batteryCapacityKwh?: number; consumptionRate?: number } | null>(
      'latauskaveri_custom_vehicle',
      null
    );
    const amps = readLegacy<number>('latauskaveri_ac_amps', DEFAULT_STATE.acAmps);
    return {
      ...DEFAULT_STATE,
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
    };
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
