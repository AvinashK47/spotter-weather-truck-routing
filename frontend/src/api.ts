import type { AnalyzeResponse, GeoLocation, WeatherScenario } from './types';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function searchLocations(
  query: string,
  signal?: AbortSignal
): Promise<GeoLocation[]> {
  if (query.trim().length < 2) return [];
  const res = await fetch(
    `${API_BASE}/api/geocode/?q=${encodeURIComponent(query.trim())}`,
    { signal }
  );
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Location search failed (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return (data?.results as GeoLocation[] | undefined) ?? [];
}

export async function analyzeRoutes(
  payload: {
    origin: GeoLocation | string;
    destination: GeoLocation | string;
    departure: string;
    load_weight_lb: number;
    interval_miles: 10 | 25 | 50;
    scenario?: WeatherScenario;
    hos_breaks?: boolean;
  },
  signal?: AbortSignal
): Promise<AnalyzeResponse> {
  const res = await fetch(`${API_BASE}/api/routes/analyze/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const msg =
      typeof data?.error === 'string'
        ? data.error
        : `Route analysis failed (HTTP ${res.status}). Please retry.`;
    throw new Error(msg);
  }
  if (!data) {
    throw new Error('Empty response received from routing server.');
  }
  return data as unknown as AnalyzeResponse;
}
