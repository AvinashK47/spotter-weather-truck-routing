# Spotter — Weather-Aware Truck Routing

**Live Application:** https://spotter-assignment.avinashk47.me/  
**Repository:** https://github.com/AvinashK47/spotter-weather-truck-routing

A full-stack **React + Material UI + Django** dispatch application that helps truck drivers and fleet dispatchers choose the safest route based on **real-time hourly weather forecasts, truck load weight, DOT Hours of Service (HOS), and travel time**.

### Tech Stack
- **Frontend:** React 19, TypeScript, Material UI (`@mui/material` v7), MapLibre GL JS (OpenFreeMap Dark + Esri World Imagery Satellite), Vite
- **Backend:** Python, Django 5, Django REST Framework, Gunicorn, WhiteNoise, `LocMemCache`
- **External APIs:** Nominatim (geocoding), OSRM (multi-route geometry & segment durations), Open-Meteo (72-hour hourly wind, gusts, rain, snowfall, temperature)

---

## 1. How It Works (In Simple Words)

Normally, GPS apps like Google Maps only pick the **fastest** road. For an 18-wheeler carrying 40,000+ lb of cargo, the fastest road can turn dangerous if a crosswind or snowstorm hits 3 hours into the trip.

Spotter solves this in 4 simple steps:
1. **Finds 3 Different Highways:** Instead of just one road, it finds 3 distinct driving routes between your Origin and Destination.
2. **Checks Future Weather at Arrival Time (ETA):** Every 10, 25, or 50 miles along each route, it calculates *when* your truck will actually reach that spot (including optional DOT rest breaks) and checks the weather forecast for **that exact hour**—not the weather when you left.
3. **Applies Heavy-Truck Safety Rules:** Strong winds affect heavier trucks much more. A 46 mph wind might be "Severe" for a light truck, but **No Travel** for a truck carrying over 30,000 lb.
4. **Recommends the Safest Route:** It ranks the 3 routes by safety first (fewest Severe/No-Travel miles, then fewest High-risk miles, then lowest average risk) and uses travel time only as the final tie-breaker.

---

## 2. Technical Architecture & Data Flow

![Spotter Weather-Aware Truck Routing Architecture](docs/SpotterAssessment.png)

*Vector diagram: [SpotterAIAssessment.svg](docs/SpotterAIAssessment.svg)*

```mermaid
flowchart TD
    U["User Input: Origin, Destination, Departure, Load Weight (lb), Interval (10/25/50 mi), DOT HOS"] --> FE["React + TypeScript + MapLibre GL UI"]
    FE -->|"POST /api/routes/analyze/"| API["Django REST Framework API"]
    API --> GEO["Nominatim Geocoder (cached 15 min)"]
    GEO -->|"Origin/Dest lat,lon"| OSRM["OSRM Routing Engine (alternatives=3 + annotations=duration,distance)"]
    OSRM -->|"3 Route Geometries + Segment Speeds"| SAMP["Checkpoint Sampler (10/25/50 mi + optional DOT HOS 30m/10h shifts)"]
    SAMP -->|"Batched checkpoint & corridor coords"| WX["Open-Meteo 72h Hourly Forecast (Wind, Gusts, Rain, Snow, Temp)"]
    WX --> RISK["Risk & Load-Weight Rules Engine (Wind/Rain/Snow + >30k / >40k lb overrides)"]
    RISK --> RANK["4-Tier Route Ranker (Severe mi -> High mi -> Avg Risk -> Duration)"]
    RANK -->|"3 Ranked Routes + 0-48h Corridor Grid"| FE
    FE --> MAP["MapLibre WebGL: IDW Corridor Swath + Checkpoints + 60fps ETA Truck Blip"]
```

### Key Technical Decisions
- **OSRM Segment-Level ETAs (`annotations=duration,distance`):** Rather than assuming constant highway speed, checkpoints interpolate elapsed time using OSRM's per-segment durations. If fewer than 3 distinct routes are returned, perpendicular via-waypoint probing generates genuine highway alternatives.
- **Batched Open-Meteo Lookups + Caching:** Coordinates are batched (40 per request) and cached for 15 minutes (`LocMemCache`), keeping end-to-end analysis fast without API key friction.
- **Zoom-Invariant Corridor Weather Swath (IDW):** The backend samples ~48 weather anchors along the 3 corridors across `0–48h`. On the frontend, `MapView.tsx` builds ~165 Inverse-Distance-Weighted (IDW) nodes and segmented `LineString` swaths so zooming to street level renders a continuous blurred weather ribbon instead of isolated dots.
- **60fps Road-Locked Truck Blip:** `interpolateAlongPolyline` maps `forecastHour` → route mile (preserving HOS rest pauses) and binary-searches `geometry.coordinates`, updating at 60fps while heavy weather GeoJSON updates are quantized to ~15fps.

---

## 3. How to Read Everything in the UI

