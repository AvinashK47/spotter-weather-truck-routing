from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from .risk import (
    RISK_HIGH,
    RISK_LOW,
    RISK_MODERATE,
    RISK_NO_TRAVEL,
    RISK_SEVERE,
    classify_rain,
    classify_snow,
    classify_wind,
    evaluate_checkpoint_risk,
    rank_routes,
)
from .services import sample_route_checkpoints


class RiskClassificationTests(TestCase):
    def test_wind_thresholds(self):
        self.assertEqual(classify_wind(24.9), RISK_LOW)
        self.assertEqual(classify_wind(25.0), RISK_MODERATE)
        self.assertEqual(classify_wind(34.9), RISK_MODERATE)
        self.assertEqual(classify_wind(35.0), RISK_HIGH)
        self.assertEqual(classify_wind(44.9), RISK_HIGH)
        self.assertEqual(classify_wind(45.0), RISK_SEVERE)
        self.assertEqual(classify_wind(54.9), RISK_SEVERE)
        self.assertEqual(classify_wind(55.0), RISK_NO_TRAVEL)

    def test_rain_thresholds(self):
        self.assertEqual(classify_rain(0.09), RISK_LOW)
        self.assertEqual(classify_rain(0.10), RISK_MODERATE)
        self.assertEqual(classify_rain(0.25), RISK_HIGH)
        self.assertEqual(classify_rain(0.50), RISK_SEVERE)
        self.assertEqual(classify_rain(1.00), RISK_SEVERE)
        self.assertEqual(classify_rain(1.01), RISK_NO_TRAVEL)

    def test_snow_thresholds(self):
        self.assertEqual(classify_snow(0.49), RISK_LOW)
        self.assertEqual(classify_snow(0.50), RISK_MODERATE)
        self.assertEqual(classify_snow(1.00), RISK_HIGH)
        self.assertEqual(classify_snow(2.00), RISK_SEVERE)
        self.assertEqual(classify_snow(3.00), RISK_SEVERE)
        self.assertEqual(classify_snow(3.01), RISK_NO_TRAVEL)

    def test_load_weight_rules(self):
        # >= 55 mph -> No Travel for any load
        ev_any = evaluate_checkpoint_risk(55.0, 0.0, 0.0, 5000)
        self.assertEqual(ev_any.level, "No Travel")
        self.assertIsNotNone(ev_any.load_rule_triggered)

        # 45-54 mph + > 30,000 lb -> No Travel; <= 30,000 lb -> Severe
        ev_light_48 = evaluate_checkpoint_risk(48.0, 0.0, 0.0, 30000)
        ev_heavy_48 = evaluate_checkpoint_risk(48.0, 0.0, 0.0, 30001)
        self.assertEqual(ev_light_48.level, "Severe")
        self.assertEqual(ev_heavy_48.level, "No Travel")

        # 35-44 mph + > 40,000 lb -> Severe; <= 40,000 lb -> High
        ev_light_40 = evaluate_checkpoint_risk(40.0, 0.0, 0.0, 40000)
        ev_heavy_40 = evaluate_checkpoint_risk(40.0, 0.0, 0.0, 40001)
        self.assertEqual(ev_light_40.level, "High")
        self.assertEqual(ev_heavy_40.level, "Severe")


class RouteRankingTests(TestCase):
    def test_strict_priority_order(self):
        r_severe = {
            "id": "r-severe",
            "duration_seconds": 3600,
            "summary": {
                "severe_miles": 10.0,
                "no_travel_miles": 0.0,
                "high_miles": 0.0,
                "avg_risk_score": 0.2,
            },
        }
        r_high = {
            "id": "r-high",
            "duration_seconds": 4000,
            "summary": {
                "severe_miles": 0.0,
                "no_travel_miles": 0.0,
                "high_miles": 25.0,
                "avg_risk_score": 0.4,
            },
        }
        r_low_fast = {
            "id": "r-low-fast",
            "duration_seconds": 5000,
            "summary": {
                "severe_miles": 0.0,
                "no_travel_miles": 0.0,
                "high_miles": 0.0,
                "avg_risk_score": 0.5,
            },
        }
        ranked = rank_routes([r_severe, r_high, r_low_fast])
        self.assertEqual([r["id"] for r in ranked], ["r-low-fast", "r-high", "r-severe"])
        self.assertTrue(ranked[0]["recommended"])
        self.assertEqual(ranked[0]["rank"], 1)

    def test_tie_breakers_avg_risk_then_duration(self):
        r_a = {
            "id": "r-a",
            "duration_seconds": 3600,
            "summary": {
                "severe_miles": 0.0,
                "no_travel_miles": 0.0,
                "high_miles": 0.0,
                "avg_risk_score": 0.8,
            },
        }
        r_b = {
            "id": "r-b",
            "duration_seconds": 4200,
            "summary": {
                "severe_miles": 0.0,
                "no_travel_miles": 0.0,
                "high_miles": 0.0,
                "avg_risk_score": 0.4,
            },
        }
        ranked = rank_routes([r_a, r_b])
        self.assertEqual(ranked[0]["id"], "r-b")


class CheckpointSamplingTests(TestCase):
    def test_sampling_and_eta_interpolation(self):
        # ~69 miles per degree of latitude
        coords = [[-87.6298, 41.8781], [-87.6298, 42.8781]]
        dep = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
        cps, total_miles, rest_s = sample_route_checkpoints(coords, 3600.0, dep, 25)
        self.assertGreater(total_miles, 65.0)
        self.assertEqual(rest_s, 0.0)
        self.assertEqual(cps[0]["mile_marker"], 0.0)
        self.assertEqual(cps[1]["mile_marker"], 25.0)
        self.assertEqual(cps[2]["mile_marker"], 50.0)
        self.assertAlmostEqual(cps[-1]["mile_marker"], total_miles, delta=0.2)
        self.assertEqual(
            datetime.fromisoformat(cps[-1]["eta"]),
            dep + timedelta(seconds=3600),
        )

    def test_hos_breaks_shift_eta(self):
        coords = [[-87.6298, 41.8781], [-87.6298, 42.8781]]
        dep = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
        # 12-hour drive -> 10h sleeper + 30m break = 10.5h rest
        cps, _, rest_s = sample_route_checkpoints(
            coords, 12 * 3600.0, dep, 25, hos_breaks=True
        )
        self.assertEqual(rest_s, 10.5 * 3600.0)
        self.assertEqual(
            datetime.fromisoformat(cps[-1]["eta"]),
            dep + timedelta(hours=22.5),
        )
        self.assertTrue(any(cp["hos_note"] for cp in cps))


class AnalyzeApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_validation_errors(self):
        resp = self.client.post("/api/routes/analyze/", {}, format="json")
        self.assertEqual(resp.status_code, 400)

        resp_bad_interval = self.client.post(
            "/api/routes/analyze/",
            {"origin": "Chicago", "destination": "Detroit", "interval_miles": 15},
            format="json",
        )
        self.assertEqual(resp_bad_interval.status_code, 400)

    @patch("routing.views.analyze_routes")
    def test_analyze_success(self, mock_analyze):
        mock_analyze.return_value = {"routes": [], "heatmap": {"hours": [], "points": []}}
        resp = self.client.post(
            "/api/routes/analyze/",
            {
                "origin": "Chicago, IL",
                "destination": "Detroit, MI",
                "load_weight_lb": 42000,
                "interval_miles": 25,
                "departure": "2026-12-13T12:00:00Z",
            },
            format="json",
        )
        self.assertEqual(resp.status_code, 200)
        mock_analyze.assert_called_once()
