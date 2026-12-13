import type { RiskLevel } from '../types';

export const RISK_META: Record<
  RiskLevel,
  {
    color: string;
    textColor: string;
    bg: string;
    border: string;
    label: string;
    score: number;
  }
> = {
  Low: {
    color: '#10b981',
    textColor: '#6ee7b7',
    bg: 'rgba(16, 185, 129, 0.14)',
    border: 'rgba(16, 185, 129, 0.38)',
    label: 'Low',
    score: 0,
  },
  Moderate: {
    color: '#f59e0b',
    textColor: '#fcd34d',
    bg: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(245, 158, 11, 0.38)',
    label: 'Moderate',
    score: 1,
  },
  High: {
    color: '#f97316',
    textColor: '#fdba74',
    bg: 'rgba(249, 115, 22, 0.16)',
    border: 'rgba(249, 115, 22, 0.42)',
    label: 'High',
    score: 2,
  },
  Severe: {
    color: '#ef4444',
    textColor: '#fca5a5',
    bg: 'rgba(239, 68, 68, 0.18)',
    border: 'rgba(239, 68, 68, 0.45)',
    label: 'Severe',
    score: 3,
  },
  'No Travel': {
    color: '#f43f5e',
    textColor: '#fda4af',
    bg: 'rgba(190, 18, 60, 0.28)',
    border: 'rgba(251, 113, 133, 0.55)',
    label: 'No Travel',
    score: 4,
  },
};

export function formatDuration(seconds: number): string {
  const totalMins = Math.round(seconds / 60);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${mins.toString().padStart(2, '0')}m`;
}

export function formatEta(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function toLocalDatetimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
