"""Weather risk classification, load-weight overrides, and route ranking logic."""

from __future__ import annotations

from dataclasses import dataclass

RISK_LEVELS = ("Low", "Moderate", "High", "Severe", "No Travel")

RISK_LOW = 0
RISK_MODERATE = 1
RISK_HIGH = 2
RISK_SEVERE = 3
RISK_NO_TRAVEL = 4


@dataclass(frozen=True)
class RiskEvaluation:
    """Result of evaluating weather + load weight at a single checkpoint."""

    score: int
    level: str
    wind_risk: str
    rain_risk: str
    snow_risk: str
    load_rule_triggered: str | None


def classify_wind(wind_mph: float) -> int:
    """Classify wind speed (mph) into 0..4 risk score."""
    if wind_mph >= 55.0:
        return RISK_NO_TRAVEL
    if wind_mph >= 45.0:
        return RISK_SEVERE
    if wind_mph >= 35.0:
        return RISK_HIGH
    if wind_mph >= 25.0:
        return RISK_MODERATE
    return RISK_LOW


def classify_rain(rain_in_hr: float) -> int:
    """Classify rainfall rate (in/hr) into 0..4 risk score."""
    if rain_in_hr > 1.00:
        return RISK_NO_TRAVEL
    if rain_in_hr >= 0.50:
        return RISK_SEVERE
    if rain_in_hr >= 0.25:
        return RISK_HIGH
    if rain_in_hr >= 0.10:
        return RISK_MODERATE
    return RISK_LOW


def classify_snow(snow_in_hr: float) -> int:
    """Classify snowfall rate (in/hr) into 0..4 risk score."""
    if snow_in_hr > 3.0:
        return RISK_NO_TRAVEL
    if snow_in_hr >= 2.0:
        return RISK_SEVERE
    if snow_in_hr >= 1.0:
        return RISK_HIGH
    if snow_in_hr >= 0.5:
        return RISK_MODERATE
    return RISK_LOW


def evaluate_checkpoint_risk(
    wind_mph: float,
    rain_in_hr: float,
    snow_in_hr: float,
    load_weight_lb: float,
) -> RiskEvaluation:
    """Evaluate overall weather risk at a checkpoint including truck load rules."""
    wind_score = classify_wind(wind_mph)
    rain_score = classify_rain(rain_in_hr)
    snow_score = classify_snow(snow_in_hr)

    load_rule: str | None = None
    if wind_mph >= 55.0:
        wind_score = RISK_NO_TRAVEL
        load_rule = "Wind >= 55 mph -> No Travel for any load"
    elif 45.0 <= wind_mph < 55.0 and load_weight_lb > 30000.0:
        wind_score = RISK_NO_TRAVEL
        load_rule = "Wind 45-54 mph + >30,000 lb load -> No Travel"
    elif 35.0 <= wind_mph < 45.0 and load_weight_lb > 40000.0:
        wind_score = max(wind_score, RISK_SEVERE)
        load_rule = "Wind 35-44 mph + >40,000 lb load -> Severe"

    overall_score = max(wind_score, rain_score, snow_score)
    return RiskEvaluation(
        score=overall_score,
        level=RISK_LEVELS[overall_score],
        wind_risk=RISK_LEVELS[wind_score],
        rain_risk=RISK_LEVELS[rain_score],
        snow_risk=RISK_LEVELS[snow_score],
        load_rule_triggered=load_rule,
    )


def summarize_route_risk(checkpoints: list[dict], total_miles: float) -> dict:
    """Aggregate miles per risk level and weighted average risk across checkpoints."""
    miles_by_level = {level: 0.0 for level in RISK_LEVELS}
    weighted_score_sum = 0.0
    measured_miles = 0.0

    for cp in checkpoints:
        seg_miles = float(cp.get("segment_miles", 0.0))
        level = cp["risk_level"]
        score = int(cp["risk_score"])
        miles_by_level[level] += seg_miles
        weighted_score_sum += score * seg_miles
        measured_miles += seg_miles

    avg_risk_score = (
        round(weighted_score_sum / measured_miles, 3) if measured_miles > 0 else 0.0
    )

    return {
        "total_miles": round(total_miles, 1),
        "low_miles": round(miles_by_level["Low"], 1),
        "moderate_miles": round(miles_by_level["Moderate"], 1),
        "high_miles": round(miles_by_level["High"], 1),
        "severe_miles": round(miles_by_level["Severe"], 1),
        "no_travel_miles": round(miles_by_level["No Travel"], 1),
        "avg_risk_score": avg_risk_score,
        "max_risk_score": max((cp["risk_score"] for cp in checkpoints), default=0),
        "max_risk_level": RISK_LEVELS[
            max((cp["risk_score"] for cp in checkpoints), default=0)
        ],
    }


def rank_routes(routes: list[dict]) -> list[dict]:
    """
    Rank routes in strict priority order:
    1. Fewest Severe (and No Travel) miles
    2. Fewest High miles
    3. Lowest average risk
    4. Shortest travel time
    """

    def sort_key(route: dict) -> tuple:
        summary = route["summary"]
        severe_plus = summary["severe_miles"] + summary["no_travel_miles"]
        return (
            round(severe_plus, 3),
            round(summary["no_travel_miles"], 3),
            round(summary["high_miles"], 3),
            summary["avg_risk_score"],
            route["duration_seconds"],
        )

    ranked = sorted(routes, key=sort_key)
    for idx, route in enumerate(ranked, start=1):
        route["rank"] = idx
        route["recommended"] = idx == 1
    return ranked
