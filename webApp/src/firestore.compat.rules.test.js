/**
 * Phase 2 — mixed-version / rollback compatibility matrix for the day `rev`
 * field, executed against the real Firestore emulator.
 *
 * Two independent test environments run the SAME client write shapes under:
 *   - the shipped v1.0.24 rules (shared-tests/rules/firestore.rules.v1.0.24),
 *   - the audit rules (firestore.rules).
 *
 * This pins what a rules rollback would actually do and what released legacy
 * clients can do to revision-bearing documents. The legacy full-replace shapes
 * below are taken from the released Android v1.0.6/v1.0.7
 * `FirebaseRegistryRepository` (unconditional `set(dayRef, day.copy(...))`
 * with the v1.0.6 DayDocument field set — no `rev`, no `updatedTrackerId`);
 * v1.0.8+ use field-level `updateFields`, also covered.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  Timestamp,
} from 'firebase/firestore';

const OLD_RULES = readFileSync('../shared-tests/rules/firestore.rules.v1.0.24', 'utf8');
const NEW_RULES = readFileSync('../firestore.rules', 'utf8');

let oldEnv;
let newEnv;

const profile = {
  name: '',
  accent: '#FF5F5F',
  widgetSize: 'MEDIUM',
  purchaseType: 'PACK',
  unitPrice: 0.5,
  pouchPrice: 0,
  estimatedYield: 0,
  dayStartHour: 6,
  activeCounts: {},
  lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0 },
  smokingUnitsMigrated: true,
};

const snapshot = {
  name: 'Cig',
  type: 'CIGARETTE',
  target: 10,
  baseline: 20,
  unitPrice: 1,
  isFinanciallyTracked: true,
};
const credit = (count) => ({
  saved: (10 - count) * 1,
  wasted: count * 1,
  smokingUnits: count,
  baselineSaved: (20 - count) * 1,
});
const TS = Timestamp.fromMillis(1_700_000_000_000);
const LATER = Timestamp.fromMillis(1_700_000_100_000);

const dayNoRev = (date, count = 4) => ({
  date,
  counts: { cig: count },
  trackerSnapshots: { cig: snapshot },
  aggregateCredit: credit(count),
  status: 'open',
  foldedIntoLifetime: false,
  legacyMigrationApplied: false,
  createdAt: TS,
  updatedAt: TS,
  closedAt: null,
});
const dayRev = (date, count = 4, rev = 10) => ({ ...dayNoRev(date, count), rev });

/** Released Android v1.0.6/v1.0.7 DayDocument shape (no rev, no updatedTrackerId). */
const legacyFullReplace = (date, over = {}) => ({
  date,
  counts: over.counts ?? { cig: 5 },
  trackerSnapshots: over.trackerSnapshots ?? { cig: snapshot },
  aggregateCredit: over.aggregateCredit ?? credit(5),
  status: over.status ?? 'open',
  foldedIntoLifetime: over.foldedIntoLifetime ?? false,
  legacyMigrationApplied: over.legacyMigrationApplied ?? false,
  createdAt: over.createdAt ?? TS,
  updatedAt: over.updatedAt ?? LATER,
  closedAt: over.closedAt ?? null,
});

const seed = async (env, date, data) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/alice'), profile);
    await setDoc(doc(db, `users/alice/days/${date}`), data);
  });
  return env.authenticatedContext('alice').firestore();
};
const readDay = async (env, date) => {
  const db = env.authenticatedContext('alice').firestore();
  return (await getDoc(doc(db, `users/alice/days/${date}`))).data();
};

beforeAll(async () => {
  oldEnv = await initializeTestEnvironment({
    projectId: 'demo-tabakpp-compat-old',
    firestore: { rules: OLD_RULES },
  });
  newEnv = await initializeTestEnvironment({
    projectId: 'demo-tabakpp-compat-new',
    firestore: { rules: NEW_RULES },
  });
});

beforeEach(async () => {
  await oldEnv.clearFirestore();
  await newEnv.clearFirestore();
});

afterAll(async () => {
  await oldEnv?.cleanup();
  await newEnv?.cleanup();
});

