import { useState } from 'react';
import {
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
} from '@mui/material';
import {
  X,
  ChevronRight,
  ChevronLeft,
  Compass,
  CloudLightning,
  ShieldCheck,
  MapPin,
  Play,
} from 'lucide-react';

interface ProductTourProps {
  open: boolean;
  onClose: () => void;
}

const TOUR_STEPS = [
  {
    icon: Compass,
    title: '1. Enter Trip, Load Weight & Schedule',
    summary:
      'Set your Origin, Destination, Departure time, Load Weight (lb), and weather sampling interval (10, 25, or 50 miles).',
    details: [
      'Heavier trucks are more vulnerable to crosswinds: >30,000 lb triggers No Travel at 45–54 mph wind; >40,000 lb escalates 35–44 mph wind to Severe.',
      'Enable DOT HOS (11h/10h) to automatically insert FMCSA 30-min and 10-hour rest breaks so downstream ETAs match real legal arrival times.',
    ],
  },
  {
    icon: CloudLightning,
    title: '2. Live Forecast vs. Storm Demo',
    summary:
      'Use Live Forecast for real-time Open-Meteo weather, or switch to Storm Demo to test how the engine handles a severe storm.',
    details: [
      'On calm days, all 3 routes may show Low risk. Storm Demo overlays a moving storm cell (~49 mph wind, heavy snow) so you can watch the ranker protect the truck.',
    ],
  },
  {
    icon: ShieldCheck,
    title: '3. Strict 4-Tier Route Recommendation',
    summary:
      'Routes are never ranked by speed alone. Route 1 wins using a strict safety-first hierarchy:',
    details: [
      '1) Fewest Severe / No-Travel miles → 2) Fewest High-risk miles → 3) Lowest average risk (0–4) → 4) Shortest travel time.',
      'Use the Brief button to copy a dispatch-ready summary, or press keys 1 / 2 / 3 to switch routes.',
    ],
  },
  {
    icon: MapPin,
    title: '4. Inspect Checkpoints & Satellite Terrain',
    summary:
      'Every dot along the route is sampled at your chosen mile interval using the truck’s exact arrival ETA—not departure time.',
    details: [
      'Filter checkpoints by All, Hazards, or HOS, and click any row or map pin to smoothly fly the camera and inspect Wind, Gusts, Rain, Snow, and Black-Ice advisories.',
      'Toggle Map | Satellite in the top-right to inspect mountain passes and terrain.',
    ],
  },
  {
    icon: Play,
    title: '5. 0–48h Corridor Forecast & Live Truck Blip',
    summary:
      'Press Play (or Spacebar) at the bottom dock to animate weather across the next 48 hours at 60fps.',
    details: [
      'Switch the heatmap between Overall Risk, Wind (mph), and Precip (in/hr).',
      'Watch the white/teal truck blip glide along the highway at its real ETA position to see whether your truck outruns or intersects a storm.',
    ],
  },
];

export function ProductTour({ open, onClose }: ProductTourProps) {
  const [stepIndex, setStepIndex] = useState(0);

  const step = TOUR_STEPS[stepIndex];
  const Icon = step.icon;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      aria-labelledby="tour-modal-title"
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          pb: 1,
        }}
      >
        <div className="tour-badge-row">
          <Chip
            size="small"
            label={`Step ${stepIndex + 1} of ${TOUR_STEPS.length}`}
            sx={{
              bgcolor: 'rgba(45, 212, 191, 0.14)',
              color: '#2dd4bf',
              fontWeight: 600,
            }}
          />
          <span className="tour-brand-tag">Quick Walkthrough</span>
        </div>
        <IconButton size="small" onClick={onClose} aria-label="Close walkthrough">
          <X size={16} aria-hidden="true" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ pt: 1 }}>
        <div className="tour-body">
          <div className="tour-icon-wrap" aria-hidden="true">
            <Icon size={22} />
          </div>
          <h2 id="tour-modal-title" className="tour-title">
            {step.title}
          </h2>
          <p className="tour-summary">{step.summary}</p>
          <ul className="tour-details">
            {step.details.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      </DialogContent>

      <DialogActions
        sx={{
          px: 3,
          py: 2,
          borderTop: '1px solid #223040',
          justifyContent: 'space-between',
        }}
      >
        <div className="tour-dots" aria-hidden="true">
          {TOUR_STEPS.map((_, idx) => (
            <span
              key={idx}
              className={`tour-dot ${idx === stepIndex ? 'is-active' : ''}`}
            />
          ))}
        </div>

        <div className="tour-actions">
          {stepIndex > 0 && (
            <Button
              variant="outlined"
              size="small"
              onClick={() => setStepIndex((i) => i - 1)}
              startIcon={<ChevronLeft size={14} aria-hidden="true" />}
              sx={{ borderColor: '#223040', color: '#cbd5e1' }}
            >
              Back
            </Button>
          )}
          {!isLast ? (
            <Button
              variant="contained"
              size="small"
              onClick={() => setStepIndex((i) => i + 1)}
              endIcon={<ChevronRight size={14} aria-hidden="true" />}
            >
              Next
            </Button>
          ) : (
            <Button
              variant="contained"
              size="small"
              onClick={() => {
                setStepIndex(0);
                onClose();
              }}
            >
              Start Dispatching
            </Button>
          )}
        </div>
      </DialogActions>
    </Dialog>
  );
}
