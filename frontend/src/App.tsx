import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Truck,
  Weight,
  Calendar,
  Compass,
  Loader2,
  AlertCircle,
  ChevronRight,
  ShieldCheck,
  SlidersHorizontal,
  CloudLightning,
  Radio,
  Info,
  X,
  ArrowUpDown,
  RotateCcw,
  Copy,
  Check,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
} from 'lucide-react';
import { analyzeRoutes } from './api';
import { ForecastSlider } from './components/ForecastSlider';
import { LocationInput } from './components/LocationInput';
import { MapView } from './components/MapView';
import { ProductTour } from './components/ProductTour';
import { RouteCard } from './components/RouteCard';
import type {
  AnalyzeResponse,
  Checkpoint,
  GeoLocation,
  HeatmapMetric,
  WeatherScenario,
} from './types';
import { RISK_META, formatEta, toLocalDatetimeInputValue } from './utils/risk';

const PRESETS = [
  {
    label: 'Chicago → Mpls',
    origin: 'Chicago, IL',
    destination: 'Minneapolis, MN',
  },
  {
    label: 'Denver → SLC',
    origin: 'Denver, CO',
    destination: 'Salt Lake City, UT',
  },
  {
    label: 'Dallas → KC',
    origin: 'Dallas, TX',
    destination: 'Kansas City, MO',
  },
];

type CheckpointFilter = 'all' | 'hazards' | 'hos';

