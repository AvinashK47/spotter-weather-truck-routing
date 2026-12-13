import { ShieldCheck, AlertTriangle, Clock, Navigation } from 'lucide-react';
import type { AnalyzedRoute } from '../types';
import { RISK_META, formatDuration, formatEta } from '../utils/risk';

interface RouteCardProps {
  route: AnalyzedRoute;
  selected: boolean;
  onSelect: () => void;
  onHover?: (hovering: boolean) => void;
}

export function RouteCard({
  route,
  selected,
  onSelect,
  onHover,
}: RouteCardProps) {
  const { summary } = route;
  const total = Math.max(summary.total_miles, 0.1);
  const severePlusMiles = +(summary.severe_miles + summary.no_travel_miles).toFixed(1);
  const maxMeta = RISK_META[summary.max_risk_level];

  const segments = [
    { key: 'Low', miles: summary.low_miles, color: RISK_META.Low.color },
    {
      key: 'Moderate',
      miles: summary.moderate_miles,
      color: RISK_META.Moderate.color,
    },
    { key: 'High', miles: summary.high_miles, color: RISK_META.High.color },
    { key: 'Severe', miles: summary.severe_miles, color: RISK_META.Severe.color },
    {
      key: 'No Travel',
      miles: summary.no_travel_miles,
      color: RISK_META['No Travel'].color,
    },
  ];

  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      aria-pressed={selected}
      className={`route-card ${selected ? 'is-selected' : ''} ${
        route.recommended ? 'is-recommended' : ''
      }`}
    >
      <div className="route-card-top">
        <div className="route-title-group">
          <span className="route-rank">Route {route.rank}</span>
          {route.recommended && (
            <span className="badge-recommended">
              <ShieldCheck size={12} aria-hidden="true" />
              Recommended
            </span>
          )}
        </div>
        <span
          className="badge-risk"
          style={{
            color: maxMeta.textColor,
            backgroundColor: maxMeta.bg,
            borderColor: maxMeta.border,
          }}
        >
          Peak: {summary.max_risk_level}
        </span>
      </div>

      <div className="route-primary-stats">
        <span className="stat-item">
          <Navigation size={13} aria-hidden="true" />
          <strong>{summary.total_miles}</strong> mi
        </span>
        <span className="stat-item">
          <Clock size={13} aria-hidden="true" />
          <strong>{formatDuration(route.duration_seconds)}</strong>
          {route.hos_rest_hours ? (
            <span className="hos-rest-tag">+{route.hos_rest_hours}h HOS</span>
          ) : null}
        </span>
        <span className="stat-eta">ETA {formatEta(route.eta)}</span>
      </div>

      <div
        className="risk-bar"
        title={`Low ${summary.low_miles} mi · Moderate ${summary.moderate_miles} mi · High ${summary.high_miles} mi · Severe ${summary.severe_miles} mi · No Travel ${summary.no_travel_miles} mi`}
      >
        {segments.map(
          (seg) =>
            seg.miles > 0 && (
              <div
                key={seg.key}
                style={{
                  width: `${(seg.miles / total) * 100}%`,
                  backgroundColor: seg.color,
                }}
              />
            )
        )}
      </div>

      <div className="route-metrics-grid">
        <div className="metric-cell">
          <span className="metric-label">Severe / No-Travel</span>
          <span
            className="metric-val"
            style={{ color: severePlusMiles > 0 ? '#fca5a5' : '#e2e8f0' }}
          >
            {severePlusMiles > 0 && <AlertTriangle size={11} aria-hidden="true" />}
            {severePlusMiles} mi
          </span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">High Risk</span>
          <span
            className="metric-val"
            style={{ color: summary.high_miles > 0 ? '#fdba74' : '#e2e8f0' }}
          >
            {summary.high_miles} mi
          </span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">Avg Risk</span>
          <span className="metric-val">{summary.avg_risk_score.toFixed(2)} / 4</span>
        </div>
      </div>
    </button>
  );
}
