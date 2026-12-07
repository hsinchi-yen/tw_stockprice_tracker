import { describe, expect, it } from 'vitest';
import {
  changeBand,
  changeDir,
  clampNote,
  dayRangeMarker,
  isAnomaly,
  turnoverBand,
} from './boardMetrics';

describe('change bands', () => {
  it('splits absolute change into four bands', () => {
    expect(changeBand(0.4)).toBe(0);
    expect(changeBand(-0.99)).toBe(0);
    expect(changeBand(1)).toBe(1);
    expect(changeBand(-2.5)).toBe(1);
    expect(changeBand(3)).toBe(2);
    expect(changeBand(-6.9)).toBe(2);
    expect(changeBand(7)).toBe(3);
    expect(changeBand(-10)).toBe(3);
  });

  it('keeps Taiwan direction: positive up, negative down', () => {
    expect(changeDir(0.01)).toBe('up');
    expect(changeDir(-0.01)).toBe('down');
    expect(changeDir(0)).toBe('flat');
  });
});

describe('turnover bands', () => {
  it('splits turnover and treats a missing ratio as unknown', () => {
    expect(turnoverBand(null)).toBeNull();
    expect(turnoverBand(0.2)).toBe(0);
    expect(turnoverBand(1)).toBe(1);
    expect(turnoverBand(2.9)).toBe(1);
    expect(turnoverBand(3)).toBe(2);
    expect(turnoverBand(4.9)).toBe(2);
    expect(turnoverBand(5)).toBe(3);
  });
});

describe('isAnomaly', () => {
  it('includes large moves, turnover, and breach or volume-spike alerts', () => {
    expect(isAnomaly(2.99, 1, 'normal')).toBe(false);
    expect(isAnomaly(3, 0, 'normal')).toBe(true);
    expect(isAnomaly(-3, null, 'normal')).toBe(true);
    expect(isAnomaly(0, 2.99, 'normal')).toBe(false);
    expect(isAnomaly(0, 3, 'normal')).toBe(true);
    expect(isAnomaly(0, 0, 'breached-buy')).toBe(true);
    expect(isAnomaly(0, 0, 'breached-sell')).toBe(true);
    expect(isAnomaly(0, 0, 'volume-spike')).toBe(true);
    expect(isAnomaly(0.2, 0.2, 'nearing-buy')).toBe(false);
  });
});

describe('day range and notes', () => {
  it('places price inside the day range and skips a flat or missing range', () => {
    expect(dayRangeMarker(100, 90, 110)).toBeCloseTo(0.5);
    expect(dayRangeMarker(90, 90, 110)).toBe(0);
    expect(dayRangeMarker(110, 90, 110)).toBe(1);
    expect(dayRangeMarker(80, 90, 110)).toBe(0);
    expect(dayRangeMarker(130, 90, 110)).toBe(1);
    expect(dayRangeMarker(100, 100, 100)).toBeNull();
    expect(dayRangeMarker(100, null, 110)).toBeNull();
  });

  it('trims notes and caps them at 80 characters', () => {
    expect(clampNote('   ')).toBeNull();
    expect(clampNote('  AI 伺服器  ')).toBe('AI 伺服器');
    expect(clampNote('x'.repeat(90))?.length).toBe(80);
  });
});
