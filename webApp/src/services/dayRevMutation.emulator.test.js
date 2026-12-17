/**
 * IR-03 — revision normalisation/ceiling through ACTUAL repository mutation
 * methods against the real Firestore SDK + emulator + real rules.
 *
 * Each malformed historical `rev` is seeded directly (rules bypassed); the
 * subsequent write is the real `RegistryService.adjustCounter` transaction,
 * which computes `nextDayRev` from the decoded day and must be accepted by
 * firestore.rules (no manual revision supplied by the test).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../firebase', () => ({
  get db() { return holder.db; },
}));
const { RegistryService } = await import('./registryService');

const UID = 'revalice';
const PROFILE = {
  name: '', accent: '#FF5F5F', widgetSize: 'MEDIUM', purchaseType: 'PACK',
  unitPrice: 0.5, pouchPrice: 0, estimatedYield: 0, dayStartHour: 6,
  lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
  smokingUnitsMigrated: true, schemaVersion: 2,
};
const CIG = { name: 'Cigarettes', limit: 10, order: 0, type: 'CIGARETTE', pricePerUnit: 1, isFinanciallyTracked: true, isPrimaryTracked: true };

let env;
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-tabakpp-dayrev',
    firestore: { rules: readFileSync('../firestore.rules', 'utf8') },
  });
  holder.db = env.authenticatedContext(UID).firestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', UID), PROFILE);
    await setDoc(doc(db, 'users', UID, 'configs', 'cig'), CIG);
  });
});
afterAll(async () => { await env?.cleanup(); });

const readDay = async (db, date) => {
  const s = await getDoc(doc(db, 'users', UID, 'days', date));
  return s.exists() ? s.data() : undefined;
};

// [raw historical rev, expected next rev after increment]
const CASES = [
  ['valid 5', 5, 6],
  ['valid 1', 1, 2],
  ['valid MAX-1', 999_999_999, 1_000_000_000],
  ['exactly MAX (wrap)', 1_000_000_000, 1],
  ['missing', undefined, 1],
  ['null', null, 1],
  ['numeric string "10"', '10', 1],
  ['boolean true', true, 1],
  ['fraction 1.5', 1.5, 1],
  ['negative -7', -7, 1],
  ['zero', 0, 1],
  ['above MAX 1000000001', 1_000_000_001, 1],
  ['Int.MAX_VALUE', 2_147_483_647, 1],
];

describe('IR-03 — adjustCounter normalisation via real rules', () => {
  it.each(CASES)('%s: malformed/valid historical rev is normalised and the mutation succeeds', async (_label, rawRev, expectedNext) => {
    const date = `2026-09-${String(CASES.findIndex(([l]) => l === _label) + 1).padStart(2, '0')}`;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const payload = {
        date,
        counts: { cig: 4 },
        trackerSnapshots: {},
        aggregateCredit: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
        status: 'open',
      };
      if (rawRev !== undefined) payload.rev = rawRev;
      await setDoc(doc(ctx.firestore(), 'users', UID, 'days', date), payload);
    });
    const result = await RegistryService.adjustCounter(UID, 'cig', 1, date, 1);
    expect(result.rev).toBe(expectedNext);
    expect(result.counts.cig).toBe(5);
    const stored = await readDay(holder.db, date);
    expect(stored.rev).toBe(expectedNext);
    expect(stored.counts.cig).toBe(5);
  });

  it('after a ceiling wrap, the next mutation increments normally (1 -> 2)', async () => {
    const date = '2026-09-28';
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', UID, 'days', date), {
        date, counts: { cig: 4 }, trackerSnapshots: {}, status: 'open', rev: 1_000_000_000,
        aggregateCredit: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
      });
    });
    const r1 = await RegistryService.adjustCounter(UID, 'cig', 1, date, 1);
    expect(r1.rev).toBe(1);
    const r2 = await RegistryService.adjustCounter(UID, 'cig', 1, date, 1);
    expect(r2.rev).toBe(2);
    expect((await readDay(holder.db, date)).counts.cig).toBe(6);
  });

  it('a decrement also normalises a malformed historical rev instead of failing the day', async () => {
    const date = '2026-09-29';
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', UID, 'days', date), {
        date, counts: { cig: 4 }, trackerSnapshots: {}, status: 'open', rev: 'corrupt',
        aggregateCredit: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
      });
    });
    const result = await RegistryService.adjustCounter(UID, 'cig', -1, date, 1);
    expect(result.rev).toBe(1);
    expect(result.counts.cig).toBe(3);
    expect((await readDay(holder.db, date)).rev).toBe(1);
  });
});
