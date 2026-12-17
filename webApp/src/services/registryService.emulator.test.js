/**
 * RegistryService against a REAL Firestore client + emulator + the real
 * firestore.rules.
 *
 * The unit suite (registryService.test.js) mocks firebase/firestore, so it can
 * only prove the aggregate arithmetic — it cannot prove the SDK accepts the
 * calls being made, or that firestore.rules actually allows them. That gap
 * once hid a production outage: every transactional write path called
 * `transaction.get(query(...))`, which the web client SDK does not support
 * (Admin SDK only), so end-day, manual entry, history edit, delete, and
 * restore all threw TypeError before touching Firestore.
 *
 * These tests exercise the same paths through the unmocked SDK, so an
 * unsupported API or a rules violation fails here.
 *
 * Runs under `npm run test:rules` (boots the Firestore emulator).
 */
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc } from 'firebase/firestore';

// registryService imports `db` from '../firebase', which needs VITE_* env at
// import time. Swap it for the emulator-backed, authenticated instance. The
// getter is re-evaluated per access so beforeAll can populate it.
const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../firebase', () => ({
  get db() {
    return holder.db;
  },
}));

const { RegistryService } = await import('./registryService');
const { SmokingCalculator } = await import('../utils/smokingCalculator');

const UID = 'alice';
const PROJECT_ID = 'demo-tabakpp-registry';

let testEnv;

const baseProfile = {
  name: '',
  accent: '#FF5F5F',
  widgetSize: 'MEDIUM',
  purchaseType: 'PACK',
  unitPrice: 0.5,
  pouchPrice: 0,
  estimatedYield: 0,
  dayStartHour: 6,
  lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
  smokingUnitsMigrated: true,
  schemaVersion: 2,
};

/** limit 10 @ 1.00 — a full day within limit saves 10.00, each unit wastes 1.00. */
const cigConfig = {
  name: 'Cigarettes',
  limit: 10,
  order: 0,
  type: 'CIGARETTE',
  pricePerUnit: 1,
  isFinanciallyTracked: true,
  isPrimaryTracked: true,
};

const seed = async ({ aggregates } = {}) => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'users', UID), {
      ...baseProfile,
      lifetimeAggregates: aggregates ?? baseProfile.lifetimeAggregates,
    });
    await setDoc(doc(adminDb, 'users', UID, 'configs', 'cig'), cigConfig);
  });
};

const profile = async () => (await getDoc(doc(holder.db, 'users', UID))).data();
const logs = async () => {
  const snap = await getDocs(collection(holder.db, 'users', UID, 'logs'));
  return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
};
const dayDoc = async (date) => {
  const snap = await getDoc(doc(holder.db, 'users', UID, 'days', date));
  return snap.exists() ? { ...snap.data(), id: snap.id } : undefined;
};

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync('../firestore.rules', 'utf8') },
  });
  holder.db = testEnv.authenticatedContext(UID).firestore();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv?.cleanup();
});

