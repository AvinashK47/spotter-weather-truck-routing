export type RiskLevel = 'Low' | 'Moderate' | 'High' | 'Severe' | 'No Travel';

export interface GeoLocation {
  label: string;
  lat: number;
  lon: number;
}

export interface CheckpointWeather {
  wind_mph: number;
  gust_mph?: number;
  rain_in_hr: number;
  snow_in_hr: number;
  temp_f: number | null;
  ice_advisory?: boolean;
}

export interface Checkpoint {
  index: number;
  mile_marker: number;
  lat: number;
  lon: number;
  eta: string;
  hours_from_departure: number;
  segment_miles: number;
  hos_note?: string | null;
  weather: CheckpointWeather;
  risk_score: number;
  risk_level: RiskLevel;
  wind_risk: RiskLevel;
  rain_risk: RiskLevel;
  snow_risk: RiskLevel;
  load_rule_triggered: string | null;
}

export interface RouteSummary {
  total_miles: number;
  low_miles: number;
  moderate_miles: number;
  high_miles: number;
  severe_miles: number;
  no_travel_miles: number;
  avg_risk_score: number;
  max_risk_score: number;
  max_risk_level: RiskLevel;
}

export interface AnalyzedRoute {
  id: string;
  rank: number;
  recommended: boolean;
  duration_seconds: number;
  drive_seconds?: number;
  hos_rest_hours?: number;
  duration_hours: number;
  eta: string;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  checkpoints: Checkpoint[];
  summary: RouteSummary;
}

export interface HeatmapPoint {
  lat: number;
  lon: number;
  /** [risk_score, wind_mph, rain_in_hr, snow_in_hr] per hour 0..48 */
  hourly: [number, number, number, number][];
}

export type WeatherScenario = 'live' | 'storm_demo';
export type HeatmapMetric = 'risk' | 'wind' | 'precip';

export interface HourlyCorridorSummary {
  max_risk: number;
  max_wind: number;
  max_rain: number;
  max_snow: number;
}

export interface CorridorHeatmap {
  departure_iso: string;
  hours: number[];
  points: HeatmapPoint[];
  summary_by_hour?: HourlyCorridorSummary[];
}

export interface AnalyzeResponse {
  origin: GeoLocation;
  destination: GeoLocation;
  departure: string;
  load_weight_lb: number;
  interval_miles: 10 | 25 | 50;
  scenario: WeatherScenario;
  hos_breaks?: boolean;
  recommendation_reason: string;
  routes: AnalyzedRoute[];
  heatmap: CorridorHeatmap;
}
