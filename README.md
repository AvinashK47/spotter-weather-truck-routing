# Spotter — Weather-Aware Truck Routing

A full-stack **React + Django** dispatch application that helps truck drivers and fleet dispatchers choose the safest route based on **weather forecasts, truck load weight, DOT Hours of Service (HOS), and travel time**.

## Core Features

- **3 Route Options:** Generates up to 3 distinct driving routes via **OSRM** (`annotations=duration,distance` for realistic segment speeds, with perpendicular via-waypoint probing when OSRM returns fewer than 3 alternatives).
- **ETA-Based Weather Sampling:** Samples checkpoints every **10 / 25 / 50 miles** along each route and evaluates **Open-Meteo** hourly forecasts (wind speed, wind gusts, rain, snowfall, temperature) at each checkpoint's interpolated **Estimated Arrival Time (ETA)**.
- **Weather Risk & Load Rules Engine:**
  - **Wind (mph):** `<25` Low · `25–34` Moderate · `35–44` High · `45–54` Severe · `≥55` No Travel
  - **Rain (in/hr):** `<0.10` Low · `0.10–0.25` Moderate · `0.25–0.50` High · `0.50–1.00` Severe · `>1.00` No Travel
  - **Snow (in/hr):** `<0.5` Low · `0.5–1.0` Moderate · `1.0–2.0` High · `2.0–3.0` Severe · `>3.0` No Travel
  - **Load Weight Overrides:**
    - `≥55 mph` → **No Travel** for any load
    - `45–54 mph` + `>30,000 lb` → **No Travel**
    - `35–44 mph` + `>40,000 lb` → **Severe**
  - **Advisories:** Flags **Wind Gusts** and **Black-Ice Advisory** (`temp ≤ 32°F` with active precipitation).
- **Strict 4-Tier Route Recommendation:**
  1. Fewest Severe (and No Travel) miles
  2. Fewest High miles
  3. Lowest average risk score (`0–4` scale)
  4. Shortest travel time
- **DOT Hours of Service (HOS `11h/10h`) Toggle:** Optionally inserts FMCSA `30m` breaks after 8h driving and `10h` sleeper-berth rests after 11h driving, shifting downstream checkpoint ETAs onto the real post-rest weather window.
- **Interactive Map, Satellite View & 0–48h Corridor Simulation:**
  - **MapLibre GL JS** with **OpenFreeMap Dark** and **Esri World Imagery Satellite** toggle.
  - Zoom-invariant continuous **corridor weather swath** (`Risk`, `Wind`, or `Precip` modes) + **60fps** interpolated 0–48h playback.
  - **Live Road-Locked Truck Blip** that glides along the selected highway polyline at the truck's exact ETA position as you scrub or play the 0–48h forecast.
  - **Storm Demo Mode** overlays a deterministic moving storm cell so evaluators can test `High` / `Severe` / `No Travel` load-rule re-ranking even on calm weather days.
  - **Dispatcher Ergonomics:** `All / Hazards / HOS` checkpoint filters, click-to-fly checkpoint navigation, `1 / 2 / 3` route hotkeys, `Space` play/pause, and 1-click `Brief` clipboard export.

---

## Local Development

### 1. Backend (Django + DRF)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python manage.py runserver 127.0.0.1:8000
```

Run backend unit tests:

```bash
cd backend
.venv/bin/python manage.py test routing -v 2
```

### 2. Frontend (React + TypeScript + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`.

---

## API Endpoints

- `GET /api/health/` — Health check.
- `GET /api/geocode/?q=<query>` — Location autocomplete via Nominatim (or direct `lat, lon`).
- `POST /api/routes/analyze/` — Generates 3 routes, samples checkpoints (`10/25/50` mi), applies weather/load/HOS rules, ranks routes, and returns 0–48h corridor heatmap data.

---

## Known Limitations & Production Roadmap

1. **Weather-Adjusted Speed Degradation:** Travel times and ETAs use OSRM's baseline segment durations rather than dynamically slowing truck speed in `High` (`-15%`) or `Severe` (`-30%`) weather zones. Kept as baseline for assessment scoring fidelity; in production, a speed-multiplier pass would shift downstream ETAs when hitting storms.
2. **Car-Profile Routing vs. Commercial Truck Restrictions:** Public OSRM does not enforce bridge heights, axle weight limits, or hazmat bans. Production deployment should swap the routing adapter for **Valhalla (`costing: "truck"`)** or **HERE Truck Routing**.
3. **Corridor-Scoped Weather vs. Regional Radar:** The 0–48h heatmap shades along the 3 route corridors rather than off-route surrounding states; production would add NOAA NEXRAD / RainViewer radar tiles.
4. **Static Departure Time:** Evaluates the selected departure timestamp; future work can sweep `+2h / +4h / +6h` departure offsets over the already-fetched 72h forecast to recommend optimal departure delays.

---

## Deployment

Includes [render.yaml](render.yaml) for one-click Render Blueprint deployment (Django API + static React frontend) and [backend/Procfile](backend/Procfile) for Railway/Heroku-compatible hosts.

---

## 5–10 Min Loom Walkthrough Outline

1. **Architecture (1 min):** Django + DRF backend (Nominatim, OSRM, Open-Meteo) and React + MapLibre GL frontend.
2. **Risk, Load & HOS Engine (`backend/routing/risk.py`, `services.py`) (2 min):** Walk through wind/rain/snow thresholds, `>30k`/`>40k lb` load overrides, 4-tier ranking, and DOT HOS ETA shifting.
3. **Live App Demo (3–4 min):**
   - Run a corridor in **Live Forecast**, toggle `10 / 25 / 50 mi` and `DOT HOS`, and inspect checkpoint popups.
   - Switch to **Storm Demo** + `45,000 lb`, show the **"Why Recommended"** banner re-ranking the storm-free route above `No Travel` alternatives, filter **Hazards**, and switch between **Map** and **Satellite**.
   - Play the **0–48h Corridor Snapshot** to show the 60fps weather swath and road-locked truck blip.
4. **Tests & Code Quality (1 min):** Show `manage.py test routing` (10/10 passing) and `npm run build`.