describe('RegistryService against the real SDK and rules', () => {
  it('supports eight full trackers through counter, close, historical edit and manual entry', async () => {
    await seed();
    await updateDoc(doc(holder.db, 'users', UID), { unitPrice: 0.8 });
    await updateDoc(doc(holder.db, 'users', UID, 'configs', 'cig'), { pricePerUnit: null, baseline: 20 });
    for (let i = 1; i < 8; i++) await RegistryService.addProtocol(UID, { ...cigConfig, name: `Tracker ${i}`, order: i, pricePerUnit: null, baseline: 20 });
    await expect(RegistryService.addProtocol(UID, { ...cigConfig, name: 'Ninth' })).rejects.toThrow('TRACKER_LIMIT');
    const ids = (await getDocs(collection(holder.db, 'users', UID, 'configs'))).docs.map((d) => d.id);
    for (const id of ids) await RegistryService.adjustCounter(UID, id, 1, '2026-08-01', 0.8);
    expect(Object.keys((await dayDoc('2026-08-01')).trackerSnapshots)).toHaveLength(8);
    await RegistryService.closeDay(UID, '2026-08-01');
    await RegistryService.updateHistoricalDay(UID, '2026-08-01', Object.fromEntries(ids.map((id) => [id, 2])));
    expect((await profile()).lifetimeAggregates.wasted).toBeCloseTo(12.8);
    await RegistryService.createManualEntry(UID, '2026-07-01', Object.fromEntries(ids.map((id) => [id, 1])), 0.8, '2026-08-02');
    expect((await logs())[0].trackerSnapshots).toBeDefined();
  });
  it('adjustCounter creates/increments the dated day doc and clamps at zero', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);
    expect((await dayDoc('2026-07-30')).counts).toEqual({ cig: 2 });

    await RegistryService.adjustCounter(UID, 'cig', -5, '2026-07-30', 0.5);
    expect((await dayDoc('2026-07-30')).counts).toEqual({ cig: 0 });
    // The hot path never touches the profile document (item 12).
    expect((await profile()).lifetimeAggregates).toEqual(baseProfile.lifetimeAggregates);
  });

  it('adjustCounter rejects writes for a missing tracker config', async () => {
    await seed();
    await expect(RegistryService.adjustCounter(UID, 'ghost', 1, '2026-07-30', 0.5)).rejects.toThrow('CONFIG_NOT_FOUND');
    expect(await dayDoc('2026-07-30')).toBeUndefined();
  });

  /**
   * Tracker-limit TOCTOU — documented limitation, graceful degradation.
   *
   * `addProtocol` is read-then-create, so two clients adding a tracker at the
   * same moment can both pass the cap and both write (each uses a NEW auto-id,
   * so neither overwrites the other). Firestore rules cannot count documents in
   * a collection, so a client-only architecture cannot make the cap strict.
   *
   * What IS enforced: a single tracking day may reference at most 8 trackers
   * (`firestore.rules` `validSnapshotMap`), and a manual entry stamps a snapshot
   * for every config, so an over-cap account is refused up-front with a clean
   * TRACKER_LIMIT instead of a mid-transaction permission-denied. Nothing is
   * partially written and the aggregates are untouched; deleting a tracker
   * restores normal use.
   */
  it('a 9-tracker account fails closed (TRACKER_LIMIT) with nothing partially written', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      for (let i = 1; i < 9; i++) {
        await setDoc(doc(adminDb, 'users', UID, 'configs', `extra-${i}`), { ...cigConfig, name: `Extra ${i}`, order: i });
      }
    });

    // Manual entry stamps a snapshot per config → 9 > 8 would fail the rules.
    await expect(RegistryService.createManualEntry(UID, '2026-08-04', { cig: 1 }, 0.5, '2026-08-05'))
      .rejects.toThrow('TRACKER_LIMIT');
    expect(await logs()).toHaveLength(0);
    expect((await profile()).lifetimeAggregates).toEqual(baseProfile.lifetimeAggregates);

    // A day still accepts up to 8 distinct trackers, so the account keeps
    // working while the user removes one — the cap is per day, not a lockout.
    const ids = (await getDocs(collection(holder.db, 'users', UID, 'configs'))).docs.map((d) => d.id);
    expect(ids).toHaveLength(9);
    for (const id of ids.slice(0, 8)) {
      await RegistryService.adjustCounter(UID, id, 1, '2026-08-05', 0.5);
    }
    await expect(RegistryService.adjustCounter(UID, ids[8], 1, '2026-08-05', 0.5)).rejects.toThrow('TRACKER_LIMIT');
    expect(Object.keys((await dayDoc('2026-08-05')).trackerSnapshots)).toHaveLength(8);
  });

  it('adjustCounter keeps logging a closed day and moves lifetime by the delta (F-01)', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 4, '2026-07-30', 0.5);
    await RegistryService.closeDay(UID, '2026-07-30');
    const frozen = (await dayDoc('2026-07-30')).trackerSnapshots;
    // Repricing the live tracker must not leak into the closed day.
    await setDoc(doc(holder.db, 'users', UID, 'configs', 'cig'), { ...cigConfig, pricePerUnit: 999 });

    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);

    const d = await dayDoc('2026-07-30');
    expect(d.status).toBe('closed');
    expect(d.counts).toEqual({ cig: 5 });
    expect(d.trackerSnapshots).toEqual(frozen);
    expect(d.aggregateCredit.wasted).toBeCloseTo(5);
    const p = await profile();
    // Folded once at 4 (wasted 4, saved 6); the late tap moves it to 5/5.
    expect(p.lifetimeAggregates.wasted).toBeCloseTo(5);
    expect(p.lifetimeAggregates.saved).toBeCloseTo(5);
    expect(p.lifetimeAggregates.smokingUnits).toBe(5);

    // Closing again must not re-credit the late tap.
    await RegistryService.closeDay(UID, '2026-07-30');
    expect((await profile()).lifetimeAggregates.wasted).toBeCloseTo(5);
  });

  it('late decrement on a closed day reverses its credit and clamps at zero', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);
    await RegistryService.closeDay(UID, '2026-07-30');
    await RegistryService.adjustCounter(UID, 'cig', -1, '2026-07-30', 0.5);
    await RegistryService.adjustCounter(UID, 'cig', -1, '2026-07-30', 0.5);

    expect((await dayDoc('2026-07-30')).counts).toEqual({ cig: 0 });
    const p = await profile();
    expect(p.lifetimeAggregates.wasted).toBeCloseTo(0);
    expect(p.lifetimeAggregates.saved).toBeCloseTo(10);
    expect(p.lifetimeAggregates.smokingUnits).toBe(0);
  });

  it('a day closed by a device that is ahead stays loggable from the device that is behind (F-02)', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 2, '2026-07-30', 0.5);
    // Device A already sees 2026-07-31 and reconciles; device B is still on 07-30.
    await RegistryService.reconcileStaleDays(UID, '2026-07-31');
    expect((await dayDoc('2026-07-30')).status).toBe('closed');

    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);

    expect((await dayDoc('2026-07-30')).counts).toEqual({ cig: 3 });
    expect((await profile()).lifetimeAggregates.wasted).toBeCloseTo(3);
  });

  // TABAK-001: a closed day accepts the first tap of a tracker not yet
  // stamped on it. The tracker is stamped from its live config (as on an
  // open day), existing stamps stay frozen, and the folded day moves lifetime
  // totals by exactly the credit delta.
  it('the first tap of an unstamped tracker on a closed day stamps it and moves lifetime by the delta', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);
    await RegistryService.closeDay(UID, '2026-07-30');
    const closed = await dayDoc('2026-07-30');
    const before = (await profile()).lifetimeAggregates;
    const rollConfig = { ...cigConfig, name: 'Roll-ups', order: 1 };
    await setDoc(doc(holder.db, 'users', UID, 'configs', 'roll'), rollConfig);

    await RegistryService.adjustCounter(UID, 'roll', 1, '2026-07-30', 0.5);

    const d = await dayDoc('2026-07-30');
    expect(d.status).toBe('closed');
    expect(d.counts).toEqual({ cig: 1, roll: 1 });
    expect(d.trackerSnapshots.cig).toEqual(closed.trackerSnapshots.cig);
    expect(d.trackerSnapshots.roll).toEqual(SmokingCalculator.buildTrackerSnapshot({ ...rollConfig, id: 'roll' }, 0.5));
    const expected = SmokingCalculator.computeDayCredit(d.counts, d.trackerSnapshots);
    expect(d.aggregateCredit.saved).toBeCloseTo(expected.saved);
    expect(d.aggregateCredit.wasted).toBeCloseTo(expected.wasted);
    const after = (await profile()).lifetimeAggregates;
    expect(after.wasted).toBeCloseTo(before.wasted - closed.aggregateCredit.wasted + expected.wasted);
    expect(after.saved).toBeCloseTo(before.saved - closed.aggregateCredit.saved + expected.saved);
    expect(after.smokingUnits).toBe(before.smokingUnits - closed.aggregateCredit.smokingUnits + expected.smokingUnits);

    // A second tap moves the now-stamped tracker like any other.
    await RegistryService.adjustCounter(UID, 'roll', 1, '2026-07-30', 0.5);
    expect((await dayDoc('2026-07-30')).counts).toEqual({ cig: 1, roll: 2 });
  });

  it('a minus tap on an unstamped tracker on a closed day changes nothing', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);
    await RegistryService.closeDay(UID, '2026-07-30');
    await setDoc(doc(holder.db, 'users', UID, 'configs', 'roll'), { ...cigConfig, name: 'Roll-ups', order: 1 });
    const closed = await dayDoc('2026-07-30');
    const before = (await profile()).lifetimeAggregates;

    await RegistryService.adjustCounter(UID, 'roll', -1, '2026-07-30', 0.5);

    const d = await dayDoc('2026-07-30');
    expect(d.counts).toEqual({ cig: 1 });
    expect(d.trackerSnapshots).toEqual(closed.trackerSnapshots);
    expect((await profile()).lifetimeAggregates).toEqual(before);
  });

  it('a count written under an explicit prior date lands there even after "today" moved on', async () => {
    await seed();
    // Simulates the app reopening after being closed across a rollover: the
    // caller still computes and passes the correct (now-past) tracking date.
    await RegistryService.adjustCounter(UID, 'cig', 3, '2026-07-28', 0.5);
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);
    expect((await dayDoc('2026-07-28')).counts).toEqual({ cig: 3 });
    expect((await dayDoc('2026-07-30')).counts).toEqual({ cig: 1 });
  });

  it('closeDay folds the stamped credit into lifetime aggregates', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 4, '2026-07-30', 0.5);
    await RegistryService.closeDay(UID, '2026-07-30');

    const p = await profile();
    // 4 smoked @1.00 wasted; 6 under the limit of 10 saved.
    expect(p.lifetimeAggregates.saved).toBeCloseTo(6);
    expect(p.lifetimeAggregates.wasted).toBeCloseTo(4);
    expect(p.lifetimeAggregates.smokingUnits).toBe(4);
    expect((await dayDoc('2026-07-30')).status).toBe('closed');
  });

  it('closing an already-closed day again does not double-credit', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 4, '2026-07-30', 0.5);
    await RegistryService.closeDay(UID, '2026-07-30');
    await RegistryService.closeDay(UID, '2026-07-30');

    expect((await profile()).lifetimeAggregates.wasted).toBeCloseTo(4);
  });

  it('closeDay refuses when nothing is open', async () => {
    await seed();
    await expect(RegistryService.closeDay(UID, '2026-07-30')).rejects.toThrow('NOTHING_TO_ARCHIVE');
  });

  it('reconcileStaleDays folds a forgotten open day once the tracking date has moved on', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 4, '2026-07-18', 0.5);

    await RegistryService.reconcileStaleDays(UID, '2026-07-21');

    expect((await dayDoc('2026-07-18')).status).toBe('closed');
    expect((await profile()).lifetimeAggregates.wasted).toBeCloseTo(4);
  });

  it('backfills missing day status and folds stale credit exactly once across concurrent clients', async () => {
    await seed();
    const oldDate = '2026-07-18';
    const today = '2026-07-21';
    const oldDay = {
      date: oldDate,
      counts: { cig: 4 },
      aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 0 },
    };
    await expect(setDoc(doc(holder.db, 'users', UID, 'days', oldDate), oldDay))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'users', UID, 'days', oldDate), oldDay);
      await setDoc(doc(db, 'users', UID, 'days', today), { date: today, counts: { cig: 1 } });
    });

    await Promise.all([
      RegistryService.reconcileStaleDays(UID, today),
      RegistryService.reconcileStaleDays(UID, today),
    ]);
    await RegistryService.reconcileStaleDays(UID, today);

    expect(await dayDoc(oldDate)).toMatchObject({
      ...oldDay, status: 'closed', foldedIntoLifetime: true,
    });
    expect(await dayDoc(today)).toMatchObject({ counts: { cig: 1 }, status: 'open' });
    expect((await profile()).lifetimeAggregates).toEqual(oldDay.aggregateCredit);
    const marker = await getDoc(doc(holder.db, 'users', UID, 'meta', 'dayStatusBackfill'));
    expect(marker.data()).toEqual({ afterDate: today, complete: true });
  });

  it('updateHistoricalDay corrects a closed day\'s counts using its own stamped snapshot', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 4, '2026-07-10', 0.5);
    await RegistryService.closeDay(UID, '2026-07-10');
    // Reprice the live tracker — must not affect the correction below.
    await setDoc(doc(holder.db, 'users', UID, 'configs', 'cig'), { ...cigConfig, pricePerUnit: 999 });

    await RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 9 });

    const d = await dayDoc('2026-07-10');
    expect(d.counts).toEqual({ cig: 9 });
    expect(d.aggregateCredit.wasted).toBeCloseTo(9); // still @ the stamped €1.00, not €999
    expect((await profile()).lifetimeAggregates.wasted).toBeCloseTo(9);
  });

  it('createManualEntry writes a stamped backfill log and credits aggregates', async () => {
    await seed();
    await RegistryService.createManualEntry(UID, '2026-07-28', { cig: 3 });

    const all = await logs();
    expect(all).toHaveLength(1);
    expect(all[0].logDate).toBe('2026-07-28');
    expect(all[0].counts).toEqual({ cig: 3 });
    expect(all[0].isManual).toBe(true);
    expect(all[0].aggregateCredit).toEqual({ saved: 7, wasted: 3, smokingUnits: 3, baselineSaved: 0 });
    expect((await profile()).lifetimeAggregates).toEqual({ saved: 7, wasted: 3, smokingUnits: 3, baselineSaved: 0 });
  });

  it('createManualEntry rejects impossible calendar dates', async () => {
    await seed();
    await expect(
      RegistryService.createManualEntry(UID, '2026-02-31', { cig: 1 })
    ).rejects.toThrow('INVALID_DATE');
    expect(await logs()).toHaveLength(0);
  });

  it('updateHistoricalLog re-prices the log and moves aggregates by the delta', async () => {
    await seed();
    await RegistryService.createManualEntry(UID, '2026-07-28', { cig: 3 });
    const [entry] = await logs();

    await RegistryService.updateHistoricalLog(UID, entry.id, { cig: 8 });

    const [updated] = await logs();
    expect(updated.counts).toEqual({ cig: 8 });
    expect(updated.aggregateCredit).toEqual({ saved: 2, wasted: 8, smokingUnits: 8, baselineSaved: 0 });
  });

  it('updateHistoricalLog preserves counts for deleted trackers', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', UID, 'logs', '2026-07-28_MANUAL'), {
        id: '2026-07-28_MANUAL',
        logDate: '2026-07-28',
        counts: { cig: 3, retired: 5 },
        trackerSnapshots: { cig: SmokingCalculator.buildTrackerSnapshot(cigConfig), retired: { target: 0, unitPrice: 0, type: 'SIMPLE', isFinanciallyTracked: false } },
        origin: 'MANUAL_ENTRY',
        aggregateCredit: { saved: 7, wasted: 3, smokingUnits: 3, baselineSaved: 0 },
      });
      await setDoc(
        doc(context.firestore(), 'users', UID),
        {
          ...baseProfile,
          lifetimeAggregates: { saved: 7, wasted: 3, smokingUnits: 3, baselineSaved: 0 },
        },
      );
    });

    await RegistryService.updateHistoricalLog(UID, '2026-07-28_MANUAL', { cig: 8 });

    const [updated] = await logs();
    expect(updated.counts).toEqual({ cig: 8, retired: 5 });
  });

  it('deleteLog debits the stamped credit, and restoreLog re-credits it', async () => {
    await seed();
    await RegistryService.createManualEntry(UID, '2026-07-28', { cig: 3 });
    const [entry] = await logs();

    await RegistryService.deleteLog(UID, entry.id);
    expect(await logs()).toHaveLength(0);

    await RegistryService.restoreLog(UID, entry);
    expect(await logs()).toHaveLength(1);
    expect((await profile()).lifetimeAggregates.saved).toBeCloseTo(7);
  });

  it('deleting a log the smokingUnits back-fill undercounted floors the lifetime total at zero', async () => {
    // Legacy account, not yet migrated. Its only log is stamped with 5 smoking
    // units for a tracker that has since been deleted. The one-shot back-fill
    // counts logs against LIVE configs, so it sees 0 units; the delete then
    // debits the stamped 5. Without a floor that writes -5 and firestore.rules
    // (smokingUnits >= 0) rejects the whole delete with permission-denied.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await setDoc(doc(adminDb, 'users', UID), {
        ...baseProfile,
        smokingUnitsMigrated: false,
        lifetimeAggregates: { saved: 5, wasted: 5, smokingUnits: 0, baselineSaved: 0 },
      });
      await setDoc(doc(adminDb, 'users', UID, 'configs', 'cig'), cigConfig);
      await setDoc(doc(adminDb, 'users', UID, 'logs', '2026-07-28_MANUAL'), {
        id: '2026-07-28_MANUAL',
        logDate: '2026-07-28',
        counts: { retired: 5 },
        trackerSnapshots: { retired: SmokingCalculator.buildTrackerSnapshot({ ...cigConfig, name: 'Rolling' }) },
        origin: 'MANUAL_ENTRY',
        aggregateCredit: { saved: 5, wasted: 5, smokingUnits: 5, baselineSaved: 0 },
      });
    });

    await RegistryService.migrateSmokingUnitsIfNeeded(UID);
    expect((await profile()).smokingUnitsMigrated).toBe(true);
    expect((await profile()).lifetimeAggregates.smokingUnits).toBe(0);

    await RegistryService.deleteLog(UID, '2026-07-28_MANUAL');

    expect(await logs()).toHaveLength(0);
    expect((await profile()).lifetimeAggregates).toEqual({ saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 });
  });

  it('restoreLog is idempotent — a double undo cannot double-credit', async () => {
    await seed();
    await RegistryService.createManualEntry(UID, '2026-07-28', { cig: 3 });
    const [entry] = await logs();
    await RegistryService.deleteLog(UID, entry.id);

    await RegistryService.restoreLog(UID, entry);
    await RegistryService.restoreLog(UID, entry);

    expect(await logs()).toHaveLength(1);
    expect((await profile()).lifetimeAggregates.saved).toBeCloseTo(7);
  });

  it('deleting a tracker drops it from today\'s open day but preserves a closed day\'s history', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 2, '2026-07-30', 0.5);
    await RegistryService.adjustCounter(UID, 'cig', 9, '2026-07-10', 0.5);
    await RegistryService.closeDay(UID, '2026-07-10');

    await RegistryService.deleteProtocol(UID, 'cig', '2026-07-30');

    expect((await dayDoc('2026-07-30')).counts).toEqual({});
    expect((await dayDoc('2026-07-10')).counts).toEqual({ cig: 9 });
    expect((await dayDoc('2026-07-10')).trackerSnapshots.cig).toMatchObject({ target: 10 });
    const configs = await getDocs(collection(holder.db, 'users', UID, 'configs'));
    expect(configs.empty).toBe(true);
  });

  it('settings writes are accepted and strip legacy eco keys', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'users', UID),
        { ...baseProfile, ecoMode: true, retailPrice: 9 },
      );
    });

    await RegistryService.updateProfileSettings(UID, { name: 'Alice', accent: '#00FF88' });

    const p = await profile();
    expect(p.name).toBe('Alice');
    expect(p.accent).toBe('#00FF88');
    expect('ecoMode' in p).toBe(false);
    expect('retailPrice' in p).toBe(false);
  });

  it('addProtocol writes a rules-valid config, baseline included', async () => {
    await seed();
    await RegistryService.addProtocol(UID, {
      name: 'Rollies',
      limit: 5,
      order: 1,
      type: 'RYO_ROLL',
      pricePerUnit: 0.4,
      isFinanciallyTracked: true,
      isPrimaryTracked: true,
      baseline: 15,
    });

    const configs = await getDocs(collection(holder.db, 'users', UID, 'configs'));
    const added = configs.docs.map((d) => d.data()).find((c) => c.name === 'Rollies');
    expect(added).toMatchObject({ name: 'Rollies', limit: 5, type: 'RYO_ROLL', baseline: 15 });
  });

  it('migrateLegacyActiveCounts folds a pre-update account\'s live counts into the days model', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', UID), {
        ...baseProfile,
        schemaVersion: 1,
        activeCounts: { cig: 3 },
      });
      await setDoc(doc(context.firestore(), 'users', UID, 'configs', 'cig'), cigConfig);
    });

    await RegistryService.migrateLegacyActiveCounts(UID);

    const expectedDate = SmokingCalculator.getTrackingDate(new Date(), 6);
    expect((await dayDoc(expectedDate)).counts).toEqual({ cig: 3 });
    expect((await profile()).schemaVersion).toBe(2);
    expect((await profile()).activeCounts).toBeUndefined();
  });

  it('updateAvatar writes only to meta/profile', async () => {
    await seed();
    await RegistryService.updateAvatar(UID, 'data:short');
    const snap = await getDoc(doc(holder.db, 'users', UID, 'meta', 'profile'));
    expect(snap.data().avatar).toBe('data:short');
  });

  it('readCompleteExportSnapshot includes day documents (getAllDays must order by `date`)', async () => {
    // Regression: getAllDays used orderBy('dayDate') but day docs carry their
    // date in `date` — Firestore excludes documents missing the orderBy field,
    // so the export silently shipped with days: [] (no daily history at all).
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 3, '2026-07-29', 0.5);
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-30', 0.5);

    const snap = await RegistryService.readCompleteExportSnapshot(UID);
    const dayDates = snap.days.map((d) => d.date || d.id).sort();
    expect(dayDates).toEqual(['2026-07-29', '2026-07-30']);
    const day29 = snap.days.find((d) => (d.date || d.id) === '2026-07-29');
    expect(day29.counts).toEqual({ cig: 3 });
    // And the export builder must render those days into the CSV too.
    const { buildCsv } = await import('../utils/ExportBuilder');
    const csv = buildCsv(snap);
    expect(csv).toContain('2026-07-29');
  });

  it('readCompleteExportSnapshot returns ALL pages of logs (cursor walks to exhaustion)', async () => {
    // A naive implementation could stop after one page; the export contract
    // is the COMPLETE dataset. Seed more logs than one page holds and verify
    // every log arrives exactly once.
    await seed();
    const total = 230; // > default 200-page size
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      for (let i = 0; i < total; i++) {
        await setDoc(doc(adminDb, 'users', UID, 'logs', `EX${String(i).padStart(3, '0')}`), {
          logDate: '2026-06-15',
          counts: { cig: 1 },
          origin: 'MANUAL_ENTRY',
        });
      }
    });
    const snap = await RegistryService.readCompleteExportSnapshot(UID);
    expect(snap.logs.length).toBeGreaterThanOrEqual(total);
    expect(new Set(snap.logs.map((l) => l.id)).size).toBe(snap.logs.length);
  });

  describe('fetchOlderLogs (deterministic pagination)', () => {
    const seedLogs = async () => {
      // 25 logs; the boundary date 2026-06-03 carries 10 entries so a live
      // window of 15 cuts that group in half — the exact case where a
      // date-only cursor re-enters the middle of the group.
      const dates = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'];
      let n = 0;
      await testEnv.withSecurityRulesDisabled(async (context) => {
        const adminDb = context.firestore();
        for (const date of dates) {
          const per = date === '2026-06-03' ? 10 : 5;
          for (let i = 0; i < per; i++) {
            n++;
            await setDoc(doc(adminDb, 'users', UID, 'logs', `L${String(n).padStart(3, '0')}`), {
              logDate: date,
              counts: { cig: 1 },
              origin: 'MANUAL_ENTRY',
            });
          }
        }
      });
    };

    it('resumes exactly after the live window — no overlap, no gaps, forward progress', async () => {
      await seed();
      await seedLogs();
      // Total log count (seed() may contribute its own logs — never assume).
      const allSnap = await getDocs(collection(holder.db, 'users', UID, 'logs'));
      const total = allSnap.size;
      // Simulate the live subscription window: newest 15 logs. Explicit
      // __name__ desc ordering matches fetchOlderLogs' tie-break so the
      // window boundary and the page cursor use identical semantics.
      const windowSnap = await getDocs(query(
        collection(holder.db, 'users', UID, 'logs'),
        orderBy('logDate', 'desc'),
        orderBy('__name__', 'desc'),
        limit(15)
      ));
      const windowIds = windowSnap.docs.map((d) => d.id);
      expect(windowIds).toHaveLength(15);
      const windowLast = windowSnap.docs[14];
      // The boundary group must actually be split by the window.
      expect(windowLast.data().logDate).toBe('2026-06-03');
      expect(windowSnap.docs.filter((d) => d.data().logDate === '2026-06-03').length).toBeGreaterThan(0);
      expect(windowSnap.docs.filter((d) => d.data().logDate === '2026-06-03').length).toBeLessThan(10);

      const page1 = await RegistryService.fetchOlderLogs(UID, {
        cursorLogId: windowLast.id,
        cursorLogDate: windowLast.data().logDate,
        pageSize: 8,
      });
      const page1Ids = page1.items.map((l) => l.id);
      expect(page1.items).toHaveLength(8);
      expect(page1Ids.some((id) => windowIds.includes(id))).toBe(false);
      expect(page1.hasMore).toBe(true);
      expect(page1.nextCursorDocId).toBe(page1Ids[page1Ids.length - 1]);

      const page2 = await RegistryService.fetchOlderLogs(UID, {
        cursorLogId: page1.nextCursorDocId,
        cursorLogDate: page1.nextCursor,
        pageSize: 8,
      });
      expect(page2.items).toHaveLength(total - 15 - 8); // whatever remains
      expect(page2.hasMore).toBe(false);

      const all = new Set([...windowIds, ...page1Ids, ...page2.items.map((l) => l.id)]);
      expect(all.size).toBe(total); // complete union: no duplicates, no missing rows
    });

    it('survives a deleted cursor document via date fallback and reports exhaustion with no usable cursor', async () => {
      await seed();
      await seedLogs();
      const windowSnap = await getDocs(query(
        collection(holder.db, 'users', UID, 'logs'),
        orderBy('logDate', 'desc'),
        orderBy('__name__', 'desc'),
        limit(15)
      ));
      const windowLast = windowSnap.docs[14];
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await deleteDoc(doc(context.firestore(), 'users', UID, 'logs', windowLast.id));
      });

      // Deleted doc + valid date fallback -> resolves a position, never the
      // deleted doc itself.
      const page = await RegistryService.fetchOlderLogs(UID, {
        cursorLogId: windowLast.id,
        cursorLogDate: '2026-06-03',
        pageSize: 100,
      });
      expect(page.items.every((l) => l.id !== windowLast.id)).toBe(true);

      // Deleted doc + NO fallback -> exhaustion, not a restart from the top.
      const dead = await RegistryService.fetchOlderLogs(UID, { cursorLogId: 'ghost-id' });
      expect(dead.items).toEqual([]);
      expect(dead.hasMore).toBe(false);
      expect(dead.nextCursorDocId).toBeNull();
    });
  });

  it('full lifecycle: new day → first counter write → second write → rapid concurrent → End Day → restart', async () => {
    await seed();
    const date = '2026-07-30';

    // 1. Ensure day doc does NOT exist
    expect(await dayDoc(date)).toBeUndefined();

    // 2. First increment from zero (new-day creation path: set() with serverTimestamp)
    await RegistryService.adjustCounter(UID, 'cig', 1, date, 0.5);
    const day1 = await dayDoc(date);
    expect(day1.counts).toEqual({ cig: 1 });
    expect(day1.status).toBe('open');
    // createdAt and updatedAt must be REAL timestamps, not null/missing.
    // Firestore serverTimestamp() resolves to a Timestamp object.
    expect(day1.createdAt).toBeDefined();
    expect(day1.updatedAt).toBeDefined();

    // 3. Second increment (existing-day path: update())
    await RegistryService.adjustCounter(UID, 'cig', 1, date, 0.5);
    const day2 = await dayDoc(date);
    expect(day2.counts).toEqual({ cig: 2 });
    expect(day2.createdAt.seconds).toBe(day1.createdAt.seconds); // createdAt unchanged

    // 4. Rapid concurrent increments (10 in parallel) — must all succeed
    await Promise.all(
      Array.from({ length: 10 }, () => RegistryService.adjustCounter(UID, 'cig', 1, date, 0.5))
    );
    const day3 = await dayDoc(date);
    expect(day3.counts.cig).toBe(12); // 2 + 10

    // 5. End Day
    await RegistryService.closeDay(UID, date);
    const day4 = await dayDoc(date);
    expect(day4.status).toBe('closed');
    expect(day4.closedAt).toBeDefined();
    expect(day4.closedAt.seconds).toBeDefined();
    expect(day4.foldedIntoLifetime).toBe(true);
    // 12 smoked @€1.00, limit 10 → 10 saved, 12 wasted
    expect((await profile()).lifetimeAggregates.wasted).toBeCloseTo(12);
    expect((await profile()).lifetimeAggregates.saved).toBeCloseTo(0);

    // 6. Restart = clear and reload (simulates app restart)
    expect(await dayDoc(date)).toMatchObject({ counts: { cig: 12 } });
  });

  it('rapid concurrent increments do not throw ABORTED errors', async () => {
    await seed();
    const date = '2026-07-30';

    // Seed an existing open day with count 5
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', UID, 'days', date), {
        date,
        counts: { cig: 5 },
        trackerSnapshots: {
          cig: { target: 10, unitPrice: 1, baseline: 15, type: 'CIGARETTE', order: 0, name: 'Cigarettes', isFinanciallyTracked: true, isPrimaryTracked: true, purchaseType: 'PACK', pouchPrice: 0, estimatedYield: 0, remaining: 10 }
        },
        aggregateCredit: { saved: 0, wasted: 5, smokingUnits: 5, baselineSaved: 15 },
        status: 'open',
        foldedIntoLifetime: false,
        legacyMigrationApplied: true,
        createdAt: { _seconds: 1750000000, _nanos: 0 },
        updatedAt: { _seconds: 1750000000, _nanos: 0 },
      });
    });

    // Rapid concurrent increments — the web SDK serializes these in the
    // Firestore transaction, so no ABORTED error should be thrown.
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => RegistryService.adjustCounter(UID, 'cig', 1, date, 0.5))
    );
    const failed = results.filter((r) => r.status === 'rejected');
    expect(failed).toHaveLength(0);
    const day = await dayDoc(date);
    expect(day.counts.cig).toBe(15); // 5 + 10
  });

  it('readCompleteExportSnapshot returns every day document AND every manual log (AUD-002)', async () => {
    // Regression: the days collection was queried with orderBy('dayDate'), a
    // field no day doc ever carries. Firestore's orderBy is an implicit
    // existence filter, so the export silently came back with `days: []` while
    // still reporting itself complete. Exercise it through the real SDK so the
    // query field is actually validated against stored documents.
    await seed();

    // Open + closed day docs.
    await RegistryService.adjustCounter(UID, 'cig', 3, '2026-07-20', 0.5);
    await RegistryService.adjustCounter(UID, 'cig', 5, '2026-07-21', 0.5);
    await RegistryService.closeDay(UID, '2026-07-21');
    // A manual backfill log (legacy ledger) on another date.
    await RegistryService.createManualEntry(UID, '2026-07-18', { cig: 2 }, 0.5, '2026-07-30');

    const snapshot = await RegistryService.readCompleteExportSnapshot(UID);

    expect(snapshot.days.map((d) => d.date).sort()).toEqual(['2026-07-20', '2026-07-21']);
    expect(snapshot.days.find((d) => d.date === '2026-07-21').status).toBe('closed');
    expect(snapshot.logs).toHaveLength(1);
    expect(snapshot.logs[0].logDate).toBe('2026-07-18');
    expect(snapshot.configs.map((c) => c.id)).toEqual(['cig']);
    expect(snapshot.profile).toBeTruthy();
  });

  it('fetchOlderLogs advances via a stable document cursor across same-date rows (AUD-012)', async () => {
    await seed();
    // Five manual logs sharing one date — the worst case for a date-only cursor,
    // which would re-select the same date on the next page.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      for (let i = 0; i < 5; i += 1) {
        await setDoc(doc(adminDb, 'users', UID, 'logs', `2026-07-18_M${i}`), {
          id: `2026-07-18_M${i}`, logDate: '2026-07-18', counts: { cig: 1 },
          isManual: true, origin: 'MANUAL_ENTRY',
        });
      }
    });

    const page1 = await RegistryService.fetchOlderLogs(UID, { pageSize: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursorDocId).toBeTruthy();

    const page2 = await RegistryService.fetchOlderLogs(UID, {
      pageSize: 2,
      cursorLogId: page1.nextCursorDocId,
      cursorLogDate: page1.nextCursor,
    });
    const ids = new Set([...page1.items, ...page2.items].map((l) => l.id));
    expect(ids.size).toBe(4); // four distinct rows, no duplicate page overlap
  });

  it('reconcileStaleDays drains more than the old limit(30) window (AUD-010)', async () => {
    await seed();
    const dates = [];
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      for (let i = 0; i < 45; i += 1) {
        const date = new Date(Date.UTC(2026, 4, 1 + i)).toISOString().slice(0, 10);
        dates.push(date);
        await setDoc(doc(adminDb, 'users', UID, 'days', date), {
          date,
          counts: { cig: 1 },
          trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true, isPrimaryTracked: true } },
          aggregateCredit: { saved: 9, wasted: 1, smokingUnits: 1, baselineSaved: 0 },
          status: 'open',
          foldedIntoLifetime: false,
          legacyMigrationApplied: false,
        });
      }
    });

    await RegistryService.reconcileStaleDays(UID, '2026-07-21');

    expect((await dayDoc(dates[0])).status).toBe('closed');
    expect((await dayDoc(dates[44])).status).toBe('closed');
  });

  it('lifetime reconciliation from a COMPLETE export snapshot matches the stored aggregate (read-only)', async () => {
    await seed();
    // Build history: a closed (folded) day + a manual log.
    await RegistryService.adjustCounter(UID, 'cig', 3, '2026-07-20', 0.5);
    await RegistryService.closeDay(UID, '2026-07-20'); // folds the day credit into lifetime
    await RegistryService.createManualEntry(UID, '2026-07-18', { cig: 2 }); // credits a log

    // The COMPLETE, paginated history — not the bounded live windows.
    const snap = await RegistryService.readCompleteExportSnapshot(UID);
    const expected = SmokingCalculator.expectedLifetimeAggregates(snap.days, snap.logs);
    const stored = (await profile()).lifetimeAggregates;

    expect(stored.saved).toBeCloseTo(expected.saved, 6);
    expect(stored.wasted).toBeCloseTo(expected.wasted, 6);
    expect(stored.smokingUnits).toBeCloseTo(expected.smokingUnits, 6);
    expect((stored.baselineSaved || 0)).toBeCloseTo(expected.baselineSaved, 6);
  });

  it('detects a stored-aggregate drift (read-only diagnostic — no repair)', async () => {
    await seed();
    await RegistryService.createManualEntry(UID, '2026-07-18', { cig: 2 });

    // Simulate the old-client corruption: baselineSaved not adjusted.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'users', UID), {
        'lifetimeAggregates.baselineSaved': 999,
      });
    });

    const snap = await RegistryService.readCompleteExportSnapshot(UID);
    const expected = SmokingCalculator.expectedLifetimeAggregates(snap.days, snap.logs);
    const stored = (await profile()).lifetimeAggregates;

    // The diagnostic surfaces the discrepancy; it never repairs it.
    expect(Math.abs((stored.baselineSaved || 0) - expected.baselineSaved)).toBeGreaterThan(1);
    // Non-financial fields that were not corrupted still reconcile.
    expect(stored.wasted).toBeCloseTo(expected.wasted, 6);
  });
});

