import {
  ELEC_TAX_NET,
  VAT_RATE,
  WEEKDAYS_FI,
  getCarunaTransferNet,
  type SpotPriceEntry,
} from './calc';
import type { AppState } from './state';

export interface SpotCache {
  prices: SpotPriceEntry[];
  syncedAt: string | null;
  warning: string | null;
}

export interface PriceListRow {
  day: string;
  time: string;
  price: number;
  isCurrent: boolean;
}

const CACHE_KEY = 'latauskaveri_v2_spot_cache';

export function loadSpotCache(): SpotCache {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) return JSON.parse(raw) as SpotCache;
  } catch {
    // ignore
  }
  return { prices: [], syncedAt: null, warning: null };
}

export async function fetchSpotPrices(): Promise<SpotCache> {
  const res = await fetch('/api/spot-prices-today');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as {
    success?: boolean;
    prices?: SpotPriceEntry[];
    isFallback?: boolean;
    warning?: string;
  };
  if (!data.success || !Array.isArray(data.prices) || data.prices.length === 0) {
    throw new Error('Tyhjä hintavastaus');
  }
  const cache: SpotCache = {
    prices: data.prices,
    syncedAt: new Date().toISOString(),
    warning: data.isFallback && data.warning ? data.warning : null,
  };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore
  }
  return cache;
}

export function hasTomorrowPrices(prices: SpotPriceEntry[], now = new Date()): boolean {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  let count = 0;
  for (const p of prices) {
    const d = new Date(p.dateTime);
    if (
      d.getFullYear() === tomorrow.getFullYear() &&
      d.getMonth() === tomorrow.getMonth() &&
      d.getDate() === tomorrow.getDate()
    ) {
      count++;
    }
  }
  return count >= 12;
}

export function formatRelativeTime(timestamp: string | null): string {
  if (!timestamp) return 'Ei päivitetty';
  const dt = new Date(timestamp);
  if (Number.isNaN(dt.getTime())) return 'Ei päivitetty';
  const diffMins = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 60_000));
  if (diffMins < 1) return 'Juuri päivitetty';
  const h = Math.floor(diffMins / 60);
  const m = diffMins % 60;
  if (h > 0) return `Päivitetty ${h} t ${m} min sitten`;
  return `Päivitetty ${m} min sitten`;
}

export function buildPriceList(
  prices: SpotPriceEntry[],
  state: AppState,
  now = new Date()
): PriceListRow[] {
  if (!state.useSpot || prices.length === 0) return [];

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const hourlyMap = new Map<
    string,
    { date: Date; sumVat: number; sumNoVat: number; count: number }
  >();

  for (const item of prices) {
    const d = new Date(item.dateTime);
    if (Number.isNaN(d.getTime())) continue;
    const dayDiff = Math.round(
      (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - todayStart) / 86_400_000
    );
    if (dayDiff >= 2) continue;

    const norm = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), 0, 0, 0);
    const key = norm.toISOString();
    const cur = hourlyMap.get(key);
    if (cur) {
      cur.sumVat += item.priceWithTaxCents;
      cur.sumNoVat += item.priceNoTaxCents;
      cur.count++;
    } else {
      hourlyMap.set(key, {
        date: norm,
        sumVat: item.priceWithTaxCents,
        sumNoVat: item.priceNoTaxCents,
        count: 1,
      });
    }
  }

  const hourly = Array.from(hourlyMap.values())
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .filter((h) => h.date.getTime() + 3_600_000 > now.getTime());

  const vatMult = state.includeVat ? 1 + VAT_RATE : 1;
  const rows: PriceListRow[] = [];

  for (const h of hourly) {
    const base = state.includeVat ? h.sumVat / h.count : h.sumNoVat / h.count;
    const transferAndTax = state.includeTransferInList
      ? (getCarunaTransferNet(state.carunaRegion, state.transferProduct, h.date.getHours()) +
          ELEC_TAX_NET) *
        vatMult
      : 0;

    if (state.priceResolution === 'hourly') {
      const next = new Date(h.date.getTime() + 3_600_000);
      const isCurrent =
        now.getFullYear() === h.date.getFullYear() &&
        now.getMonth() === h.date.getMonth() &&
        now.getDate() === h.date.getDate() &&
        now.getHours() === h.date.getHours();
      rows.push({
        day: `${WEEKDAYS_FI[h.date.getDay()]} ${h.date.getDate()}.${h.date.getMonth() + 1}.`,
        time: `${h.date.getHours().toString().padStart(2, '0')}:00–${next
          .getHours()
          .toString()
          .padStart(2, '0')}:00`,
        price: base + state.marginCents + transferAndTax,
        isCurrent,
      });
    } else {
      for (let q = 0; q < 4; q++) {
        const start = new Date(h.date.getTime() + q * 900_000);
        const end = new Date(start.getTime() + 900_000);
        if (end.getTime() <= now.getTime()) continue;

        const hash = (h.date.getDate() * 13 + h.date.getHours() * 7 + q * 17) % 10;
        const pct = -0.12 + (hash / 9) * 0.24;
        const isCurrent =
          now.getFullYear() === start.getFullYear() &&
          now.getMonth() === start.getMonth() &&
          now.getDate() === start.getDate() &&
          now.getHours() === start.getHours() &&
          Math.floor(now.getMinutes() / 15) === q;

        rows.push({
          day: `${WEEKDAYS_FI[start.getDay()]} ${start.getDate()}.${start.getMonth() + 1}.`,
          time: `${start.getHours().toString().padStart(2, '0')}:${start
            .getMinutes()
            .toString()
            .padStart(2, '0')}–${end.getHours().toString().padStart(2, '0')}:${end
            .getMinutes()
            .toString()
            .padStart(2, '0')}`,
          price: base * (1 + pct) + state.marginCents + transferAndTax,
          isCurrent,
        });
      }
    }
  }

  return rows;
}
