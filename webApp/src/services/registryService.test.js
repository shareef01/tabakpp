import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { RegistryService, USER_SUBCOLLECTIONS, dayRev, nextDayRev, MAX_DAY_REV } from './registryService';
import { SmokingCalculator } from '../utils/smokingCalculator';

// In-memory Firestore fake. Only firebase/firestore is mocked; the real
// SmokingCalculator runs so these tests exercise the transaction orchestration
// (aggregate math, merge-delta, idempotency) end-to-end against the true domain
// math. Documents live in a flat Map keyed by slash-joined path.
const fake = vi.hoisted(() => {
  const store = new Map();
  // Records every orderBy(field, dir) the service issues, so tests can assert
  // which field a query orders by (AUD-002: export must order `days` by the
  // real `date` field, not a non-existent one that silently yields 0 docs).
  const orderByCalls = [];

  const snap = (path) => {
    const has = store.has(path);
    const data = has ? store.get(path) : undefined;
    return {
      id: path.split('/').pop(),
      exists: () => has,
      data: () => (has ? structuredClone(data) : undefined),
      ref: { __doc: true, path, id: path.split('/').pop() },
    };
  };

  // Mirrors Firestore's dot-path field updates ('a.b' sets nested a.b).
  const applyUpdate = (target, data) => {
    for (const [key, value] of Object.entries(data)) {
      if (value && value.__deleteField) {
        if (key.includes('.')) {
          const parts = key.split('.');
          let obj = target;
          for (let i = 0; i < parts.length - 1; i++) {
            if (typeof obj[parts[i]] !== 'object' || obj[parts[i]] === null) return;
            obj = obj[parts[i]];
          }
          delete obj[parts[parts.length - 1]];
        } else {
          delete target[key];
        }
        continue;
      }
      if (key.includes('.')) {
        const parts = key.split('.');
        let obj = target;
        for (let i = 0; i < parts.length - 1; i++) {
          if (typeof obj[parts[i]] !== 'object' || obj[parts[i]] === null) obj[parts[i]] = {};
          obj = obj[parts[i]];
        }
        obj[parts[parts.length - 1]] = value;
      } else {
        target[key] = value;
      }
    }
  };

  const collectionDocs = (collectionPath) => {
    const prefix = `${collectionPath}/`;
    const out = [];
    for (const key of store.keys()) {
      if (key.startsWith(prefix) && !key.slice(prefix.length).includes('/')) out.push(snap(key));
    }
    return out;
  };

  return { store, snap, applyUpdate, collectionDocs, orderByCalls };
});

vi.mock('firebase/firestore', async (importOriginal) => {
  const { Timestamp } = await importOriginal();
  const { store, snap, applyUpdate, collectionDocs, orderByCalls } = fake;

  const doc = (first, ...rest) => {
    if (rest.length === 0 && first && first.__collection) {
      const id = `auto_${Math.random().toString(36).slice(2, 10)}`;
      return { __doc: true, path: `${first.path}/${id}`, id };
    }
    return { __doc: true, path: rest.join('/'), id: rest[rest.length - 1] };
  };
  const collection = (_db, ...segs) => ({ __collection: true, path: segs.join('/') });
  const query = (ref) => ref;
  const orderBy = (field, dir) => { orderByCalls.push([field, dir]); return { __c: 'orderBy', field, dir }; };
  const where = () => ({ __c: 'where' });
  const limit = () => ({ __c: 'limit' });
  const startAfter = () => ({ __c: 'startAfter' });
  const serverTimestamp = () => '__ServerTimestamp__';

  const getDoc = async (ref) => snap(ref.path);
  const getDocs = async (ref) => {
    const docs = collectionDocs(ref.path);
    return { docs, empty: docs.length === 0, size: docs.length };
  };
  const setDoc = async (ref, data) => { store.set(ref.path, structuredClone(data)); };
  const updateDoc = async (ref, data) => {
    const cur = store.get(ref.path) || {};
    applyUpdate(cur, structuredClone(data));
    store.set(ref.path, cur);
  };
  const deleteDoc = async (ref) => { store.delete(ref.path); };

  const runTransaction = async (_db, fn) => {
    const tx = {
      // The real client SDK's Transaction.get takes a DocumentReference ONLY.
      // Handing it a Query/CollectionReference throws
      // "TypeError: Cannot read properties of undefined (reading 'path')"
      // because the SDK dereferences ref._key. This fake must refuse the same
      // shapes, or it silently blesses a call that always fails in production.
      get: async (ref) => {
        if (!ref || !ref.__doc) {
          throw new TypeError("Cannot read properties of undefined (reading 'path')");
        }
        return snap(ref.path);
      },
      set: (ref, data) => { store.set(ref.path, structuredClone(data)); return tx; },
      update: (ref, data) => {
        const cur = store.get(ref.path);
        if (cur === undefined) throw new Error(`No document to update: ${ref.path}`);
        applyUpdate(cur, structuredClone(data));
        return tx;
      },
      delete: (ref) => { store.delete(ref.path); return tx; },
    };
    return fn(tx);
  };

  const writeBatch = () => {
    const ops = [];
    return {
      update: (ref, data) => ops.push(() => {
        const cur = store.get(ref.path) || {};
        applyUpdate(cur, structuredClone(data));
        store.set(ref.path, cur);
      }),
      set: (ref, data) => ops.push(() => store.set(ref.path, structuredClone(data))),
      delete: (ref) => ops.push(() => store.delete(ref.path)),
      commit: async () => { ops.forEach((op) => op()); },
    };
  };

  const onSnapshot = () => () => {};
  const deleteField = () => ({ __deleteField: true });

  return {
    doc, collection, query, orderBy, where, limit, startAfter, serverTimestamp, deleteField, Timestamp,
    getDoc, getDocs, getDocsFromServer: getDocs, setDoc, updateDoc, deleteDoc, runTransaction, writeBatch, onSnapshot,
  };
});

// --- fixtures & helpers ---------------------------------------------------

const UID = 'u1';
const USER_PATH = `users/${UID}`;

// cig: smoking, €1.00, limit 10 · ryo: smoking, €0.50, limit 5
const CIG = { id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 1.0 };

// Clone like Firestore does: the fake applies updates in place, so storing the
// caller's fixture object directly let one test mutate the shared CIG constant
// and corrupt later tests.
const seedUser = (data) => fake.store.set(USER_PATH, structuredClone(data));
const seedConfig = (c) => fake.store.set(`${USER_PATH}/configs/${c.id}`, structuredClone(c));
const seedLog = (l) => fake.store.set(`${USER_PATH}/logs/${l.id}`, structuredClone(l));
const seedDay = (date, data) => fake.store.set(`${USER_PATH}/days/${date}`, structuredClone({ date, ...data }));
const userDoc = () => fake.store.get(USER_PATH);
const logDoc = (id) => fake.store.get(`${USER_PATH}/logs/${id}`);
const dayDoc = (date) => fake.store.get(`${USER_PATH}/days/${date}`);
const metaDoc = () => fake.store.get(`${USER_PATH}/meta/profile`);
const logPaths = () => [...fake.store.keys()].filter((k) => k.startsWith(`${USER_PATH}/logs/`));

const baseAgg = () => ({ saved: 50, wasted: 50, smokingUnits: 50 });

beforeEach(() => fake.store.clear());

// --- tests ----------------------------------------------------------------

