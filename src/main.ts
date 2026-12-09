import './styles.css';
import {
  buildSpotIndex,
  calcAcPowerKw,
  findCheapestStarts,
  fn,
  formatDuration,
  simulateCharge,
  type SpotPriceEntry,
} from './calc';
import {
  buildPriceList,
  fetchSpotPrices,
  formatRelativeTime,
  hasTomorrowPrices,
  loadSpotCache,
} from './prices';
import { DEFAULT_STATE, loadState, saveState, type AppState, type TabId } from './state';

// Minimal inline SVG icons (~1 kB total)
const ICONS = {
  bolt: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
  info: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  minus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M5 12h14"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  sparkle: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>',
  sliders: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/></svg>',
  coins: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/></svg>',
  pin: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>',
  close: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};

let state: AppState = loadState();
let spotCache = loadSpotCache();
let spotIndex = buildSpotIndex(spotCache.prices);
let spotLoading = false;
let spotError: string | null = spotCache.warning;
let showAbout = false;
let deferredInstallPrompt: { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> } | null = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e as unknown as typeof deferredInstallPrompt;
});

function setState(patch: Partial<AppState>, fullRender = true): void {
  state = { ...state, ...patch };
  // Enforce valid SoC ordering
  state.startSoc = Math.max(0, Math.min(99, Math.round(state.startSoc)));
  state.targetSoc = Math.max(1, Math.min(100, Math.round(state.targetSoc)));
  if (state.startSoc >= state.targetSoc) {
    if ('startSoc' in patch) state.targetSoc = Math.min(100, state.startSoc + 1);
    else state.startSoc = Math.max(0, state.targetSoc - 1);
  }
  if (state.useSpot && !hasTomorrowPrices(spotCache.prices) && state.startDayOffset === 1) {
    state.startDayOffset = 0;
  }
  saveState(state);
  if (fullRender) render();
  else updateLiveMetrics();
}

async function syncSpotPrices(): Promise<void> {
  if (spotLoading) return;
  spotLoading = true;
  spotError = null;
  render();
  try {
    spotCache = await fetchSpotPrices();
    spotIndex = buildSpotIndex(spotCache.prices);
    spotError = spotCache.warning;
    if (state.useSpot && !hasTomorrowPrices(spotCache.prices) && state.startDayOffset === 1) {
      state.startDayOffset = 0;
      saveState(state);
    }
  } catch {
    spotError = 'Spot-hintojen haku epäonnistui. Käytetään aiempia hintoja.';
  } finally {
    spotLoading = false;
    render();
  }
}

// Hold-to-repeat helper for +/- stepper buttons
function bindRepeat(btn: HTMLElement | null, action: () => void): void {
  if (!btn) return;
  let timer: number | undefined;
  let interval: number | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    if (interval !== undefined) clearInterval(interval);
    timer = undefined;
    interval = undefined;
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
  };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    stop();
    action();
    if (!btn.isConnected) return;
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    timer = window.setTimeout(() => {
      if (!btn.isConnected) {
        stop();
        return;
      }
      interval = window.setInterval(() => {
        if (!btn.isConnected) {
          stop();
          return;
        }
        action();
      }, 55);
    }, 300);
  });
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

function getComputed() {
  const now = new Date();
  const sim = simulateCharge(state, spotIndex, now);
  const suggestions = findCheapestStarts(state, spotCache.prices, spotIndex, now);
  const cheapest = suggestions[0] ?? null;
  const tomorrowReady = hasTomorrowPrices(spotCache.prices, now);
  return { sim, cheapest, tomorrowReady, now };
}