// ---------------------------------------------------------------------------
// PHASE 2 — REAL WEB WIRING: the actual RegistryService mutation paths must be
// routed through the canonical daily ledger when BOTH the build flag AND the
// account's server-side financialMode say Option B, and must fall back to the
// legacy writer otherwise.
// ---------------------------------------------------------------------------
describe('OPTION B trusted-write routing (flag + account financialMode)', () => {
  const ledgerDoc = async (date) => {
    const s = await getDoc(doc(holder.db, 'users', UID, 'dailyFinancials', date));
    return s.exists() ? s.data() : undefined;
  };
  const seedMode = async (mode) => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await setDoc(doc(adminDb, 'users', UID), { ...baseProfile, financialMode: mode });
      await setDoc(doc(adminDb, 'users', UID, 'configs', 'cig'), cigConfig);
    });
  };

  afterEach(() => vi.unstubAllEnvs());

  it('flag ON + OPTION_B: a counter tap goes to the TRUSTED BACKEND, not a direct client write', async () => {
    vi.stubEnv('VITE_OPTION_B_LEDGER', '1');
    vi.stubEnv('VITE_FUNCTIONS_EMULATOR_HOST', '127.0.0.1');
    vi.stubEnv('VITE_FUNCTIONS_EMULATOR_PORT', '5001');
    await seedMode('OPTION_B');
    // No functions emulator runs in this rules-only suite → the trusted call
    // fails CLOSED (no silent legacy fallback).
    await expect(RegistryService.adjustCounter(UID, 'cig', 3, '2026-07-30', 1.0, 'op-web-ac1')).rejects.toThrow();
    // ...and it must NOT have written the day doc or the ledger directly.
    expect(await dayDoc('2026-07-30')).toBeUndefined();
    expect(await ledgerDoc('2026-07-30')).toBeUndefined();
  });

  it('flag ON + OPTION_B: createManualEntry does not fall back to a direct client write', async () => {
    vi.stubEnv('VITE_OPTION_B_LEDGER', '1');
    vi.stubEnv('VITE_FUNCTIONS_EMULATOR_HOST', '127.0.0.1');
    await seedMode('OPTION_B');
    await expect(RegistryService.createManualEntry(UID, '2026-07-28', { cig: 2 }, 1.0, null, 'op-web-m1')).rejects.toThrow();
    expect(await logs()).toHaveLength(0);
    expect(await ledgerDoc('2026-07-28')).toBeUndefined();
  });

  it('flag OFF + OPTION_B account: the legacy write is REJECTED by the rules (fail-closed)', async () => {
    await seedMode('OPTION_B'); // flag NOT set
    await expect(RegistryService.adjustCounter(UID, 'cig', 2, '2026-07-30', 0.5)).rejects.toThrow();
    expect(await ledgerDoc('2026-07-30')).toBeUndefined();
  });

  it('flag ON + LEGACY account: still the LEGACY path (account mode is required)', async () => {
    vi.stubEnv('VITE_OPTION_B_LEDGER', '1');
    await seedMode('LEGACY');
    await RegistryService.adjustCounter(UID, 'cig', 2, '2026-07-30', 0.5);
    expect(await ledgerDoc('2026-07-30')).toBeUndefined();
    expect((await dayDoc('2026-07-30')).counts).toEqual({ cig: 2 });
  });
});

