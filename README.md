# Latauskaveri

An EV **home AC charging** planner and electricity cost optimizer built with React, Vite, and Express. Includes live Finnish electricity spot prices ([porssisahko.net](https://porssisahko.net)), transfer tariff estimation, and smart start-time recommendations.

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
| **Sähkösopimus** *(Electricity)* | Pricing & transfer | Spot pricing (**Pörssisähkö** + margin) or fixed price (**Kiinteä hinta**), VAT (25.5%), and transfer tariff (Caruna Oy / Espoo, general or night transfer). |
| **Laskuri** *(Calculator)* | Daily session planner | Current & target battery %, limit by target % (**Tavoitevaraus**) or time window (**Aikaikkuna**), and start day/time (**Tänään** / **Huomenna**). |

### What it shows

- **Sticky top summary** (always visible):
  - **Time estimate (*Arvioitu aika*):** Total duration, estimated completion time (*Valmis*), and estimated added range (+km).
  - **Cost estimate (*Arvioitu hinta*):** Total session cost (€), estimated driving cost per 100 km, and battery % added.
- **Detailed breakdown** on the **Laskuri** tab:
  - Grid energy billed vs. energy stored in the battery vs. charging & standby losses (kWh and %).
  - Price breakdown per kWh (spot/fixed electricity, margin, transfer fee, electricity tax).
  - **Smart start-time optimizer (*Älykäs Latausoptimointi*):** When using spot pricing, suggests the cheapest start time today/tomorrow and lets you compare alternative start hours.

## Run locally

```bash
npm install
npm run dev
```

Or with Docker:

```bash
docker build -t latauskaveri .
docker run -p 3000:3000 latauskaveri
```