function updateLiveMetrics(): void {
  const { sim, cheapest } = getComputed();

  const set = (id: string, text: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };

  set('hud-time', formatDuration(sim.totalMinutes));
  set('hud-ready', sim.completionShort);
  set('hud-km', `+${fn(sim.kmAdded, 0)} km`);
  set('hud-soc', `+${sim.socAdded} %`);
  set('chip-status', `${fn(sim.acPowerKw, 1)} kW · ${state.useSpot ? 'Pörssi' : 'Kiinteä'}`);

  const costEl = document.getElementById('hud-cost');
  if (costEl) {
    costEl.className = 'hud-value';
    if (sim.isPastTime) {
      costEl.textContent = 'Aika mennyt';
      costEl.classList.add('rose');
    } else if (sim.hasMissingPrices) {
      costEl.textContent = 'Ei tiedossa';
      costEl.classList.add('amber');
    } else {
      costEl.textContent = `${fn(sim.costEur, 2)} €`;
      costEl.classList.add('emerald');
    }
  }

  set(
    'hud-100km',
    sim.isPastTime || sim.hasMissingPrices ? 'Ei tiedossa' : `~${fn(sim.costPer100KmEur, 2)} €`
  );

  // SoC bar + inputs
  const startIn = document.getElementById('in-start-soc') as HTMLInputElement | null;
  if (startIn && document.activeElement !== startIn) startIn.value = String(state.startSoc);
  const targetIn = document.getElementById('in-target-soc') as HTMLInputElement | null;
  if (targetIn && document.activeElement !== targetIn) targetIn.value = String(state.targetSoc);

  const socBase = document.getElementById('soc-base');
  const socFill = document.getElementById('soc-fill');
  if (socBase) socBase.style.width = `${state.startSoc}%`;
  if (socFill) {
    socFill.style.left = `${state.startSoc}%`;
    socFill.style.width = `${Math.max(0, sim.finalSoc - state.startSoc)}%`;
  }

  // Live range labels
  set('val-eff', `${state.efficiencyPct} %`);
  set('val-overhead', `${fn(state.overheadKw * 1000, 0)} W`);
  set('val-ac-limit', `${state.acLimitPct} %`);
  set('val-ac-power', `${fn(calcAcPowerKw(state.acPhases, state.acAmps, state.acLimitPct), 2)} kW`);

  // Electricity tab steppers & live price list
  const marginIn = document.getElementById('in-margin') as HTMLInputElement | null;
  if (marginIn && document.activeElement !== marginIn) marginIn.value = String(state.marginCents);
  const fixedIn = document.getElementById('in-fixed') as HTMLInputElement | null;
  if (fixedIn && document.activeElement !== fixedIn) fixedIn.value = String(state.fixedPriceCents);

  const priceListEl = document.getElementById('price-list');
  if (priceListEl) {
    const rows = buildPriceList(spotCache.prices, state);
    priceListEl.innerHTML = rows
      .map(
        (r) => `
      <div class="price-row ${r.isCurrent ? 'current' : ''}">
        <div>
          <span class="price-day">${r.day}</span>
          <span>${r.time}</span>
          ${r.isCurrent ? '<span class="badge-now">NYT</span>' : ''}
        </div>
        <div>${fn(r.price, 2)} <span style="font-size:10px;color:var(--text-muted)">snt</span></div>
      </div>`
      )
      .join('');
  }

  // Optimizer block in calc tab
  const optEl = document.getElementById('optimizer-slot');
  if (optEl) optEl.innerHTML = renderOptimizerHTML(sim, cheapest);
  bindOptimizerButton(cheapest);
}