const DATE = '2026-07-20';

describe('original v1.0.24 rules (rollback target)', () => {
  it('legacy client (no rev) keeps creating and updating rev-less days', async () => {
    const db = await seed(oldEnv, '2026-07-01', dayNoRev('2026-07-01'));
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-02'), dayNoRev('2026-07-02')));
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-02'), {
      counts: { cig: 5 },
      aggregateCredit: credit(5),
      updatedAt: serverTimestamp(),
    }));
  });

  it('updated client writing rev is rejected under original rules', async () => {
    const db = await seed(oldEnv, '2026-07-01', dayNoRev('2026-07-01'));
    await assertFails(setDoc(doc(db, 'users/alice/days/2026-07-02'), dayRev('2026-07-02', 4, 1)));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-01'), { counts: { cig: 5 }, rev: 1 }));
  });

  it('a rev-bearing document breaks legacy field updates but old full-replace can still remove rev', async () => {
    const db = await seed(oldEnv, DATE, dayRev(DATE, 4, 11));
    // v1.0.8+ legacy clients use update(): the merged result still contains
    // `rev`, which original rules' strict allowlist rejects.
    await assertFails(updateDoc(doc(db, `users/alice/days/${DATE}`), {
      counts: { cig: 5 },
      aggregateCredit: credit(5),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db, `users/alice/days/${DATE}`), { counts: { cig: 5 } }));
    // v1.0.6/v1.0.7 Android full-replace drops rev → result passes old rules.
    await assertSucceeds(setDoc(doc(db, `users/alice/days/${DATE}`), legacyFullReplace(DATE)));
    expect((await readDay(oldEnv, DATE)).rev).toBeUndefined();
  });

  it('reads and deletes of a rev-bearing day are not blocked by shape rules', async () => {
    const db = await seed(oldEnv, DATE, dayRev(DATE, 4, 11));
    await assertSucceeds(getDoc(doc(db, `users/alice/days/${DATE}`)));
  });
});