describe('account wipe against the real rules', () => {
  it('a LEGACY owner can wipe every subcollection and the profile, leaving nothing behind', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      await setDoc(doc(adminDb, 'users', UID, 'logs', 'L1'), { logDate: '2026-07-20', counts: { cig: 1 } });
      await setDoc(doc(adminDb, 'users', UID, 'days', '2026-07-21'), { date: '2026-07-21', counts: { cig: 1 } });
      await setDoc(doc(adminDb, 'users', UID, 'meta', 'profile'), { avatar: 'x' });
      await setDoc(doc(adminDb, 'users', UID, 'dailyFinancials', '2026-07-21'), {
        date: '2026-07-21', countsByTracker: { cig: 1 },
        canonicalCredit: { saved: 9, wasted: 1, smokingUnits: 1, baselineSaved: 0 },
      });
      await setDoc(doc(adminDb, 'users', UID, 'financialOperations', 'op1'), {
        operationId: 'op1', operationType: 'adjustCounter', payloadFingerprint: 'fp', resultStatus: 'OK',
      });
    });

    // Runs as the authenticated owner, so every delete is rules-checked.
    await RegistryService.deleteAllUserData(UID);

    let leftovers;
    let profileDoc;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const adminDb = context.firestore();
      // PR83 tombstone contract: the profile is NOT deleted — it is fenced
      // with {deleting: true} so a stale Auth token cannot recreate data.
      profileDoc = (await getDoc(doc(adminDb, 'users', UID))).data();
      leftovers = [];
      for (const sub of ['configs', 'logs', 'days', 'meta', 'dailyFinancials', 'financialOperations']) {
        const snap = await getDocs(collection(adminDb, 'users', UID, sub));
        snap.docs.forEach((d) => leftovers.push(`${sub}/${d.id}`));
      }
    });
    expect(profileDoc).toEqual({ deleting: true });
    expect(leftovers).toEqual([]);
  });
});