describe('RegistryService.adjustCounter (dated daily-document model — item 1 P0 fix)', () => {
  const DATE = '2026-07-20';
  beforeEach(() => { seedConfig(CIG); seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 }); });

  it('creates the day doc under the given tracking date on the first tap', async () => {
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    const d = dayDoc(DATE);
    expect(d.counts).toEqual({ cig: 1 });
    expect(d.status).toBe('open');
    expect(d.trackerSnapshots.cig).toMatchObject({ target: 10, unitPrice: 1.0 });
    expect(d.aggregateCredit.wasted).toBeCloseTo(1);
  });

  it('increments an existing day doc for the same date', async () => {
    seedDay(DATE, { counts: { cig: 3 }, trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } }, status: 'open' });
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(dayDoc(DATE).counts.cig).toBe(4);
  });

  it('clamps a decrement at zero', async () => {
    seedDay(DATE, { counts: { cig: 1 }, trackerSnapshots: {}, status: 'open' });
    await RegistryService.adjustCounter(UID, 'cig', -5, DATE, 0.5);
    expect(dayDoc(DATE).counts.cig).toBe(0);
  });

  it('keeps a zero-valued key after increment-then-decrement (a loaded zero is never an empty map)', async () => {
    // This is what makes the AUD-001 overlay fallback safe: a genuine zero is
    // stored as {cig: 0} (key present), so the client overlay for today is
    // non-empty and authoritative — it can never be mistaken for "not loaded".
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    await RegistryService.adjustCounter(UID, 'cig', -1, DATE, 0.5);
    const counts = dayDoc(DATE).counts;
    expect(counts).toEqual({ cig: 0 });
    expect(Object.keys(counts).length).toBeGreaterThan(0);
  });

  it('never writes to users/{uid} — the hot path is fully decoupled from the profile (item 12)', async () => {
    const before = { ...userDoc() };
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(userDoc()).toEqual(before);
  });

  it('a count typed for an explicit prior date lands on that date, not "today" — the actual rollover fix', async () => {
    // Simulates: app was closed across the tracking-day rollover; when it
    // reopens, the caller still computes and passes yesterday's date for any
    // write logically attributed to it. There is no shared mutable bucket
    // that could have carried it into today instead.
    await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-19', 0.5);
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(dayDoc('2026-07-19').counts).toEqual({ cig: 1 });
    expect(dayDoc(DATE).counts).toEqual({ cig: 1 });
  });

  it('throws when the tracker config is missing', async () => {
    await expect(RegistryService.adjustCounter(UID, 'ghost', 1, DATE, 0.5)).rejects.toThrow('CONFIG_NOT_FOUND');
  });

  it('throws on an invalid tracking date rather than silently misfiling the count', async () => {
    await expect(RegistryService.adjustCounter(UID, 'cig', 1, 'not-a-date', 0.5)).rejects.toThrow('INVALID_TRACKING_DATE');
  });

  // TABAK-001 lets a closed day stamp a tracker on its first late tap, but a
  // tracker that already has a count and no stamp is pre-stamp legacy data:
  // stamping it would price those units at today's config, so it's refused.
  it('refuses a late tap for a tracker whose count on the closed day has no stamp (legacy)', async () => {
    seedDay(DATE, { counts: { cig: 5 }, trackerSnapshots: {}, status: 'closed', foldedIntoLifetime: true });
    await expect(RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5)).rejects.toThrow('DAY_CLOSED_NO_SNAPSHOT');
    expect(dayDoc(DATE).counts).toEqual({ cig: 5 });
  });

  it('refreshing the snapshot on every tap does not let a later config edit rewrite an earlier tap\'s meaning', async () => {
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5); // target 10, €1.00
    seedConfig({ ...CIG, limit: 2, pricePerUnit: 5 }); // tracker edited mid-day
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5); // this tap's snapshot reflects the edit
    const credit = dayDoc(DATE).aggregateCredit;
    // Only the CURRENT (just-refreshed) snapshot is stored per tracker — this
    // documents that a same-day edit affects the whole day's stamp (the day
    // is still genuinely "in progress"), unlike a CLOSED day, which rules
    // forbid from ever changing its trackerSnapshots (see firestore.rules).
    expect(dayDoc(DATE).trackerSnapshots.cig.target).toBe(2);
    expect(credit.wasted).toBeCloseTo(10); // 2 units * €5
  });
});

describe('day revision (rev) contract — L-01', () => {
  const DATE = '2026-07-20';
  beforeEach(() => { seedConfig(CIG); seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 }); });

  it('returns the committed rev from adjustCounter and bumps it monotonically', async () => {
    const first = await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(first).toMatchObject({ rev: 1, counts: { cig: 1 } });
    expect(dayDoc(DATE).rev).toBe(1);

    const second = await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(second.rev).toBe(2);
    expect(dayDoc(DATE).rev).toBe(2);
  });

  it('continues from an existing document rev (including old docs without the field)', async () => {
    seedDay(DATE, { counts: { cig: 1 }, trackerSnapshots: {}, status: 'open', rev: 7 });
    expect((await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5)).rev).toBe(8);

    seedDay('2026-07-19', { counts: { cig: 1 }, trackerSnapshots: {}, status: 'open' });
    expect((await RegistryService.adjustCounter(UID, 'cig', 1, '2026-07-19', 0.5)).rev).toBe(1);
  });

  it('bumps rev on a closed-day late write and returns it', async () => {
    seedDay(DATE, {
      counts: { cig: 2 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } },
      aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 },
      status: 'closed', foldedIntoLifetime: true, rev: 3,
    });
    const result = await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(result.rev).toBe(4);
    expect(dayDoc(DATE).counts.cig).toBe(3);
    expect(dayDoc(DATE).rev).toBe(4);
  });

  it('a no-op late write (minus on an unstamped tracker) reports the current rev without writing', async () => {
    seedDay(DATE, {
      counts: {},
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } },
      status: 'closed', foldedIntoLifetime: true, rev: 5,
    });
    const result = await RegistryService.adjustCounter(UID, 'cig', -1, DATE, 0.5);
    expect(result.rev).toBe(5);
    expect(dayDoc(DATE).rev).toBe(5);
  });

  it('bumps rev on closeDay, updateHistoricalDay, deleteProtocol and legacy migration day writes', async () => {
    const snap = { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } };
    seedDay(DATE, { counts: { cig: 2 }, trackerSnapshots: snap, status: 'open', rev: 2 });
    await RegistryService.closeDay(UID, DATE);
    expect(dayDoc(DATE).rev).toBe(3);

    await RegistryService.updateHistoricalDay(UID, DATE, { cig: 3 });
    expect(dayDoc(DATE).rev).toBe(4);

    seedDay('2026-07-18', { counts: { cig: 1 }, trackerSnapshots: snap, status: 'open', rev: 1 });
    await RegistryService.deleteProtocol(UID, 'cig', '2026-07-18');
    expect(dayDoc('2026-07-18').rev).toBe(2);
  });

  it('migrateLegacyActiveCounts bumps rev on the day it creates (and cleans up without a day write)', async () => {
    seedConfig(CIG);
    seedUser({ activeCounts: { cig: 2 }, dayStartHour: 6, lifetimeAggregates: baseAgg(), schemaVersion: 1 });
    await RegistryService.migrateLegacyActiveCounts(UID);
    const date = SmokingCalculator.getTrackingDate(new Date(), 6);
    // Two writes: the claim (rev 1) and the completion stamp (rev 2).
    expect(dayDoc(date).rev).toBe(2);
    expect(dayDoc(date).legacyMigrationApplied).toBe(true);
  });
});

describe('tombstoned profile — migrations and reconciliation stay quiet (L-02)', () => {
  it('migrateLegacyActiveCounts does not attempt a rules-denied write on a tombstone', async () => {
    // Wiped account whose Auth deletion failed: minimal marker, no schemaVersion.
    seedUser({ deleting: true });
    await RegistryService.migrateLegacyActiveCounts(UID);
    // Before the guard this threw (real rules deny non-deleting updates) or
    // wrote schemaVersion onto the tombstone. Neither may happen.
    expect(userDoc()).toEqual({ deleting: true });
  });

  it('migrateAvatarToProfileMeta ignores a tombstoned profile', async () => {
    seedUser({ deleting: true, avatar: 'data:legacy' });
    await RegistryService.migrateAvatarToProfileMeta(UID);
    expect(userDoc()).toEqual({ deleting: true, avatar: 'data:legacy' });
    expect(metaDoc()).toBeUndefined();
  });

  it('reconcileStaleDays stops without writing when the profile is tombstoned', async () => {
    seedUser({ deleting: true });
    seedDay('2026-07-18', { counts: { cig: 2 }, trackerSnapshots: {}, status: 'open' });
    await RegistryService.reconcileStaleDays(UID, '2026-07-21');
    expect(dayDoc('2026-07-18').status).toBe('open');
    expect(userDoc()).toEqual({ deleting: true });
  });

  it('matches a live account: reconcile still closes stale days', async () => {
    seedUser({ lifetimeAggregates: baseAgg(), schemaVersion: 2 });
    seedDay('2026-07-18', { counts: { cig: 2 }, trackerSnapshots: {}, aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 0 }, status: 'open' });
    await RegistryService.reconcileStaleDays(UID, '2026-07-21');
    expect(dayDoc('2026-07-18').status).toBe('closed');
  });
});