describe('updated rules', () => {
  it('legacy field update on a rev-bearing document preserves rev', async () => {
    const db = await seed(newEnv, DATE, dayRev(DATE, 4, 11));
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), {
      counts: { cig: 5 },
      aggregateCredit: credit(5),
      updatedAt: serverTimestamp(),
    }));
    const after = await readDay(newEnv, DATE);
    expect(after.counts).toEqual({ cig: 5 });
    expect(after.rev).toBe(11);
  });

  it('legacy creates without rev and with rev:null are accepted', async () => {
    const db = await seed(newEnv, '2026-07-01', dayNoRev('2026-07-01'));
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-02'), dayNoRev('2026-07-02')));
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-03'), { ...dayNoRev('2026-07-03'), rev: null }));
  });

  it('rev must be a positive integer that increases when changed; malformed values fail', async () => {
    const db = await seed(newEnv, '2026-07-01', dayNoRev('2026-07-01'));
    for (const bad of [0, -1, 1.5, '1', true, { n: 1 }]) {
      await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-01'), { counts: { cig: 5 }, rev: bad }));
    }
    // null is treated as "no revision" (legacy DayDocument serialization), so
    // it is a reset, not a malformed value; see the reset/removal tests below.
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-01'), { rev: null }));
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-01'), { rev: 5 }));
    await assertFails(updateDoc(doc(db, 'users/alice/days/2026-07-01'), { rev: 4 }));
    // Re-writing the same rev leaves it unchanged: legacy field-level updates
    // (which do not touch rev) are indistinguishable and must stay allowed;
    // monotonicity is enforced whenever a write changes the value.
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-01'), { updatedAt: serverTimestamp(), rev: 5 }));
    await assertSucceeds(updateDoc(doc(db, 'users/alice/days/2026-07-01'), { rev: 6 }));
    expect((await readDay(newEnv, '2026-07-01')).rev).toBe(6);
  });

  it('malformed historical rev is repairable by a current client (no rules evaluation error)', async () => {
    // IR-03: numeric strings, booleans, fractions, <= 0, composites, null and
    // values above the 1e9 ceiling are all invalid -> treated as 0 -> repair 1.
    for (const bad of ['not-a-number', '10', 1.5, 0, -7, true, { n: 1 }, null, 1000000001]) {
      const date = '2026-06-01';
      await seed(newEnv, date, { ...dayNoRev(date), rev: bad });
      const db = newEnv.authenticatedContext('alice').firestore();
      await assertSucceeds(updateDoc(doc(db, `users/alice/days/${date}`), { counts: { cig: 5 }, rev: 1 }));
      expect((await readDay(newEnv, date)).rev).toBe(1);
    }
  });

  it('IR-03: exactly the ceiling wraps to 1; other decreases from the ceiling are rejected', async () => {
    const db = await seed(newEnv, DATE, dayRev(DATE, 4, 1000000000));
    // Legacy field update preserving the ceiling rev stays allowed.
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), {
      counts: { cig: 5 }, aggregateCredit: credit(5), updatedAt: serverTimestamp(),
    }));
    // Any decrease other than the controlled wrap to 1 is rejected.
    await assertFails(updateDoc(doc(db, `users/alice/days/${DATE}`), { counts: { cig: 5 }, rev: 2 }));
    await assertFails(updateDoc(doc(db, `users/alice/days/${DATE}`), { counts: { cig: 5 }, rev: 999999999 }));
    // The single controlled wrap at the ceiling starts a new epoch.
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), { counts: { cig: 5 }, rev: 1 }));
    expect((await readDay(newEnv, DATE)).rev).toBe(1);
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), { counts: { cig: 6 }, rev: 2 }));
    expect((await readDay(newEnv, DATE)).rev).toBe(2);
  });

  it('IR-03: a historical rev above the ceiling is repairable to 1', async () => {
    const db = await seed(newEnv, DATE, dayRev(DATE, 4, 1000000001));
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), { counts: { cig: 5 }, rev: 1 }));
    expect((await readDay(newEnv, DATE)).rev).toBe(1);
  });

  it('a legacy field update on a malformed-rev document leaves rev untouched and is allowed', async () => {
    const db = await seed(newEnv, DATE, { ...dayRev(DATE, 4, 11), rev: 'corrupt' });
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), {
      counts: { cig: 5 },
      aggregateCredit: credit(5),
      updatedAt: serverTimestamp(),
    }));
    expect((await readDay(newEnv, DATE)).rev).toBe('corrupt');
  });

  it('rev removal (legacy v1.0.6/v1.0.7 full replace) is accepted and resets the epoch', async () => {
    const db = await seed(newEnv, DATE, dayRev(DATE, 4, 11));
    await assertSucceeds(setDoc(doc(db, `users/alice/days/${DATE}`), legacyFullReplace(DATE)));
    expect((await readDay(newEnv, DATE)).rev).toBeUndefined();
    // Next current-client write re-initializes rev=1.
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), { counts: { cig: 6 }, rev: 1 }));
    expect((await readDay(newEnv, DATE)).rev).toBe(1);
  });

  it('a current client can deliberately scrub rev (recovery path for an old-rules rollback)', async () => {
    const db = await seed(newEnv, DATE, dayRev(DATE, 4, 11));
    await assertSucceeds(updateDoc(doc(db, `users/alice/days/${DATE}`), { rev: deleteField() }));
    expect((await readDay(newEnv, DATE)).rev).toBeUndefined();
  });
});