function renderOptimizerHTML(
  sim: ReturnType<typeof simulateCharge>,
  cheapest: ReturnType<typeof findCheapestStarts>[0] | null
): string {
  if (!state.useSpot || !cheapest) return '';
  const savings = Math.max(0, sim.costEur - cheapest.costEur);
  const isCheapest =
    state.startTime === cheapest.startTime && state.startDayOffset === cheapest.dayOffset;
  const isNear =
    !isCheapest && savings < 0.1 && !sim.hasMissingPrices && !sim.isPastTime && !cheapest.hasMissingPrices;

  let statusHtml = '';
  if (isCheapest) {
    statusHtml = `<div class="opt-tag good">Edullisin aika</div>`;
  } else if (isNear) {
    statusHtml = `<div class="opt-tag good">Lähes yhtä edullinen</div>`;
  } else if (!sim.hasMissingPrices && !sim.isPastTime && !cheapest.hasMissingPrices && savings >= 0.1) {
    statusHtml = `<div class="opt-tag">Säästä ${fn(savings, 2)} €</div>`;
  } else {
    statusHtml = `<div class="opt-tag">Edullisin vaihtoehto</div>`;
  }

  return `
    <div class="optimizer">
      <div class="card-head">
        <span class="card-title" style="color:var(--amber)">
          ${ICONS.sparkle}
          <span>Optimoitu aikaehdotus</span>
        </span>
        ${!isCheapest ? `<button type="button" id="btn-apply-opt" class="btn-amber">Käytä ehdotusta</button>` : ''}
      </div>
      <div class="opt-box">
        <div>
          <div class="opt-time">${cheapest.displayStart}</div>
          <div class="opt-sub">Valmis ${cheapest.displayEnd} · ${fn(cheapest.avgPriceCentsKwh, 1)} snt/kWh</div>
        </div>
        <div class="opt-right">
          <div class="opt-price">${cheapest.hasMissingPrices ? '–' : `${fn(cheapest.costEur, 2)} €`}</div>
          ${statusHtml}
        </div>
      </div>
    </div>
  `;
}

function bindOptimizerButton(cheapest: ReturnType<typeof findCheapestStarts>[0] | null): void {
  const btn = document.getElementById('btn-apply-opt');
  if (btn && cheapest) {
    btn.addEventListener('click', () => {
      setState({
        startTime: cheapest.startTime,
        startDayOffset: cheapest.dayOffset,
        ...(state.limitMode === 'time_range' ? { endTime: cheapest.endTime } : {}),
      });
    });
  }
}