describe('updateProtocol — open-day snapshot restamp (DOM-02)', () => {
  const DATE = '2026-07-20';
  const snap = { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } };
  beforeEach(() => { seedConfig(CIG); seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 }); });

  it('restamps today\'s open-day snapshot and credit so close folds the post-edit valuation', async () => {
    await RegistryService.adjustCounter(UID, 'cig', 1, DATE, 0.5);
    expect(dayDoc(DATE).aggregateCredit).toEqual({ wasted: 1, saved: 9, smokingUnits: 1, baselineSaved: 0 });

    await RegistryService.updateProtocol(UID, 'cig', { limit: 20, pricePerUnit: 2 }, DATE, 0.5);

    const day = dayDoc(DATE);
    expect(day.trackerSnapshots.cig).toMatchObject({ target: 20, unitPrice: 2 });
    expect(day.aggregateCredit).toEqual({ wasted: 2, saved: 38, smokingUnits: 1, baselineSaved: 0 });
    expect(day.rev).toBe(2);

    await RegistryService.closeDay(UID, DATE);
    expect(userDoc().lifetimeAggregates.wasted).toBeCloseTo(52); // 50 + 2, not 50 + 1
    expect(userDoc().lifetimeAggregates.saved).toBeCloseTo(88); // 50 + 38, not 50 + 9
  });

  it('never restamps a closed day (historical snapshot stays frozen)', async () => {
    seedDay(DATE, {
      counts: { cig: 1 }, trackerSnapshots: snap, status: 'closed', foldedIntoLifetime: true, rev: 4,
      aggregateCredit: { saved: 9, wasted: 1, smokingUnits: 1, baselineSaved: 0 },
    });
    await RegistryService.updateProtocol(UID, 'cig', { limit: 20, pricePerUnit: 2 }, DATE, 0.5);
    const day = dayDoc(DATE);
    expect(day.trackerSnapshots.cig.target).toBe(10);
    expect(day.aggregateCredit.saved).toBe(9);
    expect(day.rev).toBe(4);
    expect(dayDoc(DATE).counts.cig).toBe(1);
  });

  it('leaves other days alone and updates only the config when no tracking date is given', async () => {
    seedDay('2026-07-18', {
      counts: { cig: 1 }, trackerSnapshots: snap, status: 'open', rev: 1,
      aggregateCredit: { saved: 9, wasted: 1, smokingUnits: 1, baselineSaved: 0 },
    });
    await RegistryService.updateProtocol(UID, 'cig', { limit: 20, pricePerUnit: 2 }, null, 0.5);
    expect(dayDoc('2026-07-18').trackerSnapshots.cig.target).toBe(10);
    expect(dayDoc('2026-07-18').rev).toBe(1);
    // Config itself is updated.
    expect(fake.store.get(`${USER_PATH}/configs/cig`).limit).toBe(20);
  });
});

describe('RegistryService.closeDay', () => {
  const DATE = '2026-07-20';
  beforeEach(() => { seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 }); });

  it('throws only when there is no day doc to close', async () => {
    await expect(RegistryService.closeDay(UID, DATE)).rejects.toThrow('NOTHING_TO_ARCHIVE');
  });

  it('folds a valid zero-count day instead of leaving it open forever (AUD-006)', async () => {
    // A day incremented then decremented to 0 (or whose only tracker was
    // removed) is still a recorded day, and its stamped credit still carries the
    // target-based `saved`. Closing it must fold that credit, not throw.
    seedDay(DATE, {
      counts: { cig: 0 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } },
      aggregateCredit: { saved: 10, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
      status: 'open',
    });

    // PR83 contract: an explicit user "End day" with nothing open throws;
    // the reconcile pass (allowEmpty=true) is what closes zero-count days.
    await expect(RegistryService.closeDay(UID, DATE)).rejects.toThrow('NOTHING_TO_ARCHIVE');
    await RegistryService.closeDay(UID, DATE, true);

    const d = dayDoc(DATE);
    expect(d.status).toBe('closed');
    expect(d.foldedIntoLifetime).toBe(true);
    expect(userDoc().lifetimeAggregates.saved).toBeCloseTo(60); // 50 + 10
  });

  it('folds the stamped credit into lifetimeAggregates and marks the day closed', async () => {
    seedDay(DATE, {
      counts: { cig: 8 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true, baseline: 20 } },
      aggregateCredit: { saved: 2, wasted: 8, smokingUnits: 8, baselineSaved: 12 },
      status: 'open',
    });

    await RegistryService.closeDay(UID, DATE);

    const d = dayDoc(DATE);
    expect(d.status).toBe('closed');
    expect(d.foldedIntoLifetime).toBe(true);
    const u = userDoc();
    expect(u.lifetimeAggregates.saved).toBeCloseTo(52);
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(58);
    expect(u.lifetimeAggregates.baselineSaved).toBeCloseTo(12);
  });

  it('is idempotent — closing an already-folded day never double-credits', async () => {
    seedDay(DATE, {
      counts: { cig: 8 },
      trackerSnapshots: {},
      aggregateCredit: { saved: 2, wasted: 8, smokingUnits: 8, baselineSaved: 0 },
      status: 'closed',
      foldedIntoLifetime: true,
    });
    await RegistryService.closeDay(UID, DATE);
    expect(userDoc().lifetimeAggregates).toEqual(baseAgg());
  });
});

describe('RegistryService.reconcileStaleDays (item 1 — correctness without "End day" or the app being open)', () => {
  it('closes a still-open day once the tracking date has moved past it', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    seedDay('2026-07-18', {
      counts: { cig: 4 },
      trackerSnapshots: {},
      aggregateCredit: { saved: 1, wasted: 4, smokingUnits: 4, baselineSaved: 0 },
      status: 'open',
    });

    // Days later, any client (this one included) observes "today" has moved on.
    await RegistryService.reconcileStaleDays(UID, '2026-07-21');

    expect(dayDoc('2026-07-18').status).toBe('closed');
    expect(userDoc().lifetimeAggregates.wasted).toBeCloseTo(54);
  });

  it('never touches the current open day', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    seedDay('2026-07-21', { counts: { cig: 1 }, trackerSnapshots: {}, aggregateCredit: { saved: 0, wasted: 1, smokingUnits: 1, baselineSaved: 0 }, status: 'open' });
    await RegistryService.reconcileStaleDays(UID, '2026-07-21');
    expect(dayDoc('2026-07-21').status).toBe('open');
  });

  it('drains a backlog larger than the old fixed limit(30) window (AUD-010)', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    const dates = [];
    for (let i = 0; i < 45; i += 1) {
      const d = new Date(Date.UTC(2026, 4, 1 + i)); // 2026-05-01 ..
      const date = d.toISOString().slice(0, 10);
      dates.push(date);
      seedDay(date, {
        counts: { cig: 1 },
        trackerSnapshots: {},
        aggregateCredit: { saved: 0, wasted: 1, smokingUnits: 1, baselineSaved: 0 },
        status: 'open',
      });
    }

    await RegistryService.reconcileStaleDays(UID, '2026-07-21');

    const stillOpen = dates.filter((date) => dayDoc(date)?.status === 'open');
    expect(stillOpen).toEqual([]);
    // 45 stale days × €1 wasted folded in exactly once (idempotent close).
    expect(userDoc().lifetimeAggregates.wasted).toBeCloseTo(50 + 45);
  });
});

describe('RegistryService.updateHistoricalDay', () => {
  it('recomputes the stamped credit from the day\'s own snapshot, never from live config', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    seedDay('2026-07-10', {
      counts: { cig: 4 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } },
      aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 0 },
      status: 'closed',
      foldedIntoLifetime: true,
    });
    // Live config has since changed drastically — must not affect this edit.
    seedConfig({ ...CIG, limit: 1000, pricePerUnit: 999 });

    await RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 9 });

    const d = dayDoc('2026-07-10');
    expect(d.counts).toEqual({ cig: 9 });
    expect(d.aggregateCredit).toEqual({ wasted: 9, saved: 1, smokingUnits: 9, baselineSaved: 0 });
    const u = userDoc();
    expect(u.lifetimeAggregates.saved).toBeCloseTo(45); // 50 - 6 + 1
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(55); // 50 - 4 + 9
  });

  it('never adds or changes a trackerSnapshot entry for the edited day', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    seedDay('2026-07-10', {
      counts: {},
      trackerSnapshots: {},
      aggregateCredit: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
      status: 'closed',
      foldedIntoLifetime: true,
    });
    await expect(RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 5 })).rejects.toThrow('HISTORICAL_PRICE_UNAVAILABLE');
    const d = dayDoc('2026-07-10');
    expect(d.counts).toEqual({});
    expect(d.trackerSnapshots).toEqual({}); // no snapshot -> $0 contribution, not fabricated
    expect(d.aggregateCredit).toEqual({ wasted: 0, saved: 0, smokingUnits: 0, baselineSaved: 0 });
  });

  it('preserves explicit zero counts for existing historical trackers (F-03 LEGACY)', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    seedDay('2026-07-10', {
      counts: { cig: 4 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true, baseline: 15 } },
      aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 11 },
      status: 'closed',
      foldedIntoLifetime: true,
    });

    await RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 0 });

    const d = dayDoc('2026-07-10');
    expect(d.counts).toEqual({ cig: 0 });
    expect(d.aggregateCredit).toEqual({ saved: 10, wasted: 0, smokingUnits: 0, baselineSaved: 15 });
    expect(userDoc().lifetimeAggregates.saved).toBe(54); // 50 - 6 + 10
  });

  it('ignores zero-count fields for trackers absent from both historical counts and historical snapshots, while rejecting positive counts (F-03 LEGACY)', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    seedDay('2026-07-10', {
      counts: { cig: 4 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } },
      aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 0 },
      status: 'closed',
      foldedIntoLifetime: true,
    });

    // Zero count for a newly added tracker `newVape` (not on this historical day) is ignored.
    await RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 6, newVape: 0 });
    expect(dayDoc('2026-07-10').counts).toEqual({ cig: 6 });
    expect(dayDoc('2026-07-10').aggregateCredit.saved).toBe(4);

    // Positive count for `newVape` without a historical snapshot is still rejected.
    await expect(
      RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 6, newVape: 2 })
    ).rejects.toThrow('HISTORICAL_PRICE_UNAVAILABLE');
  });

  it('does not reject a historical edit because an unrelated zero-target/unreferenced snapshot lacks unitPrice (F-03 LEGACY)', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    seedDay('2026-07-10', {
      counts: { cig: 4 },
      trackerSnapshots: {
        cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true },
        unrelated: { target: 0, baseline: null, unitPrice: null, type: 'SIMPLE', isFinanciallyTracked: true },
      },
      aggregateCredit: { saved: 6, wasted: 4, smokingUnits: 4, baselineSaved: 0 },
      status: 'closed',
      foldedIntoLifetime: true,
    });

    await RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 3 });
    expect(dayDoc('2026-07-10').counts).toEqual({ cig: 3 });
    expect(dayDoc('2026-07-10').aggregateCredit.saved).toBe(7);
  });
});