describe('audit release blocker regressions', () => {
  it('freezes inherited manual prices and baseline credit through config changes', async () => {
    await seed();
    await updateDoc(doc(holder.db, 'users', UID), { unitPrice: 0.8 });
    await updateDoc(doc(holder.db, 'users', UID, 'configs', 'cig'), { pricePerUnit: null, baseline: 20 });
    await RegistryService.createManualEntry(UID, '2026-07-01', { cig: 2 });
    const [entry] = await logs();
    expect(entry.trackerSnapshots.cig.unitPrice).toBe(0.8);
    await updateDoc(doc(holder.db, 'users', UID), { unitPrice: 4 });
    await updateDoc(doc(holder.db, 'users', UID, 'configs', 'cig'), { limit: 1, baseline: 1, pricePerUnit: 5 });
    await RegistryService.updateHistoricalLog(UID, entry.id, { cig: 3 });
    const [edited] = await logs();
    expect(edited.aggregateCredit.wasted).toBeCloseTo(2.4);
    expect(edited.aggregateCredit.saved).toBeCloseTo(5.6);
    expect(edited.aggregateCredit.baselineSaved).toBeCloseTo(13.6);
    expect((await profile()).lifetimeAggregates.baselineSaved).toBeCloseTo(13.6);
  });

  it('recovers a closed-target claim once across concurrent clients', async () => {
    await seed();
    const date = '2026-07-01';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', UID, 'days', date), {
        date, counts: { cig: 2 }, trackerSnapshots: { cig: SmokingCalculator.buildTrackerSnapshot(cigConfig) },
        status: 'closed', foldedIntoLifetime: true, aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 },
      });
      await updateDoc(doc(context.firestore(), 'users', UID), {
        migratingLegacyCounts: { cig: 3 }, migratingLegacyDate: date,
        lifetimeAggregates: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 },
      });
    });
    await Promise.all([RegistryService.migrateLegacyActiveCounts(UID), RegistryService.migrateLegacyActiveCounts(UID)]);
    expect((await dayDoc(date)).counts).toEqual({ cig: 2 });
    const recovered = await logs();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({ origin: 'LEGACY_RECOVERY', economicStatus: 'UNKNOWN', counts: { cig: 3 } });
    expect((await profile()).lifetimeAggregates).toEqual({ saved: 8, wasted: 2, smokingUnits: 5, baselineSaved: 0 });
    await RegistryService.migrateLegacyActiveCounts(UID);
    expect(await logs()).toHaveLength(1);
    expect((await profile()).migratingLegacyCounts).toBeUndefined();
  });

  it('rejects old-client claim cleanup and day folding while the resumable fence is held', async () => {
    await seed();
    await updateDoc(doc(holder.db, 'users', UID), {
      migratingLegacyCounts: { cig: 1 }, migratingLegacyDate: '2026-07-01',
      migratingLegacyId: 'claim1', migratingLegacyVersion: 3, migratingLegacyUnitPrice: 0.5,
    });
    const { deleteField } = await import('firebase/firestore');
    await expect(updateDoc(doc(holder.db, 'users', UID), {
      migratingLegacyCounts: deleteField(), migratingLegacyDate: deleteField(),
    })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(holder.db, 'users', UID, 'days', '2026-07-01'), {
      date: '2026-07-01', counts: { cig: 1 }, legacyMigrationApplied: true,
    })).rejects.toMatchObject({ code: 'permission-denied' });
    await RegistryService.migrateLegacyActiveCounts(UID);
    expect((await dayDoc('2026-07-01')).counts).toEqual({ cig: 1 });
    expect((await profile()).migratingLegacyVersion).toBeUndefined();
  });

  it('pages tied log dates without duplicates even after deleting the cursor', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await Promise.all(Array.from({ length: 7 }, (_, i) => setDoc(doc(context.firestore(), 'users', UID, 'logs', `log${i}`), {
        logDate: '2026-07-01', counts: { cig: 1 },
      })));
    });
    const first = await RegistryService.fetchOlderLogs(UID, { pageSize: 3 });
    await deleteDoc(doc(holder.db, 'users', UID, 'logs', first.nextCursorDocId));
    const second = await RegistryService.fetchOlderLogs(UID, {
      pageSize: 3, cursorLogDate: first.nextCursor, cursorLogId: first.nextCursorDocId,
    });
    const third = await RegistryService.fetchOlderLogs(UID, {
      pageSize: 3, cursorLogDate: second.nextCursor, cursorLogId: second.nextCursorDocId,
    });
    expect(new Set([...first.items, ...second.items, ...third.items].map((l) => l.id)).size).toBe(7);
    expect(third.items).toHaveLength(1);
  });

  it('exports dated history beyond the 400-day live window', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const { writeBatch } = await import('firebase/firestore');
      const db = context.firestore();
      const batch = writeBatch(db);
      for (let i = 0; i < 405; i++) {
        const date = new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
        batch.set(doc(db, 'users', UID, 'days', date), { date, counts: {}, status: 'closed' });
      }
      await batch.commit();
    });
    const exported = await RegistryService.readCompleteExportSnapshot(UID);
    expect(exported.days).toHaveLength(405);
    const page = await RegistryService.fetchOlderDays(UID, { cursorDate: exported.days[399].date });
    expect(page.items).toHaveLength(5);
  });
});
describe('remaining audit concurrency regressions', () => {
  it('makes empty stale days terminal so later days can reconcile', async () => {
    await seed();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const { writeBatch } = await import('firebase/firestore');
      const batch = writeBatch(context.firestore());
      for (let i = 0; i < 31; i++) {
        const date = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10);
        batch.set(doc(context.firestore(), 'users', UID, 'days', date), {
          date, status: 'open', counts: i === 30 ? { cig: 2 } : {},
          trackerSnapshots: i === 30 ? { cig: SmokingCalculator.buildTrackerSnapshot(cigConfig) } : {},
          aggregateCredit: i === 30 ? { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 } : { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
        });
      }
      await batch.commit();
    });
    await RegistryService.reconcileStaleDays(UID, '2026-02-01');
    await RegistryService.reconcileStaleDays(UID, '2026-02-01');
    expect((await dayDoc('2026-01-31')).status).toBe('closed');
    expect((await profile()).lifetimeAggregates.smokingUnits).toBe(2);
  });

  it('fences every scan input during smoking migration and resumes an expired lease', async () => {
    await seed();
    const { Timestamp } = await import('firebase/firestore');
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'users', UID), { smokingUnitsMigrated: false });
      await setDoc(doc(context.firestore(), 'users', UID, 'logs', 'zero_price'), {
        logDate: '2026-01-01', counts: { cig: 3 }, aggregateCredit: { saved: 0, wasted: 0, smokingUnits: 3, baselineSaved: 0 },
      });
      await setDoc(doc(context.firestore(), 'users', UID, 'days', '2026-01-02'), {
        date: '2026-01-02', counts: { cig: 2 },
        trackerSnapshots: { cig: SmokingCalculator.buildTrackerSnapshot(cigConfig) },
        aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 },
        status: 'open',
      });
    });
    await updateDoc(doc(holder.db, 'users', UID), { smokingMigrationLeaseId: 'scan', smokingMigrationLeaseUntil: Timestamp.fromMillis(Date.now() + 60000) });
    const other = testEnv.authenticatedContext(UID).firestore();
    await expect(setDoc(doc(other, 'users', UID, 'logs', 'race'), { logDate: '2026-01-01', counts: { cig: 1 } })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(updateDoc(doc(other, 'users', UID, 'configs', 'cig'), { type: 'SIMPLE' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(deleteDoc(doc(other, 'users', UID, 'logs', 'zero_price'))).rejects.toMatchObject({ code: 'permission-denied' });
    // DOM-03: the migration lease also fences every mutation that could move
    // `smokingUnits` between the migration's scan and its commit — a fold, a
    // historical edit, or a manual log. None may commit while the lease is held.
    await expect(RegistryService.closeDay(UID, '2026-01-02')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(RegistryService.updateHistoricalDay(UID, '2026-01-02', { cig: 1 })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(RegistryService.createManualEntry(UID, '2026-01-02', { cig: 1 }, 0.5, '2026-01-02')).rejects.toMatchObject({ code: 'permission-denied' });
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'users', UID), { smokingMigrationLeaseUntil: Timestamp.fromMillis(Date.now() - 1000) });
    });
    await RegistryService.migrateSmokingUnitsIfNeeded(UID);
    expect((await profile()).lifetimeAggregates.smokingUnits).toBe(3);
    expect((await profile()).smokingUnitsMigrated).toBe(true);
    expect((await profile()).smokingMigrationLeaseId).toBeUndefined();
  });

  it('keeps deletion fenced across interruption, retry and old Auth tokens', async () => {
    await seed();
    await RegistryService.createManualEntry(UID, '2026-01-01', { cig: 2 });
    await updateDoc(doc(holder.db, 'users', UID), { deleting: true });
    const other = testEnv.authenticatedContext(UID).firestore();
    await expect(setDoc(doc(other, 'users', UID, 'configs', 'new'), cigConfig)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(updateDoc(doc(other, 'users', UID), { unitPrice: 2 })).rejects.toMatchObject({ code: 'permission-denied' });
    await RegistryService.deleteAllUserData(UID);
    await RegistryService.deleteAllUserData(UID);
    expect(await profile()).toEqual({ deleting: true });
    for (const name of ['configs', 'logs', 'days', 'meta']) expect((await getDocs(collection(holder.db, 'users', UID, name))).empty).toBe(true);
    await expect(deleteDoc(doc(other, 'users', UID))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(other, 'users', UID, 'logs', 'late'), { logDate: '2026-01-01', counts: {} })).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('L-01 — day write revision (rev) contract against real rules', () => {
  const DATE = '2026-07-20';

  it('bumps rev on counter, close, historical edit and closed-day late writes', async () => {
    await seed();
    const first = await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(first.rev).toBe(1);
    expect((await dayDoc(DATE)).rev).toBe(1);

    const second = await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(second.rev).toBe(2);
    expect((await dayDoc(DATE)).rev).toBe(2);

    await RegistryService.closeDay(UID, DATE);
    expect((await dayDoc(DATE)).rev).toBe(3);

    await RegistryService.updateHistoricalDay(UID, DATE, { cig: 1 });
    expect((await dayDoc(DATE)).rev).toBe(4);

    const late = await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(late.rev).toBe(5);
    expect((await dayDoc(DATE)).rev).toBe(5);
  });

  it('assigns unique increasing revs under concurrent counter transactions', async () => {
    await seed();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5)),
    );
    const revs = results.map((r) => r.rev).sort((a, b) => a - b);
    expect(revs).toEqual([1, 2, 3, 4, 5]);
    const doc = await dayDoc(DATE);
    expect(doc.rev).toBe(5);
    expect(doc.counts.cig).toBe(5);
  });

  it('keeps old-client updates (no rev) compatible with a rev-bearing day', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    // Simulate an older client updating counts without knowing about rev.
    await updateDoc(doc(holder.db, 'users', UID, 'days', DATE), {
      counts: { cig: 2 }, updatedTrackerId: 'cig',
    });
    expect((await dayDoc(DATE)).rev).toBe(1);
    // The next new-client write continues the sequence.
    expect((await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5)).rev).toBe(2);
  });
});