function renderTabHTML(
  sim: ReturnType<typeof simulateCharge>,
  cheapest: ReturnType<typeof findCheapestStarts>[0] | null,
  tomorrowReady: boolean
): string {
  if (state.activeTab === 'calc') {
    return `
      <section class="card">
        <div class="grid-2">
          <div class="field">
            <span class="label">Nykyinen varaus</span>
            <div class="stepper">
              <button type="button" id="btn-start-dec" class="step-btn" aria-label="Vähennä">${ICONS.minus}</button>
              <div class="stepper-val">
                <input id="in-start-soc" type="number" min="0" max="99" value="${state.startSoc}" />
                <span class="stepper-unit">%</span>
              </div>
              <button type="button" id="btn-start-inc" class="step-btn" aria-label="Lisää">${ICONS.plus}</button>
            </div>
          </div>

          <div class="field">
            <span class="label">Tavoitevaraus</span>
            <div class="stepper">
              <button type="button" id="btn-target-dec" class="step-btn" aria-label="Vähennä">${ICONS.minus}</button>
              <div class="stepper-val">
                <input id="in-target-soc" type="number" min="1" max="100" value="${state.targetSoc}" />
                <span class="stepper-unit">%</span>
              </div>
              <button type="button" id="btn-target-inc" class="step-btn" aria-label="Lisää">${ICONS.plus}</button>
            </div>
          </div>
        </div>

        <div class="soc-bar">
          <div id="soc-base" class="soc-base" style="width:${state.startSoc}%"></div>
          <div id="soc-fill" class="soc-fill" style="left:${state.startSoc}%;width:${Math.max(0, sim.finalSoc - state.startSoc)}%"></div>
        </div>

        <div class="row-control">
          <span class="label">Latauksen rajoitus</span>
          <div class="seg">
            <button type="button" data-limit="soc" class="seg-btn ${state.limitMode === 'soc' ? 'active' : ''}">Tavoitevaraus</button>
            <button type="button" data-limit="time_range" class="seg-btn ${state.limitMode === 'time_range' ? 'active' : ''}">Aikaikkuna</button>
          </div>
        </div>

        <div class="row-control">
          <span class="label">Aloituspäivä</span>
          <div class="seg">
            <button type="button" data-day="0" class="seg-btn ${state.startDayOffset === 0 ? 'active' : ''}">Tänään</button>
            <button type="button" data-day="1" class="seg-btn ${state.startDayOffset === 1 ? 'active' : ''}" ${state.useSpot && !tomorrowReady ? 'disabled title="Huomisen hinnat julkaistaan klo 13.45 jälkeen"' : ''}>Huomenna</button>
          </div>
        </div>

        <div class="${state.limitMode === 'time_range' ? 'grid-2' : ''}" style="display:grid;gap:12px">
          <div class="field">
            <label class="label" for="in-start-time">Aloitusaika</label>
            <input id="in-start-time" type="time" value="${state.startTime}" class="input-box ${sim.isPastTime ? 'past' : ''}" />
          </div>

          ${
            state.limitMode === 'time_range'
              ? `
            <div class="field">
              <label class="label" for="in-end-time">Lopetusaika</label>
              <input id="in-end-time" type="time" value="${state.endTime}" class="input-box" />
            </div>`
              : ''
          }
        </div>
        ${sim.isPastTime ? `<p class="warn-text">Aloitusaika on jo mennyt tänään</p>` : ''}

        <div id="optimizer-slot">${renderOptimizerHTML(sim, cheapest)}</div>
      </section>
    `;
  }

  if (state.activeTab === 'vehicle') {
    return `
      <section class="card">
        <div class="card-title">${ICONS.sliders}<span>Ajoneuvon asetukset</span></div>
        <div class="grid-2">
          <div class="field">
            <label class="label" for="in-battery">Akkukapasiteetti (kWh)</label>
            <input id="in-battery" type="number" step="0.1" value="${state.batteryKwh}" class="input-box" />
          </div>
          <div class="field">
            <label class="label" for="in-cons">Kulutus (kWh/100 km)</label>
            <input id="in-cons" type="number" step="0.1" value="${state.consumptionKwh100}" class="input-box" />
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-title">${ICONS.info}<span>Häviöt & lepokulutus</span></div>
        <div class="field">
          <div class="field-head">
            <span class="label">Lataushyötysuhde (AC/DC)</span>
            <strong id="val-eff" class="mono" style="font-size:13px">${state.efficiencyPct} %</strong>
          </div>
          <input id="in-eff" type="range" min="70" max="98" step="1" value="${state.efficiencyPct}" />
        </div>

        <div class="field">
          <div class="field-head">
            <span class="label">Auton lepokulutus (BMS)</span>
            <strong id="val-overhead" class="mono" style="font-size:13px">${fn(state.overheadKw * 1000, 0)} W</strong>
          </div>
          <input id="in-overhead" type="range" min="0" max="1.5" step="0.05" value="${state.overheadKw}" />
        </div>
      </section>
    `;
  }

  if (state.activeTab === 'charger') {
    const powerKw = calcAcPowerKw(state.acPhases, state.acAmps, state.acLimitPct);
    return `
      <section class="card">
        <div class="card-head">
          <span class="card-title">${ICONS.bolt}<span>Kotilaturi (AC)</span></span>
        </div>

        <div class="field">
          <span class="label">Vaiheet</span>
          <div class="grid-2">
            <button type="button" data-phase="3" class="opt-btn ${state.acPhases === 3 ? 'active' : ''}">3-vaihe (maks. 11 kW)</button>
            <button type="button" data-phase="1" class="opt-btn ${state.acPhases === 1 ? 'active' : ''}">1-vaihe (maks. 3,7 kW)</button>
          </div>
        </div>

        <div class="field">
          <div class="field-head">
            <span class="label">Latausvirta</span>
            <strong class="mono" style="font-size:13px">${state.acAmps} A</strong>
          </div>
          <div class="grid-4">
            ${[8, 10, 13, 16]
              .map(
                (a) =>
                  `<button type="button" data-amp="${a}" class="opt-btn solid mono ${state.acAmps === a ? 'active' : ''}">${a} A</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="divider"></div>

        <div class="field">
          <div class="field-head">
            <span class="label">Auton AC-virran rajoitus</span>
            <strong id="val-ac-limit" class="mono" style="font-size:13px">${state.acLimitPct} %</strong>
          </div>
          <input id="in-ac-limit" type="range" min="50" max="100" step="10" value="${state.acLimitPct}" />
        </div>

        <div class="power-banner">
          <span class="label">Latausteho (AC)</span>
          <strong id="val-ac-power">${fn(powerKw, 2)} kW</strong>
        </div>
      </section>
    `;
  }

  // Electricity tab
  const priceRows = buildPriceList(spotCache.prices, state);
  return `
    <section class="card">
      <div class="card-head">
        <span class="card-title">${ICONS.coins}<span>Sähkösopimus</span></span>
      </div>

      <div class="row-control">
        <span class="label">Sopimustyyppi</span>
        <div class="seg">
          <button type="button" data-spot="1" class="seg-btn ${state.useSpot ? 'active' : ''}">Pörssisähkö</button>
          <button type="button" data-spot="0" class="seg-btn amber ${!state.useSpot ? 'active' : ''}">Kiinteä</button>
        </div>
      </div>

      ${
        state.useSpot
          ? `
        <div class="field">
          <div class="field-head">
            <span class="label">Myyjän marginaali</span>
            <span class="mono" style="font-size:11px;color:var(--text-muted)">snt/kWh</span>
          </div>
          <div class="stepper">
            <button type="button" id="btn-margin-dec" class="step-btn">${ICONS.minus}</button>
            <div class="stepper-val">
              <input id="in-margin" type="number" step="0.05" value="${state.marginCents}" />
            </div>
            <button type="button" id="btn-margin-inc" class="step-btn">${ICONS.plus}</button>
          </div>
        </div>`
          : `
        <div class="field">
          <div class="field-head">
            <span class="label">Kiinteä sähkön hinta</span>
            <span class="mono" style="font-size:11px;color:var(--text-muted)">snt/kWh</span>
          </div>
          <div class="stepper">
            <button type="button" id="btn-fixed-dec" class="step-btn">${ICONS.minus}</button>
            <div class="stepper-val">
              <input id="in-fixed" type="number" step="0.1" value="${state.fixedPriceCents}" />
            </div>
            <button type="button" id="btn-fixed-inc" class="step-btn">${ICONS.plus}</button>
          </div>
        </div>`
      }

      <div class="row-control">
        <span class="label">Sisällytä ALV (25,5 %)</span>
        <button type="button" id="btn-vat" class="opt-btn ${state.includeVat ? 'active' : ''}" style="padding:5px 12px">
          ${state.includeVat ? 'Kyllä' : 'Ei'}
        </button>
      </div>

      ${
        state.useSpot
          ? `
        <div class="card-head" style="gap:10px">
          <button type="button" id="btn-sync" class="btn-primary" style="width:auto;flex:1" ${spotLoading ? 'disabled' : ''}>
            <span class="${spotLoading ? 'spin' : ''}" style="display:inline-flex">${ICONS.refresh}</span>
            <span>${spotLoading ? 'Päivitetään...' : 'Päivitä pörssisähkön hinnat'}</span>
          </button>
          <span class="mono" style="font-size:11px;color:var(--text-muted);text-align:right;flex-shrink:0">
            ${formatRelativeTime(spotCache.syncedAt)}
          </span>
        </div>
        ${spotError ? `<p class="warn-text">${spotError}</p>` : ''}

        <div class="divider"></div>

        <div class="card-head">
          <div class="seg">
            <button type="button" data-res="hourly" class="seg-btn ${state.priceResolution === 'hourly' ? 'active' : ''}">Tunnit</button>
            <button type="button" data-res="15min" class="seg-btn ${state.priceResolution === '15min' ? 'active' : ''}">15 min</button>
          </div>
          <button type="button" id="btn-list-transfer" class="opt-btn ${state.includeTransferInList ? 'active' : ''}" style="padding:5px 10px;font-size:11px">
            ${state.includeTransferInList ? 'Sis. siirto & vero' : 'Spot + marg.'}
          </button>
        </div>

        ${
          priceRows.length > 0
            ? `<div id="price-list" class="price-list">
                ${priceRows
                  .map(
                    (r) => `
                  <div class="price-row ${r.isCurrent ? 'current' : ''}">
                    <div>
                      <span class="price-day">${r.day}</span>
                      <span>${r.time}</span>
                      ${r.isCurrent ? '<span class="badge-now">NYT</span>' : ''}
                    </div>
                    <div>${fn(r.price, 2)} <span style="font-size:10px;color:var(--text-muted)">snt</span></div>
                  </div>`
                  )
                  .join('')}
              </div>`
            : `<p class="label" style="text-align:center;padding:12px 0">Hintoja ei ladattu.</p>`
        }`
          : ''
      }
    </section>

    <section class="card">
      <div class="card-title">${ICONS.pin}<span>Siirto (Caruna)</span></div>
      <div class="grid-2">
        <button type="button" data-region="OY" class="opt-btn ${state.carunaRegion === 'OY' ? 'active' : ''}">Caruna Oy</button>
        <button type="button" data-region="ESPOO" class="opt-btn ${state.carunaRegion === 'ESPOO' ? 'active' : ''}">Caruna Espoo</button>
      </div>
      <div class="grid-2">
        <button type="button" data-product="GENERAL" class="opt-btn ${state.transferProduct === 'GENERAL' ? 'active' : ''}">Yleissiirto</button>
        <button type="button" data-product="NIGHT" class="opt-btn ${state.transferProduct === 'NIGHT' ? 'active' : ''}">Yösiirto (22–07)</button>
      </div>
    </section>
  `;
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  const { sim, cheapest, tomorrowReady } = getComputed();
  const costClass = sim.isPastTime ? 'rose' : sim.hasMissingPrices ? 'amber' : 'emerald';
  const costText = sim.isPastTime
    ? 'Aika mennyt'
    : sim.hasMissingPrices
      ? 'Ei tiedossa'
      : `${fn(sim.costEur, 2)} €`;

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="topbar-row">
          <div class="brand">
            <div class="brand-icon">${ICONS.bolt}</div>
            <h1>Latauskaveri</h1>
          </div>
          <div class="topbar-actions">
            <button type="button" id="chip-status" class="chip" title="Laturi & sähkö">
              ${fn(sim.acPowerKw, 1)} kW · ${state.useSpot ? 'Pörssi' : 'Kiinteä'}
            </button>
            <button type="button" id="btn-reset" class="icon-btn" title="Nollaa asetukset">${ICONS.refresh}</button>
            <button type="button" id="btn-about" class="icon-btn" title="Tietoa">${ICONS.info}</button>
          </div>
        </div>

        <div class="hud">
          <div class="hud-col">
            <span class="hud-label">Arvioitu aika</span>
            <div id="hud-time" class="hud-value cyan">${formatDuration(sim.totalMinutes)}</div>
            <div class="hud-meta">Valmis <strong id="hud-ready">${sim.completionShort}</strong></div>
            <div class="hud-meta">Matka <strong id="hud-km" class="green">+${fn(sim.kmAdded, 0)} km</strong></div>
          </div>
          <div class="hud-col">
            <span class="hud-label">Arvioitu hinta</span>
            <div id="hud-cost" class="hud-value ${costClass}">${costText}</div>
            <div class="hud-meta">100 km <strong id="hud-100km">${sim.isPastTime || sim.hasMissingPrices ? 'Ei tiedossa' : `~${fn(sim.costPer100KmEur, 2)} €`}</strong></div>
            <div class="hud-meta">Ladattu <strong id="hud-soc" class="green">+${sim.socAdded} %</strong></div>
          </div>
        </div>

        <nav class="tabs">
          ${(
            [
              ['calc', 'Laskuri'],
              ['vehicle', 'Ajoneuvo'],
              ['charger', 'Laturi'],
              ['electricity', 'Sähkö'],
            ] as [TabId, string][]
          )
            .map(
              ([id, label]) =>
                `<button type="button" data-tab="${id}" class="tab ${state.activeTab === id ? 'active' : ''}">${label}</button>`
            )
            .join('')}
        </nav>
      </header>

      <main class="content">
        ${renderTabHTML(sim, cheapest, tomorrowReady)}
      </main>

      ${
        showAbout
          ? `
        <div id="modal-backdrop" class="modal-backdrop">
          <div class="modal">
            <div class="topbar-row">
              <div class="brand">
                <div class="brand-icon">${ICONS.bolt}</div>
                <h1>Latauskaveri</h1>
              </div>
              <button type="button" id="btn-close-about" class="icon-btn">${ICONS.close}</button>
            </div>
            <p>Kevyt sähköauton kotilatauksen aika- ja hintalaskuri Suomen pörssisähköllä ja Carunan siirtohinnoilla. Asetukset tallentuvat laitteelle.</p>
            ${
              deferredInstallPrompt
                ? `<button type="button" id="btn-install" class="btn-primary">Asenna sovellukseksi (PWA)</button>`
                : `<p style="font-size:12px">Asenna puhelimeen selaimen valikosta: <strong>Lisää aloitusnäyttöön</strong>.</p>`
            }
            <p class="mono" style="font-size:11px;color:var(--text-muted)">Latauskaveri © 2026 · Jokke Heikkilä</p>
          </div>
        </div>`
          : ''
      }
    </div>
  `;

  bindEvents(cheapest);
}

function bindEvents(cheapest: ReturnType<typeof findCheapestStarts>[0] | null): void {
  // Topbar
  document.getElementById('chip-status')?.addEventListener('click', () => {
    setState({ activeTab: state.activeTab === 'charger' ? 'electricity' : 'charger' });
  });

  document.getElementById('btn-reset')?.addEventListener('click', () => {
    if (window.confirm('Nollataanko lataus- ja laturiasetukset oletusarvoihin?')) {
      setState({
        startSoc: DEFAULT_STATE.startSoc,
        targetSoc: DEFAULT_STATE.targetSoc,
        acPhases: DEFAULT_STATE.acPhases,
        acAmps: DEFAULT_STATE.acAmps,
        acLimitPct: DEFAULT_STATE.acLimitPct,
      });
    }
  });

  document.getElementById('btn-about')?.addEventListener('click', () => {
    showAbout = true;
    render();
  });

  document.getElementById('btn-close-about')?.addEventListener('click', () => {
    showAbout = false;
    render();
  });

  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      showAbout = false;
      render();
    }
  });

  document.getElementById('btn-install')?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    const res = await deferredInstallPrompt.userChoice;
    if (res.outcome === 'accepted') deferredInstallPrompt = null;
    showAbout = false;
    render();
  });

  // Tabs
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) => {
    el.addEventListener('click', () => setState({ activeTab: el.dataset.tab as TabId }));
  });

  // Calc tab
  bindRepeat(document.getElementById('btn-start-dec'), () =>
    setState({ startSoc: state.startSoc - 1 }, false)
  );
  bindRepeat(document.getElementById('btn-start-inc'), () =>
    setState({ startSoc: state.startSoc + 1 }, false)
  );
  bindRepeat(document.getElementById('btn-target-dec'), () =>
    setState({ targetSoc: state.targetSoc - 1 }, false)
  );
  bindRepeat(document.getElementById('btn-target-inc'), () =>
    setState({ targetSoc: state.targetSoc + 1 }, false)
  );

  document.getElementById('in-start-soc')?.addEventListener('input', (e) => {
    setState({ startSoc: Number((e.target as HTMLInputElement).value) || 0 }, false);
  });
  document.getElementById('in-target-soc')?.addEventListener('input', (e) => {
    setState({ targetSoc: Number((e.target as HTMLInputElement).value) || 1 }, false);
  });

  document.querySelectorAll<HTMLElement>('[data-limit]').forEach((el) => {
    el.addEventListener('click', () =>
      setState({ limitMode: el.dataset.limit as AppState['limitMode'] })
    );
  });

  document.querySelectorAll<HTMLElement>('[data-day]').forEach((el) => {
    el.addEventListener('click', () =>
      setState({ startDayOffset: Number(el.dataset.day) as 0 | 1 })
    );
  });

  document.getElementById('in-start-time')?.addEventListener('change', (e) => {
    setState({ startTime: (e.target as HTMLInputElement).value });
  });
  document.getElementById('in-end-time')?.addEventListener('change', (e) => {
    setState({ endTime: (e.target as HTMLInputElement).value });
  });

  bindOptimizerButton(cheapest);

  // Vehicle tab
  document.getElementById('in-battery')?.addEventListener('input', (e) => {
    setState({ batteryKwh: parseFloat((e.target as HTMLInputElement).value) || 0 }, false);
  });
  document.getElementById('in-cons')?.addEventListener('input', (e) => {
    setState({ consumptionKwh100: parseFloat((e.target as HTMLInputElement).value) || 0 }, false);
  });
  document.getElementById('in-eff')?.addEventListener('input', (e) => {
    setState({ efficiencyPct: parseInt((e.target as HTMLInputElement).value, 10) || 90 }, false);
  });
  document.getElementById('in-overhead')?.addEventListener('input', (e) => {
    setState({ overheadKw: parseFloat((e.target as HTMLInputElement).value) || 0 }, false);
  });

  // Charger tab
  document.querySelectorAll<HTMLElement>('[data-phase]').forEach((el) => {
    el.addEventListener('click', () => setState({ acPhases: Number(el.dataset.phase) as 1 | 3 }));
  });
  document.querySelectorAll<HTMLElement>('[data-amp]').forEach((el) => {
    el.addEventListener('click', () => setState({ acAmps: Number(el.dataset.amp) }));
  });
  document.getElementById('in-ac-limit')?.addEventListener('input', (e) => {
    setState({ acLimitPct: parseInt((e.target as HTMLInputElement).value, 10) || 100 }, false);
  });

  // Electricity tab
  document.querySelectorAll<HTMLElement>('[data-spot]').forEach((el) => {
    el.addEventListener('click', () => setState({ useSpot: el.dataset.spot === '1' }));
  });
  bindRepeat(document.getElementById('btn-margin-dec'), () =>
    setState({ marginCents: Math.max(0, +(state.marginCents - 0.05).toFixed(2)) }, false)
  );
  bindRepeat(document.getElementById('btn-margin-inc'), () =>
    setState({ marginCents: +(state.marginCents + 0.05).toFixed(2) }, false)
  );
  document.getElementById('in-margin')?.addEventListener('input', (e) => {
    setState({ marginCents: parseFloat((e.target as HTMLInputElement).value) || 0 }, false);
  });

  bindRepeat(document.getElementById('btn-fixed-dec'), () =>
    setState({ fixedPriceCents: Math.max(0, +(state.fixedPriceCents - 0.1).toFixed(2)) }, false)
  );
  bindRepeat(document.getElementById('btn-fixed-inc'), () =>
    setState({ fixedPriceCents: +(state.fixedPriceCents + 0.1).toFixed(2) }, false)
  );
  document.getElementById('in-fixed')?.addEventListener('input', (e) => {
    setState({ fixedPriceCents: parseFloat((e.target as HTMLInputElement).value) || 0 }, false);
  });

  document.getElementById('btn-vat')?.addEventListener('click', () => {
    setState({ includeVat: !state.includeVat });
  });
  document.getElementById('btn-sync')?.addEventListener('click', () => {
    void syncSpotPrices();
  });
  document.querySelectorAll<HTMLElement>('[data-res]').forEach((el) => {
    el.addEventListener('click', () =>
      setState({ priceResolution: el.dataset.res as AppState['priceResolution'] })
    );
  });
  document.getElementById('btn-list-transfer')?.addEventListener('click', () => {
    setState({ includeTransferInList: !state.includeTransferInList });
  });
  document.querySelectorAll<HTMLElement>('[data-region]').forEach((el) => {
    el.addEventListener('click', () =>
      setState({ carunaRegion: el.dataset.region as AppState['carunaRegion'] })
    );
  });
  document.querySelectorAll<HTMLElement>('[data-product]').forEach((el) => {
    el.addEventListener('click', () =>
      setState({ transferProduct: el.dataset.product as AppState['transferProduct'] })
    );
  });
}

// Register PWA service worker in production
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Initial render + live spot price sync
render();
void syncSpotPrices();