describe('RegistryService.migrateLegacyActiveCounts (item 1 — activeCounts migration)', () => {
  it('folds legacy activeCounts into the tracking date getTrackingDate would pick right now', async () => {
    seedConfig(CIG);
    seedUser({ activeCounts: { cig: 3 }, dayStartHour: 6, lifetimeAggregates: baseAgg(), schemaVersion: 1 });

    await RegistryService.migrateLegacyActiveCounts(UID);

    const expectedDate = SmokingCalculator.getTrackingDate(new Date(), 6);
    const d = dayDoc(expectedDate);
    expect(d.counts).toEqual({ cig: 3 });
    expect(d.trackerSnapshots.cig).toMatchObject({ target: 10 });
    expect(userDoc().schemaVersion).toBe(2);
    expect(userDoc().activeCounts).toBeUndefined();
  });

  it('is idempotent — a second run is a no-op', async () => {
    seedUser({ schemaVersion: 2, activeCounts: { cig: 3 } });
    await RegistryService.migrateLegacyActiveCounts(UID);
    const date = SmokingCalculator.getTrackingDate(new Date(), 6);
    await RegistryService.migrateLegacyActiveCounts(UID);
    expect(userDoc().activeCounts).toBeUndefined();
    expect(dayDoc(date).counts.cig).toBe(3);
  });

  it('marks the account current without creating a day doc when there is nothing to migrate', async () => {
    seedUser({ activeCounts: {}, schemaVersion: 1 });
    await RegistryService.migrateLegacyActiveCounts(UID);
    expect(userDoc().schemaVersion).toBe(2);
  });

  it('merges into an existing open day doc rather than overwriting it', async () => {
    seedConfig(CIG);
    const expectedDate = SmokingCalculator.getTrackingDate(new Date(), 6);
    seedDay(expectedDate, { counts: { cig: 2 }, trackerSnapshots: {}, status: 'open' });
    seedUser({ activeCounts: { cig: 3 }, dayStartHour: 6, schemaVersion: 1, lifetimeAggregates: baseAgg() });

    await RegistryService.migrateLegacyActiveCounts(UID);

    expect(dayDoc(expectedDate).counts).toEqual({ cig: 5 });
  });

  // The FILTERING half of the count contract: `activeCounts` is stored state an
  // old client may have written, so unusable entries are dropped rather than
  // blocking the migration forever (a rules-denied write here would strand the
  // account on the legacy schema). Only caller-supplied input is rejected.
  it('drops unusable entries from stored legacy counts instead of stranding the migration', async () => {
    seedConfig(CIG);
    const expectedDate = SmokingCalculator.getTrackingDate(new Date(), 6);
    seedUser({
      activeCounts: { cig: 3, fractional: 2.5, negative: -4, huge: 10_001, 'bad key!': 2 },
      dayStartHour: 6,
      schemaVersion: 1,
      lifetimeAggregates: baseAgg(),
    });

    await RegistryService.migrateLegacyActiveCounts(UID);

    expect(dayDoc(expectedDate).counts).toEqual({ cig: 3 });
    expect(userDoc().schemaVersion).toBe(2);
  });
});

describe('RegistryService.migrateAvatarToProfileMeta / updateAvatar (item 12)', () => {
  it('copies the legacy avatar into meta/profile and clears the root field', async () => {
    seedUser({ avatar: 'data:legacy' });
    await RegistryService.migrateAvatarToProfileMeta(UID);
    expect(metaDoc().avatar).toBe('data:legacy');
    expect(userDoc().avatar).toBeUndefined();
  });

  it('is a no-op when there is no legacy avatar', async () => {
    seedUser({ name: 'x' });
    await RegistryService.migrateAvatarToProfileMeta(UID);
    expect(metaDoc()).toBeUndefined();
  });

  it('updateAvatar writes only to meta/profile, never to the counter-adjacent profile doc', async () => {
    seedUser({ name: 'x' });
    await RegistryService.updateAvatar(UID, 'data:new');
    expect(metaDoc().avatar).toBe('data:new');
  });
});

describe('RegistryService.deleteProtocol (item 2 — deletion must not corrupt history)', () => {
  it('removes the tracker from today\'s still-open day but leaves a closed day\'s snapshot untouched', async () => {
    seedConfig(CIG);
    seedDay('2026-07-20', { counts: { cig: 4 }, trackerSnapshots: { cig: { target: 10, type: 'CIGARETTE', unitPrice: 1, isFinanciallyTracked: true } }, status: 'open' });
    seedDay('2026-07-10', { counts: { cig: 9 }, trackerSnapshots: { cig: { target: 10, type: 'CIGARETTE', unitPrice: 1, isFinanciallyTracked: true } }, status: 'closed', foldedIntoLifetime: true });
    seedUser({});

    await RegistryService.deleteProtocol(UID, 'cig', '2026-07-20');

    expect(dayDoc('2026-07-20').counts).toEqual({});
    expect(dayDoc('2026-07-20').trackerSnapshots).toEqual({});
    // The closed historical day keeps its name/target/price snapshot forever.
    expect(dayDoc('2026-07-10').counts).toEqual({ cig: 9 });
    expect(dayDoc('2026-07-10').trackerSnapshots.cig).toMatchObject({ target: 10 });
    expect(fake.store.has(`${USER_PATH}/configs/cig`)).toBe(false);
  });
});

describe('RegistryService.deleteAllUserData', () => {
  it('removes personal data while retaining the deletion fence', async () => {
    seedUser({ name: 'X' });
    seedConfig(CIG);
    seedLog({ id: '2026-07-20_DAY', logDate: '2026-07-20', counts: { cig: 1 } });
    seedDay('2026-07-21', { counts: { cig: 1 }, status: 'open' });
    fake.store.set(`${USER_PATH}/meta/profile`, { avatar: 'x' });
    fake.store.set(`${USER_PATH}/dailyFinancials/2026-07-21`, { date: '2026-07-21' });
    fake.store.set(`${USER_PATH}/financialOperations/op1`, { operationId: 'op1' });

    await RegistryService.deleteAllUserData(UID);

    expect(userDoc()).toEqual({ deleting: true });
    expect(fake.store.has(`${USER_PATH}/configs/cig`)).toBe(false);
    expect(logPaths()).toHaveLength(0);
    expect(dayDoc('2026-07-21')).toBeUndefined();
    expect(metaDoc()).toBeUndefined();
    expect(fake.store.has(`${USER_PATH}/dailyFinancials/2026-07-21`)).toBe(false);
    expect(fake.store.has(`${USER_PATH}/financialOperations/op1`)).toBe(false);
  });

  it('wipes every subcollection firestore.rules defines under users/{uid}', () => {
    // Firestore does not cascade deletes: a subcollection added to the rules
    // but not to the wipe list silently survives account deletion.
    // AUD-016 exception: `trustedOperations`, `trustedDeletedLogs` and
    // `trustedRateLimits` are server-only namespaces — clients cannot touch them (rules deny unconditionally),
    // a LEGACY account can never own any, and locked accounts (the only ones
    // that can) delete via deleteAccountData's Admin recursiveDelete, which
    // removes the whole users/{uid} subtree. Listing them in the client wipe
    // would only make the wipe fail with permission-denied. The assertion
    // below still pins the namespaces to the rules so a rename is caught.
    const rules = readFileSync('../firestore.rules', 'utf8');
    const defined = [...rules.matchAll(/^ {6}match \/(\w+)\/\{\w+\}/gm)].map((m) => m[1]);
    expect(defined.length).toBeGreaterThan(0);
    expect(defined).toContain('trustedOperations');
    expect(defined).toContain('trustedDeletedLogs');
    expect(defined).toContain('trustedRateLimits');
    const serverOnly = ['trustedOperations', 'trustedDeletedLogs', 'trustedRateLimits'];
    const clientWipeable = defined.filter((c) => !serverOnly.includes(c));
    expect([...USER_SUBCOLLECTIONS].sort()).toEqual([...clientWipeable].sort());
  });
});