describe('L-02 — tombstoned profile keeps migrations and reconciliation quiet', () => {
  it('migrateLegacyActiveCounts/migrateAvatarToProfileMeta complete without denied writes', async () => {
    // Minimal wipe marker with no schemaVersion (the DATA_WIPED_AUTH_REMAINED state).
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', UID), { deleting: true });
    });
    await expect(RegistryService.migrateLegacyActiveCounts(UID)).resolves.toBeUndefined();
    await expect(RegistryService.migrateAvatarToProfileMeta(UID)).resolves.toBeUndefined();
    expect(await profile()).toEqual({ deleting: true });
    // Still tombstoned: the rules continue to reject non-deleting writes.
    await expect(updateDoc(doc(holder.db, 'users', UID), { unitPrice: 2 })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('reconcileStaleDays leaves a tombstoned account untouched', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', UID), { deleting: true });
      await setDoc(doc(context.firestore(), 'users', UID, 'days', '2026-07-18'), {
        date: '2026-07-18', counts: { cig: 2 }, trackerSnapshots: {}, status: 'open',
      });
    });
    await expect(RegistryService.reconcileStaleDays(UID, '2026-07-21')).resolves.toBeUndefined();
    expect((await dayDoc('2026-07-18')).status).toBe('open');
    expect(await profile()).toEqual({ deleting: true });
  });
});