export function App() {
  const [originText, setOriginText] = useState('Chicago, IL');
  const [destinationText, setDestinationText] = useState('Minneapolis, MN');
  const [originLoc, setOriginLoc] = useState<GeoLocation | null>(null);
  const [destinationLoc, setDestinationLoc] = useState<GeoLocation | null>(null);
  const [departure, setDeparture] = useState(() =>
    toLocalDatetimeInputValue(new Date())
  );
  const [loadWeight, setLoadWeight] = useState<number>(36000);
  const [intervalMiles, setIntervalMiles] = useState<10 | 25 | 50>(25);
  const [hosBreaks, setHosBreaks] = useState<boolean>(false);
  const [scenario, setScenario] = useState<WeatherScenario>('live');

  const [activeTab, setActiveTab] = useState<'plan' | 'routes'>('plan');
  const [cpFilter, setCpFilter] = useState<CheckpointFilter>('all');
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);
  const [focusedCheckpoint, setFocusedCheckpoint] = useState<{
    cp: Checkpoint;
    seq: number;
  } | null>(null);

  const [forecastHour, setForecastHour] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [heatmapMetric, setHeatmapMetric] = useState<HeatmapMetric>('risk');

  const analyzeAbortRef = useRef<AbortController | null>(null);
  const rulesBtnRef = useRef<HTMLButtonElement>(null);
  const modalCloseBtnRef = useRef<HTMLButtonElement>(null);

  // 60fps continuous playback for 0-48h forecast
  useEffect(() => {
    if (!playing) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      const id = window.setInterval(() => {
        setForecastHour((prev) => (prev >= 48 ? 0 : Math.floor(prev) + 1));
      }, 450);
      return () => window.clearInterval(id);
    }

    let rafId = 0;
    let lastTs = performance.now();
    const hoursPerSec = 2.4;
    const tick = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setForecastHour((prev) => {
        const next = prev + dtSec * hoursPerSec;
        return next >= 48 ? 0 : next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing]);

  // Modal Escape key + focus management
  useEffect(() => {
    if (!showRulesModal) return;
    modalCloseBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowRulesModal(false);
        rulesBtnRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showRulesModal]);

  const closeRulesModal = () => {
    setShowRulesModal(false);
    window.requestAnimationFrame(() => rulesBtnRef.current?.focus());
  };

  // Keyboard shortcuts: 1/2/3 switch routes, Space toggles 48h playback
  useEffect(() => {
    if (!analysis || showRulesModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '1' || e.key === '2' || e.key === '3') {
        const idx = Number(e.key) - 1;
        const target = analysis.routes[idx];
        if (target) {
          setSelectedRouteId(target.id);
          setFocusedCheckpoint(null);
        }
      } else if (e.code === 'Space' && tag !== 'BUTTON') {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [analysis, showRulesModal]);

  const copyDispatchBrief = async () => {
    if (!analysis || !activeRoute) return;
    const s = activeRoute.summary;
    const sev = +(s.severe_miles + s.no_travel_miles).toFixed(1);
    const brief = [
      `Spotter Dispatch Brief (${analysis.scenario === 'storm_demo' ? 'Storm Demo' : 'Live'})`,
      `${analysis.origin.label.split(',')[0]} -> ${analysis.destination.label.split(',')[0]} | ${analysis.load_weight_lb.toLocaleString()} lb | ${analysis.interval_miles} mi grid`,
      `Selected: Route ${activeRoute.rank}${activeRoute.recommended ? ' (Recommended)' : ''} — ${s.total_miles} mi, ${activeRoute.duration_hours}h, ETA ${formatEta(activeRoute.eta)}`,
      `Risk: Peak ${s.max_risk_level} | Severe/No-Travel ${sev} mi | High ${s.high_miles} mi | Avg ${s.avg_risk_score.toFixed(2)}/4`,
      `Reason: ${analysis.recommendation_reason}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(brief);
      setCopiedBrief(true);
      window.setTimeout(() => setCopiedBrief(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const departureWarning = useMemo(() => {
    if (!departure) return null;
    const depMs = new Date(departure).getTime();
    if (Number.isNaN(depMs)) return null;
    const diffHours = (depMs - Date.now()) / 3600000;
    if (diffHours < -3) {
      return 'Departure is in the past; forecast accuracy may be limited.';
    }
    if (diffHours > 48) {
      return 'Departure is >48h ahead; corridor forecast covers the next 72h.';
    }
    return null;
  }, [departure]);

  const runAnalysis = async (nextScenario: WeatherScenario = scenario) => {
    if (!originText.trim() || !destinationText.trim()) {
      setError('Please enter both an origin and a destination.');
      return;
    }
    if (
      originText.trim().toLowerCase() === destinationText.trim().toLowerCase() &&
      !originLoc &&
      !destinationLoc
    ) {
      setError('Origin and destination must be different locations.');
      return;
    }

    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    setError(null);
    setLoading(true);
    setPlaying(false);
    try {
      const depIso = departure
        ? new Date(departure).toISOString()
        : new Date().toISOString();
      const safeWeight = Number.isFinite(loadWeight) ? Math.max(0, loadWeight) : 0;
      const res = await analyzeRoutes(
        {
          origin: originLoc ?? originText,
          destination: destinationLoc ?? destinationText,
          departure: depIso,
          load_weight_lb: safeWeight,
          interval_miles: intervalMiles,
          scenario: nextScenario,
          hos_breaks: hosBreaks,
        },
        controller.signal
      );
      setAnalysis(res);
      setSelectedRouteId(res.routes[0]?.id ?? null);
      setFocusedCheckpoint(null);
      setCpFilter('all');
      setForecastHour(0);
      setActiveTab('routes');
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Route analysis failed');
    } finally {
      if (analyzeAbortRef.current === controller) {
        setLoading(false);
      }
    }
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAnalysis(scenario);
  };

  const swapLocations = () => {
    setOriginText(destinationText);
    setDestinationText(originText);
    setOriginLoc(destinationLoc);
    setDestinationLoc(originLoc);
  };

  const activeRoute =
    analysis?.routes.find((r) => r.id === selectedRouteId) ??
    analysis?.routes[0] ??
    null;

  const filteredCheckpoints = useMemo(() => {
    if (!activeRoute) return [];
    if (cpFilter === 'hazards') {
      return activeRoute.checkpoints.filter(
        (cp) => cp.risk_score > 0 || cp.weather.ice_advisory
      );
    }
    if (cpFilter === 'hos') {
      return activeRoute.checkpoints.filter((cp) => Boolean(cp.hos_note));
    }
    return activeRoute.checkpoints;
  }, [activeRoute, cpFilter]);

  const hazardCount = useMemo(() => {
    if (!activeRoute) return 0;
    return activeRoute.checkpoints.filter(
      (cp) => cp.risk_score > 0 || cp.weather.ice_advisory
    ).length;
  }, [activeRoute]);

  const hosCount = useMemo(() => {
    if (!activeRoute) return 0;
    return activeRoute.checkpoints.filter((cp) => Boolean(cp.hos_note)).length;
  }, [activeRoute]);

  const liveAnnouncement = useMemo(() => {
    if (loading) return 'Analyzing 3 truck routes and 48-hour weather forecasts.';
    if (focusedCheckpoint) {
      const { cp } = focusedCheckpoint;
      return `Focused Mile ${cp.mile_marker}, ${cp.risk_level} risk, ETA ${formatEta(
        cp.eta
      )}.`;
    }
    if (activeRoute) {
      return `Selected Route ${activeRoute.rank}, ${activeRoute.summary.total_miles} miles, peak ${activeRoute.summary.max_risk_level} risk.`;
    }
    return '';
  }, [loading, focusedCheckpoint, activeRoute]);

  return (
    <div className="app-frame">
      <div className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </div>

      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="drawer-toggle-btn"
            onClick={() => setDrawerOpen((o) => !o)}
            aria-label={drawerOpen ? 'Collapse dispatch sidebar' : 'Expand dispatch sidebar'}
            aria-expanded={drawerOpen}
            title={drawerOpen ? 'Hide sidebar' : 'Show sidebar'}
          >
            {drawerOpen ? (
              <PanelLeftClose size={16} aria-hidden="true" />
            ) : (
              <PanelLeftOpen size={16} aria-hidden="true" />
            )}
          </button>
          <div className="brand-mark" aria-hidden="true">
            <span className="dot dot-red" />
            <span className="dot dot-teal" />
            <span className="dot dot-slate" />
          </div>
          <span className="brand-title">spotter</span>
          <span className="brand-divider" aria-hidden="true" />
          <span className="brand-subtitle">Weather-Aware Truck Routing</span>
        </div>

        <div className="topbar-right">
          {loading && (
            <span className="topbar-loading">
              <Loader2 size={13} className="spin" aria-hidden="true" />
              Updating...
            </span>
          )}
          <div className="scenario-switch" role="group" aria-label="Weather mode">
            <button
              type="button"
              disabled={loading}
              aria-pressed={scenario === 'live'}
              className={`scenario-btn ${scenario === 'live' ? 'is-active' : ''}`}
              onClick={() => {
                setScenario('live');
                if (analysis) runAnalysis('live');
              }}
              title="Use live Open-Meteo 48-hour forecast"
            >
              <Radio size={12} aria-hidden="true" />
              Live Forecast
            </button>
            <button
              type="button"
              disabled={loading}
              aria-pressed={scenario === 'storm_demo'}
              className={`scenario-btn ${
                scenario === 'storm_demo' ? 'is-active is-storm' : ''
              }`}
              onClick={() => {
                setScenario('storm_demo');
                if (analysis) runAnalysis('storm_demo');
              }}
              title="Overlay a deterministic storm cell to test Severe/No-Travel load rules"
            >
              <CloudLightning size={12} aria-hidden="true" />
              Storm Demo
            </button>
          </div>

          <button
            type="button"
            className="rules-btn"
            onClick={() => setShowTour(true)}
          >
            <Sparkles size={14} aria-hidden="true" />
            Tour
          </button>

          <button
            ref={rulesBtnRef}
            type="button"
            className="rules-btn"
            onClick={() => setShowRulesModal(true)}
          >
            <Info size={14} aria-hidden="true" />
            Risk &amp; Load Rules
          </button>
        </div>
      </header>

      <div className={`app-shell ${drawerOpen ? '' : 'is-drawer-collapsed'}`}>
        <aside className="sidebar" aria-hidden={!drawerOpen}>
          {analysis && (
            <div className="rail-tabs" role="tablist" aria-label="Dispatch views">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'plan'}
                className={`rail-tab ${activeTab === 'plan' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('plan')}
              >
                <SlidersHorizontal size={13} aria-hidden="true" />
                Trip &amp; Load
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'routes'}
                className={`rail-tab ${activeTab === 'routes' ? 'is-active' : ''}`}
                onClick={() => setActiveTab('routes')}
              >
                <Truck size={13} aria-hidden="true" />
                Routes ({analysis.routes.length})
              </button>
            </div>
          )}

          {error && (
            <div className="error-banner" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span className="error-text">{error}</span>
              <button
                type="button"
                className="retry-btn"
                onClick={() => runAnalysis(scenario)}
                disabled={loading}
              >
                <RotateCcw size={12} aria-hidden="true" />
                Retry
              </button>
            </div>
          )}

          {(!analysis || activeTab === 'plan') && (
            <form className="planner-form" onSubmit={handleAnalyze}>
              <div className="presets-row">
                {PRESETS.map((p) => {
                  const isActive =
                    originText.trim().toLowerCase() === p.origin.toLowerCase() &&
                    destinationText.trim().toLowerCase() ===
                      p.destination.toLowerCase();
                  return (
                    <button
                      key={p.label}
                      type="button"
                      className={`preset-chip ${isActive ? 'is-active' : ''}`}
                      onClick={() => {
                        setOriginText(p.origin);
                        setDestinationText(p.destination);
                        setOriginLoc(null);
                        setDestinationLoc(null);
                      }}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div className="locations-stack">
                <LocationInput
                  label="Origin"
                  placeholder="City, state or lat, lon"
                  value={originText}
                  onChangeText={(txt) => {
                    setOriginText(txt);
                    setOriginLoc(null);
                  }}
                  onSelectLocation={setOriginLoc}
                  accentColor="#2dd4bf"
                />

                <div className="swap-row">
                  <button
                    type="button"
                    className="swap-btn"
                    onClick={swapLocations}
                    title="Swap origin and destination"
                    aria-label="Swap origin and destination"
                  >
                    <ArrowUpDown size={13} aria-hidden="true" />
                    Swap
                  </button>
                </div>

                <LocationInput
                  label="Destination"
                  placeholder="City, state or lat, lon"
                  value={destinationText}
                  onChangeText={(txt) => {
                    setDestinationText(txt);
                    setDestinationLoc(null);
                  }}
                  onSelectLocation={setDestinationLoc}
                  accentColor="#f97316"
                />
              </div>

              <div className="form-row-2">
                <div className="field-group">
                  <label className="field-label" htmlFor="departure-input">
                    <Calendar size={12} aria-hidden="true" /> Departure
                  </label>
                  <input
                    id="departure-input"
                    type="datetime-local"
                    value={departure}
                    onChange={(e) => setDeparture(e.target.value)}
                    className="text-input compact"
                    required
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="weight-input">
                    <Weight size={12} aria-hidden="true" /> Load Weight (lb)
                  </label>
                  <input
                    id="weight-input"
                    type="number"
                    min={0}
                    max={120000}
                    step={500}
                    value={Number.isNaN(loadWeight) ? '' : loadWeight}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLoadWeight(val === '' ? 0 : Number(val));
                    }}
                    className="text-input compact mono"
                    required
                  />
                </div>
              </div>

              {departureWarning && (
                <div className="field-warning">{departureWarning}</div>
              )}

              <div className="departure-presets" role="group" aria-label="Quick departure time">
                {[
                  { label: 'Now', addHours: 0 },
                  { label: '+2h', addHours: 2 },
                  { label: '+6h', addHours: 6 },
                  { label: 'Tmrw 6 AM', tomorrow6am: true },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    className="mini-chip"
                    onClick={() => {
                      const d = new Date();
                      if (opt.tomorrow6am) {
                        d.setDate(d.getDate() + 1);
                        d.setHours(6, 0, 0, 0);
                      } else {
                        d.setHours(d.getHours() + (opt.addHours ?? 0));
                      }
                      setDeparture(toLocalDatetimeInputValue(d));
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="weight-presets">
                {[25000, 35000, 45000].map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={loadWeight === w}
                    className={`mini-chip ${loadWeight === w ? 'is-active' : ''}`}
                    onClick={() => setLoadWeight(w)}
                  >
                    {(w / 1000).toFixed(0)}k lb
                  </button>
                ))}
                <span className="weight-hint">
                  {loadWeight > 40000
                    ? 'Strict: ≥35 mph = Severe, ≥45 mph = No Travel'
                    : loadWeight > 30000
                    ? 'Moderate: ≥45 mph = No Travel'
                    : 'Standard: ≥55 mph = No Travel'}
                </span>
              </div>

              <div className="field-group">
                <span className="field-label">
                  <Compass size={12} aria-hidden="true" /> Weather Sample Interval
                </span>
                <div className="segmented-control" role="group" aria-label="Sample interval">
                  {([10, 25, 50] as const).map((miles) => (
                    <button
                      key={miles}
                      type="button"
                      aria-pressed={intervalMiles === miles}
                      className={`seg-btn ${intervalMiles === miles ? 'is-active' : ''}`}
                      onClick={() => setIntervalMiles(miles)}
                    >
                      Every {miles} mi
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">
                  Driving Schedule (DOT Hours of Service)
                </span>
                <div
                  className="segmented-control seg-2"
                  role="group"
                  aria-label="Driving schedule"
                >
                  <button
                    type="button"
                    aria-pressed={!hosBreaks}
                    className={`seg-btn ${!hosBreaks ? 'is-active' : ''}`}
                    onClick={() => setHosBreaks(false)}
                  >
                    Continuous
                  </button>
                  <button
                    type="button"
                    aria-pressed={hosBreaks}
                    className={`seg-btn ${hosBreaks ? 'is-active' : ''}`}
                    onClick={() => setHosBreaks(true)}
                    title="Inserts 30m break after 8h driving and 10h sleeper rest after 11h driving"
                  >
                    DOT HOS (11h/10h)
                  </button>
                </div>
              </div>

              <button type="submit" className="submit-btn" disabled={loading}>
                {loading ? (
                  <>
                    <Loader2 size={16} className="spin" aria-hidden="true" />
                    Analyzing 3 Routes &amp; 48h Weather...
                  </>
                ) : (
                  <>
                    <Truck size={16} aria-hidden="true" />
                    Analyze 3 Routes
                    <ChevronRight size={15} aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          )}

          {analysis && activeTab === 'routes' && (
            <section className="results-section">
              {analysis.scenario === 'storm_demo' && (
                <div className="demo-warning-banner" role="status">
                  <CloudLightning size={15} aria-hidden="true" />
                  <div>
                    <strong>Simulated Storm Demo</strong>
                    <span>Synthetic storm cell active — not live weather</span>
                  </div>
                </div>
              )}

              <div className="why-recommended">
                <ShieldCheck
                  size={16}
                  className="why-icon"
                  aria-hidden="true"
                />
                <div className="why-body">
                  <div className="why-title">
                    Route 1 Recommended · {analysis.load_weight_lb.toLocaleString()} lb ·{' '}
                    {analysis.interval_miles} mi grid
                  </div>
                  <div className="why-desc">{analysis.recommendation_reason}</div>
                </div>
                <button
                  type="button"
                  className="copy-brief-btn"
                  onClick={copyDispatchBrief}
                  title="Copy dispatch summary (Shortcuts: 1/2/3 routes, Space play/pause)"
                >
                  {copiedBrief ? (
                    <>
                      <Check size={12} aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy size={12} aria-hidden="true" />
                      Brief
                    </>
                  )}
                </button>
              </div>

              <div className="routes-list">
                {analysis.routes.map((route) => (
                  <RouteCard
                    key={route.id}
                    route={route}
                    selected={route.id === activeRoute?.id}
                    onSelect={() => {
                      setSelectedRouteId(route.id);
                      setFocusedCheckpoint(null);
                    }}
                    onHover={(isHover) =>
                      setHoveredRouteId(isHover ? route.id : null)
                    }
                  />
                ))}
              </div>

              {activeRoute && (
                <div className="checkpoints-panel">
                  <div className="section-header">
                    <h3>
                      Route {activeRoute.rank} Checkpoints (
                      {filteredCheckpoints.length}/{activeRoute.checkpoints.length})
                    </h3>
                    <span className="section-meta">Select row or pin to fly</span>
                  </div>

                  <div className="cp-filter-row" role="group" aria-label="Filter checkpoints">
                    <button
                      type="button"
                      aria-pressed={cpFilter === 'all'}
                      className={`cp-filter-btn ${cpFilter === 'all' ? 'is-active' : ''}`}
                      onClick={() => setCpFilter('all')}
                    >
                      All ({activeRoute.checkpoints.length})
                    </button>
                    <button
                      type="button"
                      aria-pressed={cpFilter === 'hazards'}
                      className={`cp-filter-btn ${cpFilter === 'hazards' ? 'is-active' : ''}`}
                      onClick={() => setCpFilter('hazards')}
                    >
                      Hazards ({hazardCount})
                    </button>
                    {hosCount > 0 && (
                      <button
                        type="button"
                        aria-pressed={cpFilter === 'hos'}
                        className={`cp-filter-btn ${cpFilter === 'hos' ? 'is-active' : ''}`}
                        onClick={() => setCpFilter('hos')}
                      >
                        HOS ({hosCount})
                      </button>
                    )}
                  </div>

                  <div className="checkpoints-list">
                    {filteredCheckpoints.length === 0 ? (
                      <div className="cp-empty-state">
                        No {cpFilter === 'hazards' ? 'hazardous' : 'HOS'} checkpoints
                        on Route {activeRoute.rank}.
                      </div>
                    ) : (
                      filteredCheckpoints.map((cp) => {
                        const meta = RISK_META[cp.risk_level];
                        const isFocused = focusedCheckpoint?.cp.index === cp.index;
                        return (
                          <button
                            key={cp.index}
                            type="button"
                            onClick={() =>
                              setFocusedCheckpoint((prev) => ({
                                cp,
                                seq: (prev?.seq ?? 0) + 1,
                              }))
                            }
                            aria-current={isFocused ? 'location' : undefined}
                            className={`cp-row ${isFocused ? 'is-focused' : ''}`}
                          >
                            <div className="cp-row-left">
                              <span
                                className="cp-dot"
                                style={{ backgroundColor: meta.color }}
                                aria-hidden="true"
                              />
                              <div>
                                <div className="cp-row-mile">
                                  Mile {cp.mile_marker}
                                </div>
                                <div className="cp-row-eta">
                                  {formatEta(cp.eta)}
                                </div>
                              </div>
                            </div>
                            <div className="cp-row-right">
                              <span className="cp-row-wx">
                                {cp.weather.wind_mph} mph · {cp.weather.rain_in_hr}″R ·{' '}
                                {cp.weather.snow_in_hr}″S
                              </span>
                              <div className="cp-badges-row">
                                {cp.weather.ice_advisory && (
                                  <span className="cp-tag-pill is-ice">Ice</span>
                                )}
                                {cp.hos_note && (
                                  <span className="cp-tag-pill is-hos">HOS</span>
                                )}
                                <span
                                  className="cp-row-badge"
                                  style={{
                                    color: meta.textColor,
                                    backgroundColor: meta.bg,
                                  }}
                                >
                                  {cp.risk_level}
                                </span>
                              </div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </aside>

        <main className="map-stage">
          <MapView
            analysis={analysis}
            selectedRouteId={activeRoute?.id ?? null}
            hoveredRouteId={hoveredRouteId}
            focusedCheckpoint={focusedCheckpoint}
            onSelectRoute={(id) => {
              setSelectedRouteId(id);
              setFocusedCheckpoint(null);
            }}
            forecastHour={forecastHour}
            showHeatmap={showHeatmap}
            heatmapMetric={heatmapMetric}
            drawerOpen={drawerOpen}
          />

          {!drawerOpen && (
            <button
              type="button"
              className="floating-drawer-open-btn"
              onClick={() => setDrawerOpen(true)}
            >
              <PanelLeftOpen size={14} aria-hidden="true" />
              Dispatch Panel
            </button>
          )}

          <div className="map-legend">
            {(['Low', 'Moderate', 'High', 'Severe', 'No Travel'] as const).map(
              (lvl) => (
                <div key={lvl} className="legend-item">
                  <span
                    className="legend-swatch"
                    style={{ backgroundColor: RISK_META[lvl].color }}
                    aria-hidden="true"
                  />
                  <span>{lvl}</span>
                </div>
              )
            )}
          </div>

          {!analysis && !loading && (
            <div className="empty-map-callout">
              <Truck size={20} className="callout-icon" aria-hidden="true" />
              <div className="callout-copy">
                <strong>Ready to dispatch</strong>
                <p>
                  Select an origin, destination, departure time, and load weight
                  to compare 3 weather-scored truck routes.
                </p>
              </div>
              <button
                type="button"
                className="callout-tour-btn"
                onClick={() => setShowTour(true)}
              >
                <Sparkles size={13} aria-hidden="true" />
                30s Tour
              </button>
            </div>
          )}

          {analysis && (
            <ForecastSlider
              departureIso={analysis.heatmap.departure_iso}
              hourOffset={forecastHour}
              onChangeHour={(h) => {
                setPlaying(false);
                setForecastHour(h);
              }}
              playing={playing}
              onTogglePlay={() => setPlaying((p) => !p)}
              showHeatmap={showHeatmap}
              onToggleHeatmap={() => setShowHeatmap((s) => !s)}
              heatmapMetric={heatmapMetric}
              onChangeMetric={setHeatmapMetric}
              summaryByHour={analysis.heatmap.summary_by_hour}
            />
          )}
        </main>
      </div>

      <ProductTour open={showTour} onClose={() => setShowTour(false)} />

      {showRulesModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rules-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeRulesModal();
          }}
        >
          <div className="rules-modal">
            <div className="modal-header">
              <h2 id="rules-modal-title">Weather Risk &amp; Load Weight Rules</h2>
              <button
                ref={modalCloseBtnRef}
                type="button"
                className="modal-close"
                onClick={closeRulesModal}
                aria-label="Close rules dialog"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <table className="rules-table">
              <thead>
                <tr>
                  <th>Condition</th>
                  <th>Low (0)</th>
                  <th>Moderate (1)</th>
                  <th>High (2)</th>
                  <th>Severe (3)</th>
                  <th>No Travel (4)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Wind</td>
                  <td>&lt;25 mph</td>
                  <td>25–34</td>
                  <td>35–44</td>
                  <td>45–54</td>
                  <td>≥55 mph</td>
                </tr>
                <tr>
                  <td>Rain</td>
                  <td>&lt;0.10 in/hr</td>
                  <td>0.10–0.25</td>
                  <td>0.25–0.50</td>
                  <td>0.50–1.00</td>
                  <td>&gt;1.00</td>
                </tr>
                <tr>
                  <td>Snow</td>
                  <td>&lt;0.5 in/hr</td>
                  <td>0.5–1.0</td>
                  <td>1.0–2.0</td>
                  <td>2.0–3.0</td>
                  <td>&gt;3.0</td>
                </tr>
              </tbody>
            </table>
            <div className="modal-rules-list">
              <h3>Load Weight Overrides &amp; Advisories</h3>
              <ul>
                <li>≥55 mph wind → <strong>No Travel</strong> for any load</li>
                <li>45–54 mph wind + &gt;30,000 lb → <strong>No Travel</strong></li>
                <li>35–44 mph wind + &gt;40,000 lb → <strong>Severe</strong></li>
                <li>
                  <strong>Black-Ice Advisory:</strong> Flagged when surface temp ≤32°F
                  with active rain/snow.
                </li>
                <li>
                  <strong>DOT HOS (11h/10h):</strong> Inserts FMCSA 30m break at 8h
                  driving and 10h sleeper rest at 11h driving, shifting downstream ETAs.
                </li>
              </ul>
              <p className="modal-rank-note">
                <strong>Recommendation order:</strong> (1) Fewest Severe/No-Travel miles →
                (2) Fewest High miles → (3) Lowest average risk (0–4 scale) → (4) Shortest
                travel time.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