describe('RegistryService.updateProfileSettings', () => {
  it('writes allowlisted settings and strips legacy eco keys / counter fields', async () => {
    seedUser({
      name: 'Old',
      accent: '#111',
      activeCounts: { cig: 4 },
      lifetimeAggregates: baseAgg(),
      ecoMode: 'RETAIL',
      retailPrice: 8,
      retailQty: 20,
      ryoPrice: 6.5,
      ryoYield: 60,
      unitPrice: 0.4
    });

    await RegistryService.updateProfileSettings(UID, {
      name: 'New',
      purchaseType: 'POUCH',
      pouchPrice: 10,
      estimatedYield: 50,
      unitPrice: 0.2,
      activeCounts: { cig: 99 },
      lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0 },
      ecoMode: 'RYO'
    });

    const doc = userDoc();
    expect(doc.name).toBe('New');
    expect(doc.purchaseType).toBe('POUCH');
    expect(doc.pouchPrice).toBe(10);
    expect(doc.estimatedYield).toBe(50);
    expect(doc.unitPrice).toBe(0.2);
    expect(doc.activeCounts).toEqual({ cig: 4 });
    expect(doc.lifetimeAggregates).toEqual(baseAgg());
    expect(doc.ecoMode).toBeUndefined();
    expect(doc.retailPrice).toBeUndefined();
    expect(doc.retailQty).toBeUndefined();
    expect(doc.ryoPrice).toBeUndefined();
    expect(doc.ryoYield).toBeUndefined();
  });

  // Regression: unitsPerPack was not persisted, so both clients re-derived the
  // pack price as unitPrice * 20. A user who bought 25s saved 11.00/25 and saw
  // 8.80 (0.44 * 20) on the next load. The quantity has to survive the write.
  it('persists unitsPerPack so the pack price survives a reload', async () => {
    seedUser({ unitPrice: 0.5, unitsPerPack: 20, activeCounts: {}, lifetimeAggregates: baseAgg() });

    await RegistryService.updateProfileSettings(UID, {
      purchaseType: 'PACK',
      unitPrice: 11 / 25,
      unitsPerPack: 25
    });

    const doc = userDoc();
    expect(doc.unitsPerPack).toBe(25);
    // The editor rebuilds the displayed pack price from unitPrice * unitsPerPack.
    expect(Number((doc.unitPrice * doc.unitsPerPack).toFixed(2))).toBe(11);
  });

  it('leaves unitsPerPack untouched when a POUCH save omits it', async () => {
    seedUser({ unitPrice: 0.5, unitsPerPack: 25, activeCounts: {}, lifetimeAggregates: baseAgg() });

    await RegistryService.updateProfileSettings(UID, {
      purchaseType: 'POUCH',
      pouchPrice: 6.5,
      estimatedYield: 60,
      unitPrice: 6.5 / 60
    });

    expect(userDoc().unitsPerPack).toBe(25);
  });
});

// NOTE: the old activeCounts/logs-based `endDay` (archive-into-`{date}_DAY`,
// merge-on-second-end-day) is superseded by the dated daily-document model —
// see the `RegistryService.closeDay` and `RegistryService.adjustCounter`
// describe blocks above, which cover the same invariants (idempotent
// close, no double-crediting) against `days/{date}` instead.

describe('RegistryService.updateHistoricalLog', () => {
  beforeEach(() => { seedConfig(CIG); });

  it('adjusts aggregates by the financial delta', async () => {
    seedLog({ trackerSnapshots: { cig: SmokingCalculator.buildTrackerSnapshot(CIG, 0.5) }, id: '2026-07-10_DAY', logDate: '2026-07-10', counts: { cig: 4 }, origin: 'DAY_RESET' });
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });

    await RegistryService.updateHistoricalLog(UID, '2026-07-10_DAY', { cig: 9 });

    const u = userDoc();
    // old{cig:4}: saved 6 wasted 4 units 4 · new{cig:9}: saved 1 wasted 9 units 9
    expect(u.lifetimeAggregates.saved).toBeCloseTo(45); // 50 - 6 + 1
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(55); // 50 - 4 + 9
    expect(u.lifetimeAggregates.smokingUnits).toBe(55);
    expect(logDoc('2026-07-10_DAY').counts).toEqual({ cig: 9 });
  });

  it('throws when the target log is missing', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    await expect(RegistryService.updateHistoricalLog(UID, 'nope', { cig: 1 })).rejects.toThrow('LOG_NOT_FOUND');
  });

  // CONTRACT CHANGE (AUDIT-2026-10): this path used to FILTER the three bad
  // values away and write `counts: {}` — i.e. a caller bug silently zeroed the
  // record's consumption (and its stamped credit). User-supplied counts are now
  // REJECTED with a legible domain error and nothing is written. The filtering
  // behaviour still applies where it belongs — to STORED/legacy state; see
  // "drops unusable entries from stored legacy counts" below.
  it('rejects non-finite, negative, and excessive counts instead of silently zeroing the row', async () => {
    seedLog({ trackerSnapshots: { cig: SmokingCalculator.buildTrackerSnapshot(CIG, 0.5) }, id: 'L1', logDate: '2026-07-10', counts: { cig: 1 }, origin: 'DAY_RESET' });
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });

    await expect(RegistryService.updateHistoricalLog(UID, 'L1', {
      cig: Number.POSITIVE_INFINITY,
      negative: -1,
      excessive: 10_001,
    })).rejects.toThrow('INVALID_COUNT');

    expect(logDoc('L1').counts).toEqual({ cig: 1 });
    expect(userDoc().lifetimeAggregates).toEqual(baseAgg());
  });

  it('preserves counts for deleted trackers when editing live config values', async () => {
    seedLog({
      id: '2026-07-10_DAY',
      logDate: '2026-07-10',
      counts: { cig: 4, retired: 7 },
      trackerSnapshots: { cig: SmokingCalculator.buildTrackerSnapshot(CIG, 0.5), retired: { target: 0, unitPrice: 0, type: 'SIMPLE', isFinanciallyTracked: false } },
      origin: 'DAY_RESET',
    });
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });

    await RegistryService.updateHistoricalLog(UID, '2026-07-10_DAY', { cig: 9 });

    expect(logDoc('2026-07-10_DAY').counts).toEqual({ cig: 9, retired: 7 });
  });
});

describe('RegistryService.deleteLog', () => {
  beforeEach(() => { seedConfig(CIG); });

  it('subtracts the log financials and removes the doc', async () => {
    seedLog({ id: 'L1', logDate: '2026-07-10', counts: { cig: 6 } });
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });

    await RegistryService.deleteLog(UID, 'L1');

    const u = userDoc();
    // fin{cig:6}: saved 4 wasted 6 units 6
    expect(u.lifetimeAggregates.saved).toBeCloseTo(46);
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(44);
    expect(u.lifetimeAggregates.smokingUnits).toBe(44);
    expect(logDoc('L1')).toBeUndefined();
  });

  it('is a no-op when the log does not exist', async () => {
    seedUser({ lifetimeAggregates: baseAgg() });
    await RegistryService.deleteLog(UID, 'missing');
    expect(userDoc().lifetimeAggregates).toEqual(baseAgg());
  });

  it('uses stamped aggregateCredit when live configs changed', async () => {
    seedLog({
      id: 'L1',
      logDate: '2026-07-10',
      counts: { cig: 2 },
      // Stamped under old economics (saved 8 wasted 2 units 2)
      aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2 },
    });
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });
    // Reprice / remove the tracker that originally produced the stamp.
    seedConfig({ ...CIG, pricePerUnit: 99 });

    await RegistryService.deleteLog(UID, 'L1');

    const u = userDoc();
    expect(u.lifetimeAggregates.saved).toBeCloseTo(42);
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(48);
    expect(u.lifetimeAggregates.smokingUnits).toBe(48);
  });
});

describe('RegistryService.restoreLog', () => {
  beforeEach(() => { seedConfig(CIG); });

  it('re-credits aggregates and rewrites the log', async () => {
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });
    const log = { id: 'L9', logDate: '2026-07-01', counts: { cig: 3 } };

    await RegistryService.restoreLog(UID, log);

    const u = userDoc();
    // fin{cig:3}: saved 7 wasted 3 units 3
    expect(u.lifetimeAggregates.saved).toBeCloseTo(57);
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(53);
    expect(u.lifetimeAggregates.smokingUnits).toBe(53);
    expect(logDoc('L9').counts).toEqual({ cig: 3 });
    expect(logDoc('L9').aggregateCredit).toEqual({
      saved: 7,
      wasted: 3,
      smokingUnits: 3,
      baselineSaved: 0,
    });
  });

  it('re-credits from stamped aggregateCredit even if configs are gone', async () => {
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });
    // No configs seeded — live recompute would be zero.
    const log = {
      id: 'L9',
      logDate: '2026-07-01',
      counts: { cig: 3 },
      aggregateCredit: { saved: 7, wasted: 3, smokingUnits: 3 },
    };

    await RegistryService.restoreLog(UID, log);

    const u = userDoc();
    expect(u.lifetimeAggregates.saved).toBeCloseTo(57);
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(53);
    expect(u.lifetimeAggregates.smokingUnits).toBe(53);
    expect(logDoc('L9').aggregateCredit).toEqual({
      saved: 7,
      wasted: 3,
      smokingUnits: 3,
      baselineSaved: 0,
    });
  });

  it('does not double-credit when the log already exists', async () => {
    seedConfig(CIG);
    seedUser({ lifetimeAggregates: baseAgg() });
    seedLog({ id: 'L9', logDate: '2026-07-01', counts: { cig: 3 } });

    await RegistryService.restoreLog(UID, { id: 'L9', logDate: '2026-07-01', counts: { cig: 3 } });

    expect(userDoc().lifetimeAggregates).toEqual(baseAgg());
  });
});

