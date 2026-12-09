# Latauskaveri

A lightweight EV **home AC charging** planner and electricity cost optimizer built with **vanilla TypeScript**, **Vite**, and a **zero-dependency Node.js server**. Includes live Finnish electricity spot prices ([porssisahko.net](https://porssisahko.net)), Caruna transfer tariff estimation, and cheapest start-time suggestions.

**Live app:** https://latauskaveri.johei.fi

> **Note:** Built for **home AC chargers only** (not DC fast chargers). The UI is designed for **mobile screens** and is currently available **in Finnish only**. Installing it as a **PWA** on your phone is recommended for the best experience.

## Install as a mobile app (PWA)

- **iOS (Safari):** Open [latauskaveri.johei.fi](https://latauskaveri.johei.fi) → tap **Share** → **Add to Home Screen**.
- **Android (Chrome / Edge):** Open [latauskaveri.johei.fi](https://latauskaveri.johei.fi) → tap the **⋮** menu → **Install app** (or **Add to Home screen**).

## How to use

All settings are saved automatically in your browser (`localStorage`). Start by configuring the three setup tabs once, then use **Laskuri** for daily charging plans:

| Tab | Purpose | What to set up |
| --- | --- | --- |
| **Ajoneuvo** *(Vehicle)* | Car profile & losses | Battery capacity (kWh), average consumption (kWh/100 km), charging efficiency (%), and standby overhead (W). |
| **Laturi** *(Charger)* | Home AC charger | 1-phase or 3-phase, current (`8 / 10 / 13 / 16 A`), and vehicle AC current limit (%). |
| **Sähkö** *(Electricity)* | Pricing & transfer | Spot pricing (**Pörssisähkö** + margin) or fixed price (**Kiinteä**), VAT (25.5%), Caruna Oy / Espoo general or night transfer, and hourly / 15-min spot price list. |
| **Laskuri** *(Calculator)* | Daily session planner | Current & target battery %, limit by target % (**Tavoitevaraus**) or time window (**Aikaikkuna**), start day/time (**Tänään** / **Huomenna**), and 1-tap cheapest start-time suggestion (**Optimoitu aikaehdotus**). |

### What it shows

- **Sticky top HUD** (always visible):
  - **Time estimate (*Arvioitu aika*):** Total duration, estimated completion time (*Valmis*), and estimated added range (+km).
  - **Cost estimate (*Arvioitu hinta*):** Total session cost (€), estimated driving cost per 100 km, and battery % added.
- **Smart start-time suggestion (*Optimoitu aikaehdotus*):** When using spot pricing, calculates the cheapest start window across today and tomorrow with a 1-tap **Käytä ehdotusta** button.

## Run locally

Build and run with the built-in Node 22 server (zero runtime dependencies):

```bash
npm install
npm run build
npm start
```

For hot-reloading development, run the API server (`npm run server`) alongside Vite (`npm run dev`).

Or with Docker:

```bash
docker build -t latauskaveri .
docker run -p 3000:3000 latauskaveri
```
