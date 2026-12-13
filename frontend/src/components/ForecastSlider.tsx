import { useState } from 'react';
import {
  Play,
  Pause,
  Flame,
  Wind,
  CloudRain,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { HeatmapMetric, HourlyCorridorSummary } from '../types';

interface ForecastSliderProps {
  departureIso: string;
  hourOffset: number;
  onChangeHour: (hour: number) => void;
  playing: boolean;
  onTogglePlay: () => void;
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  heatmapMetric: HeatmapMetric;
  onChangeMetric: (metric: HeatmapMetric) => void;
  summaryByHour?: HourlyCorridorSummary[];
}

function formatOffsetPill(h: number): string {
  const whole = Math.floor(h);
  const mins = Math.round((h - whole) * 60);
  if (mins === 0 || mins === 60) {
    return `+${Math.round(h)}h`;
  }
  return `+${whole}h ${mins.toString().padStart(2, '0')}m`;
}

function interpolateSummary(
  summaryByHour: HourlyCorridorSummary[] | undefined,
  hour: number
): HourlyCorridorSummary | undefined {
  if (!summaryByHour?.length) return undefined;
  const clamped = Math.max(0, Math.min(48, hour));
  const h0 = Math.floor(clamped);
  const h1 = Math.min(summaryByHour.length - 1, Math.ceil(clamped));
  const a = clamped - h0;
  const s0 = summaryByHour[h0];
  const s1 = summaryByHour[h1];
  if (!s0 || !s1) return s0;
  const lerp = (x: number, y: number) => x + (y - x) * a;
  return {
    max_risk: Math.round(lerp(s0.max_risk, s1.max_risk)),
    max_wind: +lerp(s0.max_wind, s1.max_wind).toFixed(1),
    max_rain: +lerp(s0.max_rain, s1.max_rain).toFixed(2),
    max_snow: +lerp(s0.max_snow, s1.max_snow).toFixed(2),
  };
}

export function ForecastSlider({
  departureIso,
  hourOffset,
  onChangeHour,
  playing,
  onTogglePlay,
  showHeatmap,
  onToggleHeatmap,
  heatmapMetric,
  onChangeMetric,
  summaryByHour,
}: ForecastSliderProps) {
  const [collapsed, setCollapsed] = useState(false);
  const baseDate = new Date(departureIso);
  const currentForecastDate = new Date(
    baseDate.getTime() + hourOffset * 3600 * 1000
  );
  const formattedTime = Number.isNaN(currentForecastDate.getTime())
    ? `+${hourOffset.toFixed(1)}h`
    : currentForecastDate.toLocaleString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });

  const liveSummary = interpolateSummary(summaryByHour, hourOffset);

  const handleSliderKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      const delta = e.shiftKey ? 6 : 1;
      onChangeHour(Math.max(0, Math.round(hourOffset) - delta));
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      const delta = e.shiftKey ? 6 : 1;
      onChangeHour(Math.min(48, Math.round(hourOffset) + delta));
    }
  };

  if (collapsed) {
    return (
      <div className="forecast-dock is-collapsed">
        <button
          type="button"
          className="play-btn"
          onClick={onTogglePlay}
          aria-label={playing ? 'Pause forecast animation' : 'Play 48h forecast'}
          aria-pressed={playing}
        >
          {playing ? (
            <Pause size={14} aria-hidden="true" />
          ) : (
            <Play size={14} aria-hidden="true" />
          )}
        </button>
        <span className="mono-pill">{formatOffsetPill(hourOffset)}</span>
        <span className="collapsed-time">{formattedTime}</span>
        <button
          type="button"
          className="dock-collapse-btn"
          onClick={() => setCollapsed(false)}
          aria-label="Expand Corridor Snapshot"
        >
          <ChevronUp size={14} aria-hidden="true" />
          Expand
        </button>
      </div>
    );
  }

  return (
    <div className="forecast-dock">
      <div className="forecast-dock-header">
        <div className="forecast-title-row">
          <button
            type="button"
            className="play-btn"
            onClick={onTogglePlay}
            aria-label={playing ? 'Pause forecast animation' : 'Play 48h forecast'}
            aria-pressed={playing}
          >
            {playing ? (
              <Pause size={14} aria-hidden="true" />
            ) : (
              <Play size={14} aria-hidden="true" />
            )}
          </button>
          <div>
            <div
              className="forecast-label"
              title="Synoptic corridor conditions at this forecast hour (checkpoints use truck arrival ETA)"
            >
              Corridor Snapshot · +0–48h
            </div>
            <div className="forecast-time">
              <span className="mono-pill">{formatOffsetPill(hourOffset)}</span>
              <span>{formattedTime}</span>
            </div>
          </div>
        </div>

        <div className="forecast-controls-right">
          {showHeatmap && (
            <div className="metric-pills" role="group" aria-label="Heatmap metric">
              <button
                type="button"
                aria-pressed={heatmapMetric === 'risk'}
                className={`metric-pill ${heatmapMetric === 'risk' ? 'is-active' : ''}`}
                onClick={() => onChangeMetric('risk')}
              >
                Risk
              </button>
              <button
                type="button"
                aria-pressed={heatmapMetric === 'wind'}
                className={`metric-pill ${heatmapMetric === 'wind' ? 'is-active' : ''}`}
                onClick={() => onChangeMetric('wind')}
              >
                <Wind size={11} aria-hidden="true" /> Wind
              </button>
              <button
                type="button"
                aria-pressed={heatmapMetric === 'precip'}
                className={`metric-pill ${heatmapMetric === 'precip' ? 'is-active' : ''}`}
                onClick={() => onChangeMetric('precip')}
              >
                <CloudRain size={11} aria-hidden="true" /> Precip
              </button>
            </div>
          )}

          <button
            type="button"
            aria-pressed={showHeatmap}
            className={`heatmap-toggle ${showHeatmap ? 'is-active' : ''}`}
            onClick={onToggleHeatmap}
          >
            <Flame size={13} aria-hidden="true" />
            Heatmap {showHeatmap ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            className="dock-collapse-btn"
            onClick={() => setCollapsed(true)}
            title="Minimize dock to inspect routes below"
            aria-label="Minimize Corridor Snapshot"
          >
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {liveSummary && (
        <div className="forecast-telemetry">
          <span>
            Corridor Peak Wind: <strong>{liveSummary.max_wind.toFixed(1)} mph</strong>
          </span>
          <span>
            Rain: <strong>{liveSummary.max_rain.toFixed(2)} in/hr</strong>
          </span>
          <span>
            Snow: <strong>{liveSummary.max_snow.toFixed(2)} in/hr</strong>
          </span>
        </div>
      )}

      <div className="slider-row">
        <span className="slider-bound">0h</span>
        <input
          type="range"
          min={0}
          max={48}
          step={0.05}
          value={hourOffset}
          onChange={(e) => onChangeHour(Number(e.target.value))}
          onKeyDown={handleSliderKeyDown}
          className="forecast-range"
          aria-label="0 to 48 hour weather forecast slider (use left and right arrows for 1-hour steps)"
        />
        <span className="slider-bound">48h</span>
      </div>
    </div>
  );
}