describe('RegistryService.createManualEntry', () => {
  it('rejects a malformed date before touching Firestore', async () => {
    await expect(RegistryService.createManualEntry(UID, '2026/07/01', { cig: 1 })).rejects.toThrow('INVALID_DATE');
  });

  it('writes a manual log and credits aggregates', async () => {
    seedConfig(CIG);
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });

    await RegistryService.createManualEntry(UID, '2026-07-05', { cig: 2 });

    const u = userDoc();
    // fin{cig:2}: saved 8 wasted 2 units 2
    expect(u.lifetimeAggregates.saved).toBeCloseTo(58);
    expect(u.lifetimeAggregates.wasted).toBeCloseTo(52);
    expect(u.lifetimeAggregates.smokingUnits).toBe(52);

    expect(logPaths()).toHaveLength(1);
    const entry = fake.store.get(logPaths()[0]);
    expect(entry.isManual).toBe(true);
    expect(entry.logDate).toBe('2026-07-05');
    expect(entry.counts).toEqual({ cig: 2 });
    expect(entry.aggregateCredit).toEqual({
      saved: 8,
      wasted: 2,
      smokingUnits: 2,
      baselineSaved: 0,
    });
  });

  /**
   * Option A (event-level) accounting — DOCUMENTED, ACCEPTED LIMITATION.
   *
   * docs/financial-semantics.md §3: `saved`/`baselineSaved` are day-level
   * quantities, but the LEGACY log path stamps one credit PER RECORD. Two
   * manual entries on the same date therefore each grant the day's full
   * allowance: a 10-unit/€1 day ("target 10, so €10 of allowance") with logs of
   * 2 and 3 credits €8 + €7 = €15 of "saved" — more than the day's whole budget.
   * `wasted` and `smokingUnits` stay event-additive and correct.
   *
   * This is pinned (not fixed) on purpose: adopting the day-level model (Option
   * B) needs a write-path change, an old-client compatibility window and an
   * authorized historical repair — see §10–§17. Nothing here rewrites stored
   * records, and no UI label claims the figure is a per-day budget.
   */
  it('Option A: two manual entries on one date credit the daily allowance twice (accepted limitation)', async () => {
    seedConfig(CIG);
    seedUser({ lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 }, unitPrice: 0.5 });

    await RegistryService.createManualEntry(UID, '2026-07-05', { cig: 2 });
    await RegistryService.createManualEntry(UID, '2026-07-05', { cig: 3 });

    const u = userDoc().lifetimeAggregates;
    expect(u.saved).toBeCloseTo(15); // (10-2)·1 + (10-3)·1 — NOT the day-level (10-5)·1 = 5
    expect(u.wasted).toBeCloseTo(5); // event-additive: correct under both models
    expect(u.smokingUnits).toBeCloseTo(5); // event-additive: correct under both models
    expect(logPaths()).toHaveLength(2);

    // The day-level value the Option B contract would produce for the same data:
    const dayLevel = SmokingCalculator.computeDayCredit(
      { cig: 5 },
      { cig: SmokingCalculator.buildTrackerSnapshot(CIG, 0.5) }
    );
    expect(dayLevel.saved).toBeCloseTo(5);
  });
});

describe('RegistryService.migrateSmokingUnitsIfNeeded', () => {
  it('sums smoking units across history and sets the flag', async () => {
    seedConfig(CIG);
    seedConfig({ id: 'simple', type: 'SIMPLE', limit: 3 }); // non-smoking, excluded
    seedLog({ id: '2026-07-01_DAY', logDate: '2026-07-01', counts: { cig: 5, simple: 9 }, origin: 'DAY_RESET' });
    seedLog({ id: 'm1', logDate: '2026-07-02', counts: { cig: 3 }, isManual: true });
    seedUser({ smokingUnitsMigrated: false, lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0 } });

    await RegistryService.migrateSmokingUnitsIfNeeded(UID);

    const u = userDoc();
    expect(u.lifetimeAggregates.smokingUnits).toBe(8); // 5 + 3, simple excluded
    expect(u.smokingUnitsMigrated).toBe(true);
  });

  it('is idempotent once already migrated', async () => {
    seedUser({ smokingUnitsMigrated: true, lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 999 } });
    await RegistryService.migrateSmokingUnitsIfNeeded(UID);
    expect(userDoc().lifetimeAggregates.smokingUnits).toBe(999);
  });
});

describe('RegistryService.ensureUserDocument', () => {
  it('creates a default document on the current schema when missing', async () => {
    await RegistryService.ensureUserDocument(UID, { name: 'Alex', accent: '#123456' });
    const u = userDoc();
    expect(u.name).toBe('Alex');
    expect(u.accent).toBe('#123456');
    expect(u.activeCounts).toBeUndefined(); // new accounts never get the legacy field
    expect(u.schemaVersion).toBe(2);
    expect(u.lifetimeAggregates).toEqual({ saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 });
    expect(u.smokingUnitsMigrated).toBe(true);
  });

  it('never overwrites an existing account', async () => {
    seedUser({ name: 'Existing', activeCounts: { cig: 5 }, lifetimeAggregates: { saved: 100, wasted: 0, smokingUnits: 0 } });
    await RegistryService.ensureUserDocument(UID, { name: 'New' });
    const u = userDoc();
    expect(u.name).toBe('Existing');
    expect(u.activeCounts).toEqual({ cig: 5 });
    expect(u.lifetimeAggregates.saved).toBe(100);
  });
});

describe('RegistryService.readCompleteExportSnapshot (AUD-002 — export must include every day document)', () => {
  beforeEach(() => { fake.orderByCalls.length = 0; });

  it('reads the days collection ordered by its real `date` field, never a nonexistent one', async () => {
    // Firestore's orderBy is an implicit existence filter: ordering by a field
    // no document contains returns ZERO documents. Day docs only ever carry
    // `date`, so ordering by `dayDate` silently dropped the entire days
    // collection from the export. Assert the field actually used.
    seedUser({ name: 'A' });
    seedDay('2026-07-20', { counts: { cig: 2 }, status: 'closed' });
    seedLog({ id: 'L1', logDate: '2026-07-20', counts: { cig: 2 } });

    const snapshot = await RegistryService.readCompleteExportSnapshot(UID);

    expect(fake.orderByCalls).toContainEqual(['date', 'desc']);
    expect(fake.orderByCalls.some(([field]) => field === 'dayDate')).toBe(false);
    expect(snapshot.days.map((d) => d.date)).toEqual(['2026-07-20']);
    expect(snapshot.logs.map((l) => l.id)).toEqual(['L1']);
  });
});

// F-06: the export reads collections one after another. A day closed on another
// device between the profile read and the days read used to ship an export whose
// days say "folded" while lifetimeAggregates still lacked that day's credit.
describe('RegistryService.readCompleteExportSnapshot — concurrent modification (F-06)', () => {
  const realKeys = fake.store.keys.bind(fake.store);
  const closeDayElsewhere = () => {
    const u = userDoc();
    fake.store.set(USER_PATH, { ...u, lifetimeAggregates: { ...u.lifetimeAggregates, saved: u.lifetimeAggregates.saved + 7 } });
    fake.store.set(`${USER_PATH}/days/2026-07-20`, { ...dayDoc('2026-07-20'), status: 'closed', foldedIntoLifetime: true });
  };
  const interceptCollectionReads = (onCall) => {
    let n = 0;
    fake.store.keys = () => { n += 1; onCall(n); return realKeys(); };
  };
  beforeEach(() => {
    seedUser({ name: 'A', lifetimeAggregates: { saved: 10, wasted: 0, smokingUnits: 0, baselineSaved: 0 } });
    seedDay('2026-07-20', { counts: { cig: 3 }, status: 'open', aggregateCredit: { saved: 7, wasted: 0, smokingUnits: 3, baselineSaved: 0 } });
  });
  afterEach(() => { fake.store.keys = realKeys; });

  it('a fold that lands mid-export is detected and the read retried until consistent', async () => {
    // Collection read #2 is `days` (after configs): the other device closes the
    // day right then, after this export already read the profile.
    interceptCollectionReads((n) => { if (n === 2) closeDayElsewhere(); });
    const snap = await RegistryService.readCompleteExportSnapshot(UID);
    expect(snap.consistency).toEqual({ stable: true, attempts: 2 });
    expect(snap.days[0].foldedIntoLifetime).toBe(true);
    expect(snap.profile.lifetimeAggregates.saved).toBe(17); // matches the folded day
  });

  it('an account that keeps changing reports stable: false instead of claiming consistency', async () => {
    interceptCollectionReads((n) => { if (n % 2 === 0) { const u = userDoc(); fake.store.set(USER_PATH, { ...u, lifetimeAggregates: { ...u.lifetimeAggregates, saved: u.lifetimeAggregates.saved + 1 } }); } });
    const snap = await RegistryService.readCompleteExportSnapshot(UID, { maxAttempts: 2 });
    expect(snap.consistency).toEqual({ stable: false, attempts: 2 });
  });

  it('a quiet account exports in one pass', async () => {
    const snap = await RegistryService.readCompleteExportSnapshot(UID);
    expect(snap.consistency).toEqual({ stable: true, attempts: 1 });
  });
});

