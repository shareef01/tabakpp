import { describe, it, expect } from 'vitest';
import { defaultPouchPrice, clampEconomicsInput } from './SettingsScreen';

// F-10: `settings.pouchPrice || 6.50` replaced a deliberately saved 0 with 6.50
// on every load, and the next economics save persisted the 6.50.
describe('defaultPouchPrice', () => {
  it('keeps a saved zero pouch price for a POUCH account (reload + resave stays 0)', () => {
    expect(defaultPouchPrice({ purchaseType: 'POUCH', pouchPrice: 0 })).toBe(0);
  });
  it('keeps any saved POUCH price', () => {
    expect(defaultPouchPrice({ purchaseType: 'POUCH', pouchPrice: 9.2 })).toBe(9.2);
  });
  it('suggests 6.50 only when POUCH economics were never saved', () => {
    // A PACK save writes pouchPrice: 0 — that is "not configured", not a price.
    expect(defaultPouchPrice({ purchaseType: 'PACK', pouchPrice: 0 })).toBe(6.5);
    expect(defaultPouchPrice({ purchaseType: 'POUCH' })).toBe(6.5);
    expect(defaultPouchPrice(undefined)).toBe(6.5);
  });
});

// TABAK-009 parity: web economics input must clamp to Firestore security rule bounds.
describe('clampEconomicsInput', () => {
  it('clamps pouchPrice and estimatedYield to 10000 and unitPrice to 1000', () => {
    const out = clampEconomicsInput({
      ecoMode: 'POUCH',
      pouchPrice: '50000',
      estimatedYield: '1',
    });
    expect(out.purchaseType).toBe('POUCH');
    expect(out.pouchPrice).toBe(10000);
    expect(out.estimatedYield).toBe(1);
    expect(out.unitPrice).toBe(1000);

    const hugeYield = clampEconomicsInput({
      ecoMode: 'POUCH',
      pouchPrice: '12,50',
      estimatedYield: '99999',
    });
    expect(hugeYield.pouchPrice).toBe(12.5);
    expect(hugeYield.estimatedYield).toBe(10000);
    expect(hugeYield.unitPrice).toBeCloseTo(0.00125, 6);
  });

  it('clamps PACK unitsPerPack to 1..1000 and unitPrice to 0..1000', () => {
    const out = clampEconomicsInput({
      ecoMode: 'PACK',
      packPrice: '99999',
      packQty: '0',
    });
    expect(out.purchaseType).toBe('PACK');
    expect(out.unitsPerPack).toBe(1);
    expect(out.unitPrice).toBe(1000);
  });

  it('never divides by zero or produces NaN on invalid input', () => {
    const out = clampEconomicsInput({
      ecoMode: 'POUCH',
      pouchPrice: '-5',
      estimatedYield: '0',
    });
    expect(out.pouchPrice).toBe(0);
    expect(out.estimatedYield).toBe(1);
    expect(out.unitPrice).toBe(0);
  });
});