describe('DOM-02 — editing a tracker restamps the open day snapshot', () => {
  const DATE = '2026-07-20';

  it('refreshes the stamped snapshot + credit and close folds the post-edit valuation', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect((await dayDoc(DATE)).aggregateCredit).toEqual({ saved: 9, wasted: 1, smokingUnits: 1, baselineSaved: 0 });

    // Edit target 10 -> 20 and price 1 -> 2 while the day is open (no new tap).
    await RegistryService.updateProtocol(UID, 'cig', { limit: 20, pricePerUnit: 2 }, DATE, 0.5);
    const day = await dayDoc(DATE);
    expect(day.trackerSnapshots.cig.target).toBe(20);
    expect(day.trackerSnapshots.cig.unitPrice).toBe(2);
    expect(day.aggregateCredit).toEqual({ saved: 38, wasted: 2, smokingUnits: 1, baselineSaved: 0 });
    expect(day.rev).toBe(2);

    await RegistryService.closeDay(UID, DATE);
    const p = await profile();
    expect(p.lifetimeAggregates.wasted).toBeCloseTo(2);
    expect(p.lifetimeAggregates.saved).toBeCloseTo(38);
  });

  it('does not restamp a closed day', async () => {
    await seed();
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    await RegistryService.closeDay(UID, DATE);
    // Editing the tracker after close must not rewrite what the closed day meant.
    await RegistryService.updateProtocol(UID, 'cig', { limit: 20, pricePerUnit: 2 }, DATE, 0.5);
    const day = await dayDoc(DATE);
    expect(day.trackerSnapshots.cig.target).toBe(10);
    expect(day.aggregateCredit.saved).toBe(9);
  });
});