describe('AUD-007 — baselineSaved moves with saved on the manual/log write paths', () => {
  // limit 10, €1.00, baseline 20 — a full day within target saves 10.00; the
  // baseline reference saves (20 - count) * 1.00.
  const CIGB = { id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 1.0, baseline: 20 };
  const baseAggB = () => ({ saved: 50, wasted: 50, smokingUnits: 50, baselineSaved: 50 });

  it('createManualEntry credits baselineSaved in the same transaction as saved', async () => {
    seedConfig(CIGB);
    seedUser({ lifetimeAggregates: baseAggB(), unitPrice: 0.5 });

    await RegistryService.createManualEntry(UID, '2026-07-05', { cig: 2 });

    const u = userDoc();
    expect(u.lifetimeAggregates.saved).toBeCloseTo(58); // (10-2)*1 = +8
    expect(u.lifetimeAggregates.baselineSaved).toBeCloseTo(68); // (20-2)*1 = +18
  });

  it('deleteLog debits baselineSaved back out', async () => {
    seedConfig(CIGB);
    seedLog({
      id: 'L1',
      logDate: '2026-07-05',
      counts: { cig: 2 },
      aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 18 },
    });
    seedUser({ lifetimeAggregates: baseAggB(), unitPrice: 0.5 });

    await RegistryService.deleteLog(UID, 'L1');

    const u = userDoc();
    expect(u.lifetimeAggregates.saved).toBeCloseTo(42);
    expect(u.lifetimeAggregates.baselineSaved).toBeCloseTo(32);
  });

  it('updateHistoricalLog replaces BOTH the saved and baselineSaved deltas', async () => {
    seedConfig(CIGB);
    seedLog({
      id: 'L1',
      logDate: '2026-07-05',
      counts: { cig: 2 },
      // Stamped snapshots are required for a re-computed credit (PR83's
      // HISTORICAL_PRICE_UNAVAILABLE guard: a snapshot-less edit cannot
      // reconstruct historical prices safely).
      trackerSnapshots: { cig: { type: 'CIGARETTE', target: 10, unitPrice: 1, baseline: 20, isFinanciallyTracked: true } },
      aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 18 },
    });
    seedUser({ lifetimeAggregates: baseAggB(), unitPrice: 0.5 });

    await RegistryService.updateHistoricalLog(UID, 'L1', { cig: 5 });

    const u = userDoc();
    // new: saved (10-5)*1=5 · baseline (20-5)*1=15
    expect(u.lifetimeAggregates.saved).toBeCloseTo(47); // 50 - 8 + 5
    expect(u.lifetimeAggregates.baselineSaved).toBeCloseTo(47); // 50 - 18 + 15
    expect(logDoc('L1').aggregateCredit.baselineSaved).toBeCloseTo(15);
  });

  it('restoreLog re-credits baselineSaved', async () => {
    seedConfig(CIGB);
    seedUser({ lifetimeAggregates: baseAggB(), unitPrice: 0.5 });

    await RegistryService.restoreLog(UID, { id: 'L9', logDate: '2026-07-01', counts: { cig: 2 } });

    expect(userDoc().lifetimeAggregates.baselineSaved).toBeCloseTo(68); // +18
  });

  it('a baseline-less tracker adds zero baselineSaved (no fabrication)', async () => {
    seedConfig(CIG); // no baseline
    seedUser({ lifetimeAggregates: baseAggB(), unitPrice: 0.5 });

    await RegistryService.createManualEntry(UID, '2026-07-05', { cig: 2 });

    expect(userDoc().lifetimeAggregates.baselineSaved).toBeCloseTo(50); // unchanged
  });
});

describe('Compatibility — a pre-existing baselineSaved drift is NOT self-healed', () => {
  // See docs/financial-semantics.md. An OLD client can edit/delete a manual log
  // without decrementing baselineSaved. This proves a NEW client does NOT
  // recompute from history — it only applies its own delta — so the drift
  // persists and a one-time repair (expectedLifetimeAggregates) is required.
  const CIGB = { id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 1.0, baseline: 20 };

  it('a new-client manual entry adds only its delta; the stale €18 drift remains', async () => {
    seedConfig(CIGB);
    // Stored after an old client deleted a log (baseline €18) without
    // decrementing: baselineSaved is €18 too high vs the remaining history.
    seedUser({ lifetimeAggregates: { saved: 50, wasted: 50, smokingUnits: 50, baselineSaved: 36 }, unitPrice: 0.5 });
    seedLog({ id: 'L1', logDate: '2026-07-05', counts: { cig: 2 }, aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 18 } });

    await RegistryService.createManualEntry(UID, '2026-07-06', { cig: 2 });

    const stored = userDoc().lifetimeAggregates.baselineSaved;
    expect(stored).toBeCloseTo(54); // 36 (stale) + 18 (new delta only)

    const authoritative = SmokingCalculator.expectedLifetimeAggregates([], [
      { aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 18 } },
      { aggregateCredit: { saved: 8, wasted: 2, smokingUnits: 2, baselineSaved: 18 } },
    ]).baselineSaved;
    expect(authoritative).toBeCloseTo(36);
    expect(stored - authoritative).toBeCloseTo(18); // drift persists ⇒ NOT self-healed
  });
});

describe('counts validation — invalid caller values are REJECTED, never forwarded (AUDIT-2026-10)', () => {
  const DATE = '2026-07-20';

  beforeEach(() => {
    seedConfig(CIG);
    seedUser({ lifetimeAggregates: baseAgg(), unitPrice: 0.5 });
  });

  // firestore.rules requires whole counts in [0, 10000] (`v % 1 == 0`). The old
  // filter kept 2.5 (it only tested finite/`>= 0`/`<= 10000`), so the write went
  // to Firestore and came back as an opaque "Missing or insufficient
  // permissions". A negative count was dropped outright, which turned a
  // negative manual entry into a ZERO-count log — i.e. a full phantom daily
  // allowance. Rejecting up-front keeps both failures legible and inert.
  it('rejects fractional, negative, non-finite and oversized counts before any write', async () => {
    for (const bad of [{ cig: 2.5 }, { cig: -1 }, { cig: Number.NaN }, { cig: Number.POSITIVE_INFINITY }, { cig: 10_001 }]) {
      await expect(RegistryService.createManualEntry(UID, DATE, bad, 1.0, DATE)).rejects.toThrow('INVALID_COUNT');
    }
    expect(logPaths()).toHaveLength(0);
    expect(userDoc().lifetimeAggregates).toEqual(baseAgg());
  });

  it('rejects an unusable tracker id instead of silently dropping that count', async () => {
    await expect(RegistryService.createManualEntry(UID, DATE, { 'bad id!': 2 }, 1.0, DATE)).rejects.toThrow('INVALID_COUNT');
    expect(logPaths()).toHaveLength(0);
  });

  it('still accepts numeric strings from form inputs (backward-compatible coercion)', async () => {
    await RegistryService.createManualEntry(UID, DATE, { cig: '3' }, 1.0, DATE);
    expect(fake.store.get(logPaths()[0]).counts).toEqual({ cig: 3 });
  });

  it('does not coerce booleans, null, arrays, hex or exponent strings into counts', async () => {
    for (const bad of [{ cig: true }, { cig: false }, { cig: null }, { cig: [2] }, { cig: '' }, { cig: ' ' }, { cig: '0x10' }, { cig: '1e3' }]) {
      await expect(RegistryService.createManualEntry(UID, DATE, bad, 1.0, DATE)).rejects.toThrow('INVALID_COUNT');
    }
    expect(logPaths()).toHaveLength(0);
  });

  it('rejects a future-dated manual entry at the service layer too (rules cannot express it)', async () => {
    await expect(RegistryService.createManualEntry(UID, '2026-07-21', { cig: 1 }, 1.0, DATE)).rejects.toThrow('FUTURE_DATE');
    expect(logPaths()).toHaveLength(0);
  });

  it('updateHistoricalDay rejects a fractional count and leaves the stored day untouched', async () => {
    seedDay(DATE, {
      counts: { cig: 4 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } },
      status: 'closed',
    });
    await expect(RegistryService.updateHistoricalDay(UID, DATE, { cig: 2.5 })).rejects.toThrow('INVALID_COUNT');
    expect(dayDoc(DATE).counts).toEqual({ cig: 4 });
  });

  it('updateHistoricalLog rejects a fractional count and leaves the stored log untouched', async () => {
    seedLog({
      id: 'L1',
      logDate: DATE,
      counts: { cig: 4 },
      trackerSnapshots: { cig: { target: 10, unitPrice: 1, type: 'CIGARETTE', isFinanciallyTracked: true } },
    });
    await expect(RegistryService.updateHistoricalLog(UID, 'L1', { cig: 2.5 })).rejects.toThrow('INVALID_COUNT');
    expect(logDoc('L1').counts).toEqual({ cig: 4 });
  });

  it('restoreLog rejects fractional counts from stale state (never writes a rules-invalid doc)', async () => {
    const stale = { id: 'GONE', logDate: DATE, counts: { cig: 2.5 } };
    await expect(RegistryService.restoreLog(UID, stale)).rejects.toThrow('INVALID_COUNT');
    expect(logDoc('GONE')).toBeUndefined();
  });

  it('adjustCounter rejects a fractional delta (the tap path is integral by contract)', async () => {
    await expect(RegistryService.adjustCounter(UID, 'cig', 0.5, DATE, 0.5)).rejects.toThrow('INVALID_COUNT');
    expect(dayDoc(DATE)).toBeUndefined();
  });
});

