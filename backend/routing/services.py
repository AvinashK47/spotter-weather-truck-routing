"""External API integrations (Nominatim, OSRM, Open-Meteo) and route sampling."""

from __future__ import annotations

import math
import re
from datetime import datetime, timedelta, timezone
from typing import Any

import requests
from django.core.cache import cache

from .risk import evaluate_checkpoint_risk, rank_routes, summarize_route_risk

EARTH_RADIUS_MILES = 3958.7613
METERS_PER_MILE = 1609.344
CM_TO_INCH = 0.393700787

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
OSRM_BASE_URL = "https://router.project-osrm.org/route/v1/driving"
OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"

HTTP_HEADERS = {"User-Agent": "HaulCastRouter/1.0 (https://haulcast.avinashk47.me)"}
COORD_RE = re.compile(r"^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$")


class ServiceError(Exception):
    """Raised when an upstream routing, geocoding, or weather service fails."""


def haversine_miles(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in miles between two lat/lon points."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    return 2.0 * EARTH_RADIUS_MILES * math.asin(min(1.0, math.sqrt(a)))


def geocode_search(query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Geocode a place name or 'lat, lon' string into candidate coordinates."""
    cleaned = query.strip()
    if not cleaned:
        return []

    coord_match = COORD_RE.match(cleaned)
    if coord_match:
        lat, lon = float(coord_match.group(1)), float(coord_match.group(2))
        if -90 <= lat <= 90 and -180 <= lon <= 180:
            return [{"label": f"{lat:.4f}, {lon:.4f}", "lat": lat, "lon": lon}]

    cache_key = f"geocode:{cleaned.lower()}:{limit}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    try:
        resp = requests.get(
            NOMINATIM_URL,
            params={"q": cleaned, "format": "json", "limit": limit, "addressdetails": 0},
            headers=HTTP_HEADERS,
            timeout=10,
        )
        resp.raise_for_status()
        raw = resp.json()
    except requests.RequestException as exc:
        raise ServiceError(f"Geocoding failed for '{cleaned}': {exc}") from exc

    results = [
        {
            "label": item["display_name"],
            "lat": float(item["lat"]),
            "lon": float(item["lon"]),
        }
        for item in raw
    ]
    cache.set(cache_key, results, 900)
    return results


def resolve_location(value: Any, name: str) -> dict[str, Any]:
    """Resolve either {lat, lon, label?} or a string query into {lat, lon, label}."""
    if isinstance(value, dict) and "lat" in value and "lon" in value:
        lat = float(value["lat"])
        lon = float(value["lon"])
        label = str(value.get("label") or f"{lat:.4f}, {lon:.4f}")
        return {"lat": lat, "lon": lon, "label": label}

    if isinstance(value, str):
        matches = geocode_search(value, limit=1)
        if not matches:
            raise ServiceError(f"Could not find location for {name}: '{value}'")
        return matches[0]

    raise ServiceError(f"Invalid {name} format")


def _osrm_request(waypoints: list[tuple[float, float]], alternatives: bool) -> list[dict]:
    coords_str = ";".join(f"{lon:.6f},{lat:.6f}" for lat, lon in waypoints)
    try:
        resp = requests.get(
            f"{OSRM_BASE_URL}/{coords_str}",
            params={
                "alternatives": "3" if alternatives else "false",
                "overview": "full",
                "geometries": "geojson",
                "annotations": "duration,distance",
                "steps": "false",
            },
            headers=HTTP_HEADERS,
            timeout=15,
        )
        resp.raise_for_status()
        data = resp.json()
    except requests.RequestException as exc:
        raise ServiceError(f"Routing service error: {exc}") from exc

    if data.get("code") != "Ok" or not data.get("routes"):
        return []
    return data["routes"]


def _route_signature(route: dict) -> tuple[int, int]:
    """Coarse signature (distance in 0.5km buckets, duration in 60s buckets) for dedup."""
    return (round(route["distance"] / 500.0), round(route["duration"] / 60.0))


def _perpendicular_waypoint(
    origin: tuple[float, float],
    destination: tuple[float, float],
    t: float,
    offset_fraction: float,
) -> tuple[float, float]:
    """Generate a waypoint at fraction t along origin->dest, offset perpendicularly."""
    lat1, lon1 = origin
    lat2, lon2 = destination
    mid_lat = lat1 + t * (lat2 - lat1)
    mid_lon = lon1 + t * (lon2 - lon1)

    dlat = lat2 - lat1
    dlon = lon2 - lon1
    # Adjust longitude scale by cos(mid_lat) for approximate metric perpendicularity
    cos_lat = max(0.2, math.cos(math.radians(mid_lat)))
    dx = dlon * cos_lat
    dy = dlat
    perp_lat = -dx * offset_fraction
    perp_lon = (dy * offset_fraction) / cos_lat
    return (
        max(-85.0, min(85.0, mid_lat + perp_lat)),
        max(-180.0, min(180.0, mid_lon + perp_lon)),
    )


def fetch_three_routes(
    origin: tuple[float, float], destination: tuple[float, float]
) -> list[dict]:
    """Fetch up to 3 distinct driving routes between origin and destination."""
    cache_key = (
        f"osrm:{origin[0]:.4f},{origin[1]:.4f}:{destination[0]:.4f},{destination[1]:.4f}"
    )
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    routes = _osrm_request([origin, destination], alternatives=True)
    if not routes:
        raise ServiceError("No driving route found between origin and destination.")

    seen_sigs = {_route_signature(r) for r in routes}
    unique_routes = list(routes)

    # If OSRM returns fewer than 3 alternatives, probe via-waypoints on both sides.
    if len(unique_routes) < 3:
        offsets = [(0.45, 0.14), (0.55, -0.14), (0.5, 0.24), (0.5, -0.24)]
        for t, frac in offsets:
            if len(unique_routes) >= 3:
                break
            via = _perpendicular_waypoint(origin, destination, t, frac)
            alt_routes = _osrm_request([origin, via, destination], alternatives=False)
            for alt in alt_routes:
                sig = _route_signature(alt)
                if sig not in seen_sigs:
                    seen_sigs.add(sig)
                    unique_routes.append(alt)
                    break

    selected = unique_routes[:3]
    cache.set(cache_key, selected, 900)
    return selected


def sample_route_checkpoints(
    coords_lon_lat: list[list[float]],
    duration_seconds: float,
    departure_dt: datetime,
    interval_miles: int,
    segment_durations: list[float] | None = None,
    hos_breaks: bool = False,
) -> tuple[list[dict[str, Any]], float, float]:
    """
    Sample checkpoints along a GeoJSON [lon, lat] polyline every `interval_miles`
    plus the final destination, interpolating ETA at each checkpoint using OSRM
    segment durations when available and optionally inserting DOT HOS rest breaks.
    """
    if len(coords_lon_lat) < 2:
        raise ServiceError("Route geometry has insufficient coordinates.")

    cum_miles: list[float] = [0.0]
    cum_seconds: list[float] = [0.0]
    use_seg_durations = (
        segment_durations is not None
        and len(segment_durations) == len(coords_lon_lat) - 1
    )

    for i in range(1, len(coords_lon_lat)):
        lon1, lat1 = coords_lon_lat[i - 1]
        lon2, lat2 = coords_lon_lat[i]
        cum_miles.append(cum_miles[-1] + haversine_miles(lat1, lon1, lat2, lon2))
        if use_seg_durations:
            cum_seconds.append(cum_seconds[-1] + float(segment_durations[i - 1]))

    total_miles = cum_miles[-1]
    if total_miles <= 0:
        lon, lat = coords_lon_lat[0]
        return [
            {
                "index": 0,
                "mile_marker": 0.0,
                "lat": lat,
                "lon": lon,
                "eta": departure_dt.isoformat(),
                "hours_from_departure": 0.0,
                "segment_miles": 0.0,
                "hos_note": None,
            }
        ], 0.0, 0.0

    target_miles: list[float] = [0.0]
    m = float(interval_miles)
    while m < total_miles - 0.5:
        target_miles.append(m)
        m += float(interval_miles)
    target_miles.append(total_miles)

    checkpoints: list[dict[str, Any]] = []
    seg_idx = 0
    total_rest_seconds = 0.0
    for idx, target in enumerate(target_miles):
        while seg_idx < len(cum_miles) - 2 and cum_miles[seg_idx + 1] < target:
            seg_idx += 1

        m0, m1 = cum_miles[seg_idx], cum_miles[seg_idx + 1]
        lon0, lat0 = coords_lon_lat[seg_idx]
        lon1, lat1 = coords_lon_lat[seg_idx + 1]
        frac = 0.0 if m1 <= m0 else max(0.0, min(1.0, (target - m0) / (m1 - m0)))
        lat = lat0 + frac * (lat1 - lat0)
        lon = lon0 + frac * (lon1 - lon0)

        if use_seg_durations:
            s0, s1 = cum_seconds[seg_idx], cum_seconds[seg_idx + 1]
            drive_s = s0 + frac * (s1 - s0)
        else:
            drive_s = duration_seconds * (target / total_miles)

        hos_note: str | None = None
        rest_s = 0.0
        if hos_breaks and drive_s > 0:
            # FMCSA property-carrying HOS: 30m break after 8h driving, 10h sleeper after 11h cycle
            cycles_11h = int(drive_s // (11 * 3600))
            rem_after_11h = drive_s % (11 * 3600)
            short_breaks = cycles_11h + (1 if rem_after_11h >= 8 * 3600 else 0)
            rest_s = cycles_11h * (10 * 3600) + short_breaks * 1800
            if rest_s > total_rest_seconds:
                added_h = (rest_s - total_rest_seconds) / 3600.0
                hos_note = (
                    "Includes 10h DOT sleeper rest"
                    if added_h >= 9.0
                    else "Includes 30m DOT rest break"
                )
            total_rest_seconds = rest_s

        elapsed_s = drive_s + rest_s
        eta_dt = departure_dt + timedelta(seconds=elapsed_s)
        prev_target = target_miles[idx - 1] if idx > 0 else 0.0
        segment_miles = target - prev_target

        checkpoints.append(
            {
                "index": idx,
                "mile_marker": round(target, 1),
                "lat": round(lat, 5),
                "lon": round(lon, 5),
                "eta": eta_dt.isoformat(),
                "hours_from_departure": round(elapsed_s / 3600.0, 2),
                "segment_miles": round(segment_miles, 2),
                "hos_note": hos_note,
            }
        )

    return checkpoints, total_miles, total_rest_seconds


def _parse_open_meteo_payload(item: dict) -> dict[str, Any]:
    """Normalize a single Open-Meteo location response."""
    hourly = item.get("hourly", {})
    units = item.get("hourly_units", {})
    snow_factor = CM_TO_INCH if units.get("snowfall") == "cm" else 1.0
    rain_factor = 0.0393700787 if units.get("rain") == "mm" else 1.0

    times = hourly.get("time", [])
    winds = hourly.get("wind_speed_10m", [])
    gusts = hourly.get("wind_gusts_10m", [])
    rains = hourly.get("rain", [])
    snows = hourly.get("snowfall", [])
    temps = hourly.get("temperature_2m", [])

    parsed_times = [
        datetime.fromisoformat(t).replace(tzinfo=timezone.utc) for t in times
    ]
    return {
        "times": parsed_times,
        "wind": [float(w or 0.0) for w in winds],
        "gust": [float(g or 0.0) for g in gusts] if gusts else [0.0] * len(times),
        "rain": [float(r or 0.0) * rain_factor for r in rains],
        "snow": [float(s or 0.0) * snow_factor for s in snows],
        "temp_f": [float(t) if t is not None else None for t in temps],
    }


def fetch_hourly_weather_batch(
    coords: list[tuple[float, float]],
) -> list[dict[str, Any]]:
    """Fetch 72-hour hourly weather for a list of (lat, lon) points via Open-Meteo."""
    if not coords:
        return []

    results: list[dict[str, Any]] = [{} for _ in coords]
    missing_indices: list[int] = []
    for idx, (lat, lon) in enumerate(coords):
        key = f"wx2:{lat:.2f},{lon:.2f}"
        cached = cache.get(key)
        if cached is not None:
            results[idx] = cached
        else:
            missing_indices.append(idx)

    chunk_size = 40
    for start in range(0, len(missing_indices), chunk_size):
        chunk_idxs = missing_indices[start : start + chunk_size]
        lats = ",".join(f"{coords[i][0]:.4f}" for i in chunk_idxs)
        lons = ",".join(f"{coords[i][1]:.4f}" for i in chunk_idxs)
        try:
            resp = requests.get(
                OPEN_METEO_URL,
                params={
                    "latitude": lats,
                    "longitude": lons,
                    "hourly": "wind_speed_10m,wind_gusts_10m,rain,snowfall,temperature_2m",
                    "wind_speed_unit": "mph",
                    "precipitation_unit": "inch",
                    "temperature_unit": "fahrenheit",
                    "forecast_days": 4,
                    "timezone": "UTC",
                },
                headers=HTTP_HEADERS,
                timeout=15,
            )
            resp.raise_for_status()
            payload = resp.json()
        except requests.RequestException as exc:
            raise ServiceError(f"Weather API error: {exc}") from exc

        items = payload if isinstance(payload, list) else [payload]
        for idx, item in zip(chunk_idxs, items):
            parsed = _parse_open_meteo_payload(item)
            results[idx] = parsed
            lat, lon = coords[idx]
            cache.set(f"wx2:{lat:.2f},{lon:.2f}", parsed, 900)

    return results


def _weather_at_eta(
    forecast: dict[str, Any], eta_dt: datetime
) -> tuple[float, float, float, float, float | None]:
    """Find the closest forecast hour to eta_dt."""
    times: list[datetime] = forecast.get("times", [])
    if not times:
        return (0.0, 0.0, 0.0, 0.0, None)

    target = eta_dt.astimezone(timezone.utc)
    best_i = 0
    best_diff = abs((times[0] - target).total_seconds())
    for i, t in enumerate(times[1:], start=1):
        diff = abs((t - target).total_seconds())
        if diff < best_diff:
            best_diff = diff
            best_i = i
        elif diff > best_diff:
            break

    gusts = forecast.get("gust") or []
    gust_val = gusts[best_i] if best_i < len(gusts) else 0.0
    return (
        forecast["wind"][best_i],
        gust_val,
        forecast["rain"][best_i],
        forecast["snow"][best_i],
        forecast["temp_f"][best_i],
    )


def build_corridor_heatmap(
    raw_routes: list[dict],
    departure_dt: datetime,
    load_weight_lb: float,
) -> dict[str, Any]:
    """
    Build a 0-48h hourly weather risk grid along the trip corridor for smooth
    client-side slider scrubbing.
    """
    corridor_points: list[tuple[float, float]] = []
    seen_grid: set[tuple[float, float]] = set()

    def add_point(lat: float, lon: float) -> None:
        key = (round(lat, 2), round(lon, 2))
        if key not in seen_grid:
            seen_grid.add(key)
            corridor_points.append((round(lat, 4), round(lon, 4)))

    # Sample ~12 points along each route + lateral corridor offsets (~0.25 deg)
    for route in raw_routes:
        coords = route["geometry"]["coordinates"]
        if len(coords) < 2:
            continue
        step = max(1, len(coords) // 10)
        for i in range(0, len(coords), step):
            lon, lat = coords[i]
            add_point(lat, lon)
            if len(corridor_points) < 42:
                add_point(lat + 0.22, lon)
                add_point(lat - 0.22, lon)
        lon_end, lat_end = coords[-1]
        add_point(lat_end, lon_end)

    corridor_points = corridor_points[:48]
    forecasts = fetch_hourly_weather_batch(corridor_points)

    hours = list(range(0, 49))
    dep_utc = departure_dt.astimezone(timezone.utc)
    heatmap_points: list[dict[str, Any]] = []
    summary_by_hour: list[dict[str, Any]] = [
        {"max_risk": 0, "max_wind": 0.0, "max_rain": 0.0, "max_snow": 0.0}
        for _ in hours
    ]

    for (lat, lon), fc in zip(corridor_points, forecasts):
        hourly_slices: list[list[Any]] = []
        for h in hours:
            target_dt = dep_utc + timedelta(hours=h)
            wind, _gust, rain, snow, _ = _weather_at_eta(fc, target_dt)
            ev = evaluate_checkpoint_risk(wind, rain, snow, load_weight_lb)
            r_val = round(rain, 2)
            s_val = round(snow, 2)
            w_val = round(wind, 1)
            hourly_slices.append([ev.score, w_val, r_val, s_val])
            sh = summary_by_hour[h]
            sh["max_risk"] = max(sh["max_risk"], ev.score)
            sh["max_wind"] = max(sh["max_wind"], w_val)
            sh["max_rain"] = max(sh["max_rain"], r_val)
            sh["max_snow"] = max(sh["max_snow"], s_val)
        heatmap_points.append({"lat": lat, "lon": lon, "hourly": hourly_slices})

    return {
        "departure_iso": departure_dt.isoformat(),
        "hours": hours,
        "points": heatmap_points,
        "summary_by_hour": summary_by_hour,
    }


def _apply_storm_overlay(
    lat: float,
    lon: float,
    storm_center: tuple[float, float],
    hours_from_dep: float,
    wind: float,
    rain: float,
    snow: float,
) -> tuple[float, float, float]:
    """Overlay a deterministic moving storm cell for Storm Demo evaluation mode."""
    # Storm drifts slightly east/south over 48 hours
    s_lat = storm_center[0] - 0.04 * min(hours_from_dep, 24.0)
    s_lon = storm_center[1] + 0.06 * min(hours_from_dep, 24.0)
    dist = haversine_miles(lat, lon, s_lat, s_lon)
    if dist > 95.0:
        return wind, rain, snow

    intensity = max(0.0, 1.0 - (dist / 95.0))
    storm_wind = 18.0 + 31.0 * intensity  # peaks ~49 mph (triggers >30k No Travel & >40k Severe)
    storm_rain = 0.42 * intensity
    storm_snow = 1.65 * (intensity ** 1.3)
    return (
        max(wind, storm_wind),
        max(rain, storm_rain),
        max(snow, storm_snow),
    )


def _build_recommendation_reason(ranked_routes: list[dict]) -> str:
    """Build a concise human-readable reason why Rank 1 beat the alternatives."""
    if len(ranked_routes) < 2:
        return "Best available route based on weather risk and travel time."

    best = ranked_routes[0]
    runner = ranked_routes[1]
    b_sum = best["summary"]
    r_sum = runner["summary"]

    b_sev = round(b_sum["severe_miles"] + b_sum["no_travel_miles"], 1)
    r_sev = round(r_sum["severe_miles"] + r_sum["no_travel_miles"], 1)
    if b_sev < r_sev:
        return f"Avoids severe weather ({b_sev} Severe/No-Travel mi vs {r_sev} mi on Route 2)"
    if b_sum["high_miles"] < r_sum["high_miles"]:
        return f"Fewest High-risk miles ({b_sum['high_miles']} mi vs {r_sum['high_miles']} mi on Route 2)"
    if b_sum["avg_risk_score"] < r_sum["avg_risk_score"]:
        return f"Lowest average weather risk ({b_sum['avg_risk_score']:.2f} vs {r_sum['avg_risk_score']:.2f} on Route 2)"
    return "Fastest travel time with equal weather risk"


def analyze_routes(
    origin_input: Any,
    destination_input: Any,
    departure_dt: datetime,
    load_weight_lb: float,
    interval_miles: int,
    scenario: str = "live",
    hos_breaks: bool = False,
) -> dict[str, Any]:
    """End-to-end route generation, checkpoint sampling, weather risk, and ranking."""
    origin = resolve_location(origin_input, "origin")
    destination = resolve_location(destination_input, "destination")

    raw_routes = fetch_three_routes(
        (origin["lat"], origin["lon"]),
        (destination["lat"], destination["lon"]),
    )

    # Pick storm center near midpoint of raw route 1 for optional storm_demo mode
    r0_coords = raw_routes[0]["geometry"]["coordinates"]
    mid_coord = r0_coords[len(r0_coords) // 2]
    storm_center = (mid_coord[1], mid_coord[0])

    # 1. Sample checkpoints for all routes
    sampled_routes: list[dict[str, Any]] = []
    all_cp_coords: list[tuple[float, float]] = []
    for idx, raw in enumerate(raw_routes):
        coords = raw["geometry"]["coordinates"]
        duration_s = float(raw["duration"])
        seg_durations = None
        legs = raw.get("legs") or []
        if legs and isinstance(legs[0], dict):
            ann = legs[0].get("annotation") or {}
            if isinstance(ann.get("duration"), list):
                seg_durations = ann["duration"]

        checkpoints, total_miles, rest_seconds = sample_route_checkpoints(
            coords,
            duration_s,
            departure_dt,
            interval_miles,
            seg_durations,
            hos_breaks=hos_breaks,
        )
        start_idx = len(all_cp_coords)
        for cp in checkpoints:
            all_cp_coords.append((cp["lat"], cp["lon"]))
        sampled_routes.append(
            {
                "id": f"route-{idx + 1}",
                "raw": raw,
                "checkpoints": checkpoints,
                "total_miles": total_miles,
                "rest_seconds": rest_seconds,
                "coord_slice": (start_idx, len(all_cp_coords)),
            }
        )

    # 2. Fetch weather for all checkpoints in batched Open-Meteo calls
    cp_forecasts = fetch_hourly_weather_batch(all_cp_coords)

    # 3. Evaluate risk at each checkpoint using its ETA
    analyzed_routes: list[dict[str, Any]] = []
    for item in sampled_routes:
        s_idx, e_idx = item["coord_slice"]
        route_forecasts = cp_forecasts[s_idx:e_idx]
        enriched_cps: list[dict[str, Any]] = []
        for cp, fc in zip(item["checkpoints"], route_forecasts):
            eta_dt = datetime.fromisoformat(cp["eta"])
            wind, gust, rain, snow, temp_f = _weather_at_eta(fc, eta_dt)
            if scenario == "storm_demo":
                wind, rain, snow = _apply_storm_overlay(
                    cp["lat"],
                    cp["lon"],
                    storm_center,
                    cp["hours_from_departure"],
                    wind,
                    rain,
                    snow,
                )
                gust = max(gust, wind * 1.25)
            ev = evaluate_checkpoint_risk(wind, rain, snow, load_weight_lb)
            ice_advisory = bool(
                temp_f is not None and temp_f <= 32.0 and (rain > 0.01 or snow > 0.05)
            )
            enriched_cps.append(
                {
                    **cp,
                    "weather": {
                        "wind_mph": round(wind, 1),
                        "gust_mph": round(max(gust, wind), 1),
                        "rain_in_hr": round(rain, 2),
                        "snow_in_hr": round(snow, 2),
                        "temp_f": round(temp_f, 1) if temp_f is not None else None,
                        "ice_advisory": ice_advisory,
                    },
                    "risk_score": ev.score,
                    "risk_level": ev.level,
                    "wind_risk": ev.wind_risk,
                    "rain_risk": ev.rain_risk,
                    "snow_risk": ev.snow_risk,
                    "load_rule_triggered": ev.load_rule_triggered,
                }
            )

        summary = summarize_route_risk(enriched_cps, item["total_miles"])
        drive_s = float(item["raw"]["duration"])
        total_s = drive_s + float(item["rest_seconds"])
        eta_final = departure_dt + timedelta(seconds=total_s)
        analyzed_routes.append(
            {
                "id": item["id"],
                "duration_seconds": round(total_s),
                "drive_seconds": round(drive_s),
                "hos_rest_hours": round(item["rest_seconds"] / 3600.0, 1),
                "duration_hours": round(total_s / 3600.0, 2),
                "eta": eta_final.isoformat(),
                "geometry": item["raw"]["geometry"],
                "checkpoints": enriched_cps,
                "summary": summary,
            }
        )

    ranked_routes = rank_routes(analyzed_routes)
    recommendation_reason = _build_recommendation_reason(ranked_routes)
    heatmap = build_corridor_heatmap(raw_routes, departure_dt, load_weight_lb)

    if scenario == "storm_demo":
        # Apply the same deterministic storm overlay to the 0-48h heatmap grid
        summary_by_hour = [
            {"max_risk": 0, "max_wind": 0.0, "max_rain": 0.0, "max_snow": 0.0}
            for _ in heatmap["hours"]
        ]
        for pt in heatmap["points"]:
            for h in heatmap["hours"]:
                _, w0, r0, s0 = pt["hourly"][h]
                w1, r1, s1 = _apply_storm_overlay(
                    pt["lat"], pt["lon"], storm_center, float(h), w0, r0, s0
                )
                ev = evaluate_checkpoint_risk(w1, r1, s1, load_weight_lb)
                w_val, r_val, s_val = round(w1, 1), round(r1, 2), round(s1, 2)
                pt["hourly"][h] = [ev.score, w_val, r_val, s_val]
                sh = summary_by_hour[h]
                sh["max_risk"] = max(sh["max_risk"], ev.score)
                sh["max_wind"] = max(sh["max_wind"], w_val)
                sh["max_rain"] = max(sh["max_rain"], r_val)
                sh["max_snow"] = max(sh["max_snow"], s_val)
        heatmap["summary_by_hour"] = summary_by_hour

    return {
        "origin": origin,
        "destination": destination,
        "departure": departure_dt.isoformat(),
        "load_weight_lb": load_weight_lb,
        "interval_miles": interval_miles,
        "scenario": scenario,
        "hos_breaks": hos_breaks,
        "recommendation_reason": recommendation_reason,
        "routes": ranked_routes,
        "heatmap": heatmap,
    }
