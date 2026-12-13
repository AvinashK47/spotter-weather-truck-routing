"""DRF API views for geocoding and weather-aware truck route analysis."""

from __future__ import annotations

from datetime import datetime, timezone

from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .services import ServiceError, analyze_routes, geocode_search

ALLOWED_INTERVALS = {10, 25, 50}


@api_view(["GET"])
def health_check(request):
    """Simple health check endpoint for hosting probes."""
    return Response({"status": "ok"})


@api_view(["GET"])
def geocode_view(request):
    """Search candidate coordinates for an origin/destination query."""
    query = request.query_params.get("q", "").strip()
    if len(query) < 2:
        return Response({"results": []})
    try:
        results = geocode_search(query, limit=5)
    except ServiceError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)
    return Response({"results": results})


@api_view(["POST"])
def analyze_routes_view(request):
    """Generate 3 routes, sample weather at ETAs, apply risk/load rules, and rank."""
    data = request.data or {}
    origin = data.get("origin")
    destination = data.get("destination")
    if not origin or not destination:
        return Response(
            {"error": "Both origin and destination are required."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        load_weight_lb = float(data.get("load_weight_lb", 35000))
        if load_weight_lb < 0 or load_weight_lb > 200000:
            raise ValueError("Load weight must be between 0 and 200,000 lb.")
    except (TypeError, ValueError) as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    try:
        interval_miles = int(data.get("interval_miles", 25))
        if interval_miles not in ALLOWED_INTERVALS:
            raise ValueError("interval_miles must be 10, 25, or 50.")
    except (TypeError, ValueError) as exc:
        return Response({"error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    departure_raw = data.get("departure")
    if departure_raw:
        try:
            departure_dt = datetime.fromisoformat(
                str(departure_raw).replace("Z", "+00:00")
            )
            if departure_dt.tzinfo is None:
                departure_dt = departure_dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return Response(
                {"error": "Invalid departure ISO datetime."},
                status=status.HTTP_400_BAD_REQUEST,
            )
    else:
        departure_dt = datetime.now(timezone.utc)

    scenario = str(data.get("scenario", "live")).strip()
    if scenario not in ("live", "storm_demo"):
        return Response(
            {"error": "scenario must be 'live' or 'storm_demo'."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    hos_breaks = bool(data.get("hos_breaks", False))

    try:
        result = analyze_routes(
            origin_input=origin,
            destination_input=destination,
            departure_dt=departure_dt,
            load_weight_lb=load_weight_lb,
            interval_miles=interval_miles,
            scenario=scenario,
            hos_breaks=hos_breaks,
        )
    except ServiceError as exc:
        return Response({"error": str(exc)}, status=status.HTTP_502_BAD_GATEWAY)

    return Response(result)
