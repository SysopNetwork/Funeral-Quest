// 26.11.25.1 09:41PM
import { describe, expect, it } from 'vitest';
import { isMaintDue, maintPeriod, nextMaintRun } from '../../SRC/server/maint/schedule.js';

const CHI = 'America/Chicago';
const at = (iso: string): Date => new Date(iso);

describe('maintPeriod', () => {
  it('midnight Chicago: 23:59 belongs to today, 00:00 starts tomorrow', () => {
    const s = { timeOfDay: '00:00', timeZone: CHI };
    // 2026-11-25 23:59 CST = 05:59Z on the 26th
    expect(maintPeriod(at('2026-11-26T05:59:00Z'), s)).toBe('2026-11-25');
    expect(maintPeriod(at('2026-11-26T06:00:00Z'), s)).toBe('2026-11-26');
  });
  it('a 04:00 cleanup time: 03:59 still belongs to the previous day', () => {
    const s = { timeOfDay: '04:00', timeZone: CHI };
    expect(maintPeriod(at('2026-11-26T09:59:00Z'), s)).toBe('2026-11-25'); // 03:59 CST
    expect(maintPeriod(at('2026-11-26T10:00:00Z'), s)).toBe('2026-11-26'); // 04:00 CST
  });
  it('the same instant can be a different period in another zone', () => {
    const instant = at('2026-11-26T03:00:00Z');
    expect(maintPeriod(instant, { timeOfDay: '00:00', timeZone: 'UTC' })).toBe('2026-11-26');
    expect(maintPeriod(instant, { timeOfDay: '00:00', timeZone: CHI })).toBe('2026-11-25');
  });
});

describe('isMaintDue', () => {
  const s = { timeOfDay: '00:00', timeZone: CHI };
  it('due when never run', () => {
    expect(isMaintDue(at('2026-11-26T12:00:00Z'), null, s)).toBe(true);
  });
  it('not due twice in one period', () => {
    expect(isMaintDue(at('2026-11-26T20:00:00Z'), at('2026-11-26T06:00:05Z'), s)).toBe(false);
  });
  it('after several days of downtime it is due (once - the caller runs it once, as the original did)', () => {
    expect(isMaintDue(at('2026-11-30T12:00:00Z'), at('2026-11-26T06:00:05Z'), s)).toBe(true);
  });
});

describe('daylight saving time', () => {
  it('fall back: a repeated 01:30 does not trigger a second maintenance', () => {
    // 2026-11-01: Chicago repeats 01:00-02:00. First 01:30 CDT = 06:30Z, second 01:30 CST = 07:30Z.
    const s = { timeOfDay: '01:30', timeZone: CHI };
    const firstRun = at('2026-11-01T06:30:10Z');
    expect(maintPeriod(firstRun, s)).toBe('2026-11-01');
    expect(isMaintDue(at('2026-11-01T07:30:10Z'), firstRun, s)).toBe(false);
  });
  it('spring forward: a skipped 02:30 still runs, at 03:00 local', () => {
    // 2026-03-08: Chicago jumps 02:00 CST → 03:00 CDT (08:00Z). 01:59 CST = 07:59Z.
    const s = { timeOfDay: '02:30', timeZone: CHI };
    expect(maintPeriod(at('2026-03-08T07:59:00Z'), s)).toBe('2026-03-07');
    expect(maintPeriod(at('2026-03-08T08:00:00Z'), s)).toBe('2026-03-08');
    expect(nextMaintRun(at('2026-03-08T07:00:00Z'), s).toISOString()).toBe('2026-03-08T08:00:00.000Z');
  });
});

describe('nextMaintRun', () => {
  it('finds the next local midnight', () => {
    const s = { timeOfDay: '00:00', timeZone: CHI };
    expect(nextMaintRun(at('2026-11-25T21:00:00Z'), s).toISOString()).toBe('2026-11-26T06:00:00.000Z');
  });
});