| UI Element | What It Means |
|---|---|
| **Live Forecast / Storm Demo** (Top Bar) | **Live Forecast** uses real Open-Meteo data. **Storm Demo** overlays a synthetic moving storm cell (`~49 mph` wind, heavy snow) so you can test Severe/No-Travel re-ranking on any day. |
| **Tour / Risk & Load Rules** (Top Bar) | **Tour** launches a 5-step interactive product walkthrough. **Risk & Load Rules** displays the exact Wind/Rain/Snow threshold table and `0–4` scoring scale. |
| **Load Weight Presets (`25k / 35k / 45k lb`)** | Tests load-weight overrides: `>30,000 lb` turns `45–54 mph` wind into **No Travel**; `>40,000 lb` escalates `35–44 mph` wind to **Severe**. |
| **DOT HOS (`11h/10h`)** | Inserts FMCSA mandatory **30m break at 8h** driving and **10h sleeper rest at 11h** driving, shifting downstream ETAs (`+0.5h HOS`, `+10.5h HOS`). |
| **Route Cards (`Route 1–3`)** | Shows total miles, duration, ETA, 5-color risk bar, Severe/No-Travel miles, High miles, and Avg Risk (`0.00–4.00`). Click **Brief** to copy a dispatch summary. |
| **Checkpoints (`All / Hazards / HOS`)** | Click any checkpoint row or map pin to fly to that milepost and view Wind, Gusts, Rain, Snow, Temp, Black-Ice advisory (`≤32°F + precip`), and triggered load rules. |
| **Corridor Snapshot (`0–48h` Dock)** | Press **Play** (`Space`) to animate 48h weather + the live white/teal truck blip along the highway. Switch between **Risk**, **Wind**, and **Precip**, or minimize the dock anytime. |

---

## 4. Risk & Load Rules Reference

| Condition | Low (`0`) | Moderate (`1`) | High (`2`) | Severe (`3`) | No Travel (`4`) |
|---|---|---|---|---|---|
| **Wind** | `<25 mph` | `25–34` | `35–44` | `45–54` | `≥55 mph` |
| **Rain** | `<0.10 in/hr` | `0.10–0.25` | `0.25–0.50` | `0.50–1.00` | `>1.00` |
| **Snow** | `<0.5 in/hr` | `0.5–1.0` | `1.0–2.0` | `2.0–3.0` | `>3.0` |

- **Load Rules:** `≥55 mph` → **No Travel** (any load) · `45–54 mph + >30,000 lb` → **No Travel** · `35–44 mph + >40,000 lb` → **Severe**.
- **Recommendation Priority:** (1) Fewest Severe/No-Travel miles → (2) Fewest High miles → (3) Lowest average risk → (4) Shortest travel time.

---

## 5. REST API Endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/health/` | `GET` | Health check (`{"status": "ok"}`) |
| `/api/geocode/?q=<query>` | `GET` | Cached Nominatim autocomplete suggestions (`lat`, `lon`, `label`) |
| `/api/routes/analyze/` | `POST` | Generates 3 routes, samples `10/25/50` mi ETA checkpoints, applies risk & load-weight rules, ranks routes, and returns the `0–48h` corridor weather grid |

**`POST /api/routes/analyze/` payload:**
```json
{
  "origin": "Chicago, IL",
  "destination": "Minneapolis, MN",
  "departure_time": "2026-12-13T17:00",
  "load_weight_lbs": 45000,
  "sample_interval_miles": 25,
  "enable_hos": true,
  "storm_demo": false
}
```

---

## 6. Project Structure

```text
├── backend/
│   ├── config/settings.py       # DRF, CORS, WhiteNoise, 15-min LocMemCache
│   ├── routing/
│   │   ├── risk.py              # Wind/Rain/Snow thresholds, load overrides, 4-tier ranker
│   │   ├── services.py          # Nominatim, OSRM 3-route generator, HOS & Open-Meteo sampling
│   │   ├── views.py             # /api/health/, /api/geocode/, /api/routes/analyze/
│   │   └── tests.py             # 10 unit & API tests
│   └── Procfile                 # Gunicorn entrypoint
├── frontend/
│   └── src/
│       ├── theme.ts             # Custom dark Material UI (MUI) theme
│       ├── App.tsx              # Dispatch drawer, route comparison, HOS & checkpoint filters
│       ├── components/
│       │   ├── MapView.tsx      # MapLibre GL WebGL map, IDW corridor swath, 60fps truck blip
│       │   ├── ForecastSlider.tsx # 0–48h animated forecast scrubber (Risk / Wind / Precip)
│       │   ├── LocationInput.tsx  # Accessible Nominatim autocomplete combobox
│       │   ├── RouteCard.tsx    # Route metrics, 5-color risk bar, copyable dispatch brief
│       │   └── ProductTour.tsx  # 5-step interactive walkthrough dialog
│       ├── utils/risk.ts        # Risk color tokens & formatting helpers
│       └── api.ts               # Typed API client
└── render.yaml                  # Render Blueprint (Django API + Vite static site)
```

---

## 7. Local Development & Testing

```bash
# Backend (Django + DRF)
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python manage.py test routing -v 2   # 10/10 unit tests
python manage.py runserver 127.0.0.1:8000

# Frontend (React + TypeScript + Vite)
cd frontend
npm install
npm run dev   # http://localhost:5173
```

---

## 8. Known Limitations & Production Roadmap

1. **Weather-Adjusted Speed Degradation:** Travel times use OSRM's baseline segment durations rather than dynamically slowing truck speed in High (`-15%`) or Severe (`-30%`) zones. Kept as baseline for deterministic assessment scoring.
2. **Car-Profile Routing vs. Commercial Truck Restrictions:** Public OSRM does not enforce bridge heights, axle limits, or hazmat bans. Production deployment should swap the routing adapter for **Valhalla (`costing: "truck"`)** or **HERE Truck Routing**.
3. **Corridor-Scoped Weather vs. Regional Radar:** The 0–48h heatmap shades along the 3 route corridors; production would layer NOAA NEXRAD / RainViewer radar tiles for off-route storms.
4. **Static Departure Window:** Evaluates the chosen departure time; future work can sweep `+2h / +4h / +6h` offsets to suggest optimal departure delays.

---

## 9. Deployment

Includes [render.yaml](render.yaml) for Render Blueprint deployment (Django API + React static frontend) and [backend/Procfile](backend/Procfile) for Gunicorn WSGI hosting behind Nginx.