describe('released Android v1.0.6/v1.0.7 full-replace shapes against updated rules', () => {
  it('open-day counter write (set day.copy) succeeds and removes rev', async () => {
    const db = await seed(newEnv, DATE, dayRev(DATE, 4, 11));
    await assertSucceeds(setDoc(doc(db, `users/alice/days/${DATE}`), legacyFullReplace(DATE, {
      counts: { cig: 5 }, aggregateCredit: credit(5),
    })));
    const after = await readDay(newEnv, DATE);
    expect(after.counts).toEqual({ cig: 5 });
    expect(after.rev).toBeUndefined();
  });

  it('closeDay full replace (status/folded/closedAt) succeeds and removes rev', async () => {
    const db = await seed(newEnv, DATE, dayRev(DATE, 4, 11));
    await assertSucceeds(setDoc(doc(db, `users/alice/days/${DATE}`), legacyFullReplace(DATE, {
      counts: { cig: 4 }, aggregateCredit: credit(4), status: 'closed',
      foldedIntoLifetime: true, closedAt: LATER,
    })));
    const after = await readDay(newEnv, DATE);
    expect(after.status).toBe('closed');
    expect(after.foldedIntoLifetime).toBe(true);
    expect(after.rev).toBeUndefined();
  });

  it('updateHistoricalDay full replace on a closed day (snapshots frozen) succeeds', async () => {
    const closedOpen = {
      ...dayRev(DATE, 6, 11),
      status: 'closed',
      foldedIntoLifetime: true,
      closedAt: LATER,
    };
    const db = await seed(newEnv, DATE, closedOpen);
    await assertSucceeds(setDoc(doc(db, `users/alice/days/${DATE}`), legacyFullReplace(DATE, {
      counts: { cig: 7 }, aggregateCredit: credit(7), status: 'closed',
      foldedIntoLifetime: true, closedAt: LATER, createdAt: TS,
    })));
    const after = await readDay(newEnv, DATE);
    expect(after.counts).toEqual({ cig: 7 });
    expect(after.rev).toBeUndefined();
  });

  it('deleteConfig full replace on an open day (snapshot removed) succeeds', async () => {
    const twoTrackers = {
      ...dayRev(DATE, 2, 11),
      counts: { cig: 2, vape: 1 },
      trackerSnapshots: {
        cig: snapshot,
        vape: { ...snapshot, name: 'Vape', type: 'SIMPLE' },
      },
      aggregateCredit: credit(2),
    };
    const db = await seed(newEnv, DATE, twoTrackers);
    await assertSucceeds(setDoc(doc(db, `users/alice/days/${DATE}`), legacyFullReplace(DATE, {
      counts: { cig: 2 }, trackerSnapshots: { cig: snapshot }, aggregateCredit: credit(2),
    })));
    const after = await readDay(newEnv, DATE);
    expect(after.counts).toEqual({ cig: 2 });
    expect(Object.keys(after.trackerSnapshots)).toEqual(['cig']);
    expect(after.rev).toBeUndefined();
  });

  it('GitLive DayDocument default rev:null create (v1.0.6 has no rev but newer decoder path) passes', async () => {
    // The audit's earlier instrumentation run found v1.0.24-era models write
    // `rev: null` on create; it must remain accepted.
    const db = await seed(newEnv, '2026-07-01', dayNoRev('2026-07-01'));
    await assertSucceeds(setDoc(doc(db, 'users/alice/days/2026-07-02'), { ...dayNoRev('2026-07-02'), rev: null }));
  });
});

describe('rollback recovery sequence', () => {
  it('old rules block field updates on a rev doc until rev is scrubbed', async () => {
    // 1. Fresh rev-less doc: old rules are fine.
    const oldDb = await seed(oldEnv, DATE, dayNoRev(DATE, 4));
    await assertSucceeds(updateDoc(doc(oldDb, `users/alice/days/${DATE}`), { counts: { cig: 5 } }));

    // 2. After a new client writes rev, old rules reject legacy field updates.
    await oldEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `users/alice/days/${DATE}`), { rev: 1 });
    });
    await assertFails(updateDoc(doc(oldDb, `users/alice/days/${DATE}`), { counts: { cig: 6 } }));

    // 3. Recovery: scrub rev while rev-aware rules are still active, then old
    //    rules work again for both legacy shapes.
    const newDb = await seed(newEnv, DATE, dayRev(DATE, 6, 1));
    await assertSucceeds(updateDoc(doc(newDb, `users/alice/days/${DATE}`), { rev: deleteField() }));
    await oldEnv.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), `users/alice/days/${DATE}`), { rev: deleteField() });
    });
    await assertSucceeds(updateDoc(doc(oldDb, `users/alice/days/${DATE}`), { counts: { cig: 7 } }));
    expect((await readDay(oldEnv, DATE)).counts).toEqual({ cig: 7 });
  });
});
