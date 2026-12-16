// 26.11.25.2 09:56PM
import { describe, expect, it } from 'vitest';
import { defaultSettings, getSettingDef, SETTINGS, validateSetting, validateSettingsSet } from '../../SRC/shared/settings.js';

describe('settings registry', () => {
  it('has unique keys', () => {
    const keys = SETTINGS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('every default passes its own validation', () => {
    for (const s of SETTINGS) {
      const r = validateSetting(s.key, s.default);
      expect(r, s.key).toEqual({ ok: true, value: s.default });
    }
  });
  it('the default set passes cross-field validation', () => {
    expect(validateSettingsSet(defaultSettings())).toEqual([]);
  });
  it('every setting documents its origin and has a label', () => {
    for (const s of SETTINGS) {
      expect(s.label.length, s.key).toBeGreaterThan(0);
      expect(s.source.length, s.key).toBeGreaterThan(0);
    }
  });

  it('defaults reproduce the original game', () => {
    const d = defaultSettings();
    expect(d['turns.perDay']).toBe(15);
    expect(d['events.normalOdds']).toBe(0.08);
    expect(d['events.riskOdds']).toBe(0.08);
    expect(d['events.scriptOdds']).toBe(0.05);
    expect(d['negotiation.priceWood']).toBe(800);
    expect(d['negotiation.priceSilver']).toBe(2600);
    expect(d['negotiation.priceGold']).toBe(5300);
    expect(d['parlors.visitsPerDay']).toBe(2);
    expect(d['yangs.deliveriesPerDay']).toBe(1);
    expect(d['maint.timeOfDay']).toBe('00:00');
    // Shipped behavior (no penalty) by default; Seth's stricter rule is an option.
    expect(d['parlors.disconnectLosesBattle']).toBe(false);
  });

  it('rejects out-of-range, wrong-type and unknown values', () => {
    expect(validateSetting('turns.perDay', 0).ok).toBe(false);
    expect(validateSetting('turns.perDay', 2.5).ok).toBe(false);
    expect(validateSetting('turns.perDay', '15').ok).toBe(false);
    expect(validateSetting('nope.nope', 1).ok).toBe(false);
  });
  it('validates times and time zones', () => {
    expect(validateSetting('maint.timeOfDay', '23:30').ok).toBe(true);
    expect(validateSetting('maint.timeOfDay', '24:00').ok).toBe(false);
    expect(validateSetting('maint.timeOfDay', '7:00').ok).toBe(false);
    expect(validateSetting('maint.timeZone', 'America/Chicago').ok).toBe(true);
    expect(validateSetting('maint.timeZone', 'Mars/Olympus_Mons').ok).toBe(false);
  });
  it('catches contradictory pairs', () => {
    const v = { ...defaultSettings(), 'negotiation.walkoutBpMin': 20 };
    expect(validateSettingsSet(v)).toContain(
      `${getSettingDef('negotiation.walkoutBpMin')!.label} cannot be greater than ${getSettingDef('negotiation.walkoutBpMax')!.label}.`);
  });
});