describe('F-05 — financial rounding consistency across all LEGACY write paths', () => {
  const assertTwoDecimalMoney = (val) => {
    expect(val).toBe(SmokingCalculator.roundMoney(val));
    expect(Math.abs(Math.round(val * 100) - val * 100)).toBeLessThan(1e-9);
  };

  it('rounds saved, wasted, and baselineSaved across closeDay, updateHistoricalDay, createManualEntry, updateHistoricalLog, deleteLog, and restoreLog without rounding smokingUnits', async () => {
    // 0.1 + 0.2 in IEEE-754 is 0.30000000000000004 unless rounded via roundMoney.
    seedConfig({ id: 'cig', type: 'CIGARETTE', limit: 10, baseline: 12, pricePerUnit: 0.1, isFinanciallyTracked: true });
    seedUser({
      lifetimeAggregates: { saved: 0.1, wasted: 0.1, smokingUnits: 1, baselineSaved: 0.1 },
      unitPrice: 0.1,
    });

    // 1. closeDay: adds credit.saved = 0.2, wasted = 0.2, baselineSaved = 0.2 -> 0.1 + 0.2 must be exact 0.3
    seedDay('2026-07-10', {
      counts: { cig: 2 },
      trackerSnapshots: { cig: { target: 4, baseline: 4, unitPrice: 0.1, type: 'CIGARETTE', isFinanciallyTracked: true } },
      aggregateCredit: { saved: 0.2, wasted: 0.2, smokingUnits: 2, baselineSaved: 0.2 },
      status: 'open',
    });
    await RegistryService.closeDay(UID, '2026-07-10');
    expect(userDoc().lifetimeAggregates.saved).toBe(0.3);
    expect(userDoc().lifetimeAggregates.wasted).toBe(0.3);
    expect(userDoc().lifetimeAggregates.baselineSaved).toBe(0.3);
    assertTwoDecimalMoney(userDoc().lifetimeAggregates.saved);

    // 2. updateHistoricalDay: replaces oldCredit (0.2) with newCredit (count 1 -> saved 0.3, wasted 0.1, baselineSaved 0.3)
    // 0.3 - 0.2 + 0.3 -> 0.4, wasted: 0.3 - 0.2 + 0.1 -> 0.2
    await RegistryService.updateHistoricalDay(UID, '2026-07-10', { cig: 1 });
    expect(userDoc().lifetimeAggregates.saved).toBe(0.4);
    expect(userDoc().lifetimeAggregates.wasted).toBe(0.2);
    expect(userDoc().lifetimeAggregates.baselineSaved).toBe(0.4);
    assertTwoDecimalMoney(userDoc().lifetimeAggregates.saved);
    assertTwoDecimalMoney(userDoc().lifetimeAggregates.wasted);

    // 3. createManualEntry with 0.33 price: 3 units, limit 10, baseline 12 -> wasted 0.99, saved 2.31, baselineSaved 2.97
    seedConfig({ id: 'cig', type: 'CIGARETTE', limit: 10, baseline: 12, pricePerUnit: 0.1, isFinanciallyTracked: true });
    fake.store.set(USER_PATH, {
      lifetimeAggregates: { saved: 0.1, wasted: 0.1, smokingUnits: 1, baselineSaved: 0.1 },
      unitPrice: 0.1,
    });
    await RegistryService.createManualEntry(UID, '2026-07-11', { cig: 8 }, 0.1, '2026-07-20');
    // saved: 0.1 + (10 - 8)*0.1 = 0.1 + 0.2 = 0.3
    expect(userDoc().lifetimeAggregates.saved).toBe(0.3);
    // baselineSaved: 0.1 + (12 - 8)*0.1 = 0.1 + 0.4 = 0.5
    expect(userDoc().lifetimeAggregates.baselineSaved).toBe(0.5);
    // wasted: 0.1 + 8*0.1 = 0.9
    expect(userDoc().lifetimeAggregates.wasted).toBe(0.9);
    const createdLogId = logPaths()[0].split('/').pop();

    // 4. updateHistoricalLog: change cig from 8 to 9 -> new saved 0.1, wasted 0.9, baselineSaved 0.3
    // saved: 0.3 - 0.2 + 0.1 = 0.2; wasted: 0.9 - 0.8 + 0.9 = 1.0
    await RegistryService.updateHistoricalLog(UID, createdLogId, { cig: 9 }, 0.1);
    expect(userDoc().lifetimeAggregates.saved).toBe(0.2);
    expect(userDoc().lifetimeAggregates.wasted).toBe(1.0);
    expect(userDoc().lifetimeAggregates.baselineSaved).toBe(0.4);

    // 5. deleteLog & restoreLog cycle with 0.3 - 0.1 / 0.1 + 0.2
    const savedLog = structuredClone(logDoc(createdLogId));
    await RegistryService.deleteLog(UID, createdLogId, 0.1);
    expect(userDoc().lifetimeAggregates.saved).toBe(0.1);
    expect(userDoc().lifetimeAggregates.wasted).toBe(0.1);
    expect(userDoc().lifetimeAggregates.baselineSaved).toBe(0.1);

    await RegistryService.restoreLog(UID, { ...savedLog, counts: { cig: 8 }, aggregateCredit: { saved: 0.2, wasted: 0.2, smokingUnits: 8, baselineSaved: 0.2 } }, 0.1);
    expect(userDoc().lifetimeAggregates.saved).toBe(0.3);
    expect(userDoc().lifetimeAggregates.wasted).toBe(0.3);
    expect(userDoc().lifetimeAggregates.baselineSaved).toBe(0.3);
    expect(userDoc().lifetimeAggregates.smokingUnits).toBe(9);
  });
});


describe('IR-03 — day revision normalization and ceiling', () => {
  it('dayRev accepts only actual finite integers in [1, 1e9]', () => {
    expect(dayRev({ rev: 1 })).toBe(1);
    expect(dayRev({ rev: 5 })).toBe(5);
    expect(dayRev({ rev: 1_000_000_000 })).toBe(1_000_000_000);
    expect(dayRev({ rev: 10.0 })).toBe(10);
    // Everything else is "no revision" (0) — never coerced.
    for (const bad of [undefined, null, 0, -1, -7, 1.5, '10', '1e2', true, false, NaN, Infinity, {}, [], 1_000_000_001, 2_147_483_647, Number.MAX_SAFE_INTEGER]) {
      expect(dayRev({ rev: bad }), `rev=${String(bad)}`).toBe(0);
    }
    expect(dayRev(null)).toBe(0);
    expect(dayRev(undefined)).toBe(0);
    expect(dayRev({})).toBe(0);
  });

  it('nextDayRev increments, normalizes invalid to 1 and wraps only at the ceiling', () => {
    expect(nextDayRev({ rev: 1 })).toBe(2);
    expect(nextDayRev({ rev: 999_999_999 })).toBe(1_000_000_000);
    // Controlled wrap at exactly 1e9 (rules allow before==1e9 -> 1 only).
    expect(nextDayRev({ rev: 1_000_000_000 })).toBe(1);
    expect(MAX_DAY_REV).toBe(1_000_000_000);
    // Missing/malformed/out-of-range repair to 1.
    for (const bad of [undefined, null, 0, -7, 1.5, '10', true, { n: 1 }, 1_000_000_001, Number.MAX_SAFE_INTEGER]) {
      expect(nextDayRev({ rev: bad }), `rev=${String(bad)}`).toBe(1);
    }
  });
});
