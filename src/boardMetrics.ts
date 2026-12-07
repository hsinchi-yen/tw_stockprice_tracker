export type ChangeDir = 'up' | 'down' | 'flat';
export type Band = 0 | 1 | 2 | 3;

export const ANOMALY_CHANGE_PCT = 3;
export const ANOMALY_TURNOVER_PCT = 3;
export const NOTE_MAX = 80;

const ANOMALY_STATUSES = new Set(['breached-buy', 'breached-sell', 'volume-spike']);

export function changeDir(changePercent: number): ChangeDir {
  if (changePercent > 0) return 'up';
  if (changePercent < 0) return 'down';
  return 'flat';
}

/** |Δ| bands: <1% → 0, 1–3% → 1, 3–7% → 2, ≥7% → 3 */
export function changeBand(changePercent: number): Band {
  const abs = Math.abs(changePercent);
  if (abs >= 7) return 3;
  if (abs >= 3) return 2;
  if (abs >= 1) return 1;
  return 0;
}

/** Turnover bands: <1% → 0, 1–3% → 1, 3–5% → 2, ≥5% → 3. Null when unknown. */
export function turnoverBand(volumeRatio: number | null): Band | null {
  if (volumeRatio == null || Number.isNaN(volumeRatio)) return null;
  if (volumeRatio >= 5) return 3;
  if (volumeRatio >= 3) return 2;
  if (volumeRatio >= 1) return 1;
  return 0;
}

export function isAnomaly(
  changePercent: number | null,
  volumeRatio: number | null,
  alertStatus: string,
): boolean {
  if (ANOMALY_STATUSES.has(alertStatus)) return true;
  if (changePercent != null && Math.abs(changePercent) >= ANOMALY_CHANGE_PCT) return true;
  if (volumeRatio != null && volumeRatio >= ANOMALY_TURNOVER_PCT) return true;
  return false;
}

/** 0 = at day low, 1 = at day high. Null when the range cannot be drawn. */
export function dayRangeMarker(
  price: number,
  dayLow: number | null,
  dayHigh: number | null,
): number | null {
  if (dayLow == null || dayHigh == null) return null;
  if (!(dayHigh > dayLow)) return null;
  const t = (price - dayLow) / (dayHigh - dayLow);
  if (Number.isNaN(t)) return null;
  return Math.min(1, Math.max(0, t));
}

export function clampNote(raw: string): string | null {
  const trimmed = raw.trim().slice(0, NOTE_MAX);
  return trimmed.length === 0 ? null : trimmed;
}
