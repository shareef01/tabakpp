import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as financialModule from './financial.js';
import {
  computeDayCredit, calculateDailyFinancials, applyDelta, fingerprintOf, migrationPlan,
  deriveSnapshotFromLog, manualUpdateCredit, roundMoney, stampFromConfig, nextLifetimeSmokingUnits,
} from './financial.js';

const snap = (target, baseline, unitPrice, type = 'CIGARETTE') => ({
  type, target, baseline, unitPrice, isFinanciallyTracked: true, isPrimaryTracked: true,
});

test('mandatory 3+2+1 example: day 3 + manual 2 + manual 1 ⇒ €6 spent / €4 saved / €9 baseline / 6 units', () => {
  const day = { date: '2026-10-01', counts: { cig: 3 }, trackerSnapshots: { cig: snap(10, 15, 1) } };
  const logs = [
    { id: 'A', logDate: '2026-10-01', counts: { cig: 2 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 2, saved: 0, smokingUnits: 2, baselineSaved: 0 } },
    { id: 'B', logDate: '2026-10-01', counts: { cig: 1 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 1, saved: 0, smokingUnits: 1, baselineSaved: 0 } },
  ];
  const fin = calculateDailyFinancials(day, logs, [{ id: 'cig', type: 'CIGARETTE' }], 1);
  assert.equal(fin.counts.cig, 6);
  assert.equal(fin.spent, 6);
  assert.equal(fin.saved, 4);
  assert.equal(fin.baselineSaved, 9);
  assert.equal(fin.smokingUnits, 6);
  assert.deepEqual(fin.canonicalCredit, { wasted: 6, saved: 4, smokingUnits: 6, baselineSaved: 9 });
});

test('one allowance per date: two manual logs (target 10, €1) ⇒ saved €5, not €15', () => {
  const logs = [
    { id: 'A', logDate: '2026-10-01', counts: { cig: 2 }, aggregateCredit: { wasted: 2, saved: 0, smokingUnits: 2, baselineSaved: 0 } },
    { id: 'B', logDate: '2026-10-01', counts: { cig: 3 }, aggregateCredit: { wasted: 3, saved: 0, smokingUnits: 3, baselineSaved: 0 } },
  ];
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE' }], 1);
  // target reconstructed from the first log stamp (2 + 0/1 = 2? no — saved=0 ⇒ target=count).
  // With consumption-only stamps the allowance can't be rebuilt from logs alone; provide the day snapshot.
  const withSnap = calculateDailyFinancials(
    { date: '2026-10-01', counts: {}, trackerSnapshots: { cig: snap(10, 15, 1) } }, logs, [], 1,
  );
  assert.equal(withSnap.saved, 5);
  assert.equal(withSnap.spent, 5);
  assert.ok(fin); // documents the ambiguity path (no snapshot ⇒ missing/derived config)
});

test('isArchiveLog de-duplicates a whole-day archive against a day document', () => {
  const day = { date: '2026-10-01', counts: { cig: 3 }, trackerSnapshots: { cig: snap(10, 15, 1) } };
  const archive = { id: 'x_DAY', logDate: '2026-10-01', counts: { cig: 3 }, origin: 'DAY_RESET' };
  const fin = calculateDailyFinancials(day, [archive], [], 1);
  assert.equal(fin.counts.cig, 3); // not 6
  assert.equal(fin.saved, 7);
});

test('zero-count day still credits the full target allowance', () => {
  const fin = calculateDailyFinancials({ date: '2026-10-01', counts: {}, trackerSnapshots: { cig: snap(10, 15, 1) } }, [], [], 1);
  assert.equal(fin.spent, 0);
  assert.equal(fin.saved, 10);
  assert.equal(fin.baselineSaved, 15);
});

test('clamps at zero and drops empty trackers', () => {
  assert.deepEqual(applyDelta({ cig: 3 }, { cig: -5 }), {});
  assert.deepEqual(applyDelta({ cig: 3 }, { cig: 2 }), { cig: 5 });
});

test('fingerprint is order-independent and payload-sensitive', () => {
  assert.equal(fingerprintOf({ a: 1, b: 2 }), fingerprintOf({ b: 2, a: 1 }));
  assert.notEqual(fingerprintOf({ a: 1 }), fingerprintOf({ a: 2 }));
  assert.notEqual(
    fingerprintOf({ type: 'MANUAL_CREATE', allowUnresolved: false }),
    fingerprintOf({ type: 'MANUAL_CREATE', allowUnresolved: true })
  );
  assert.notEqual(
    fingerprintOf({ type: 'MANUAL_CREATE', currentTrackingDate: '2026-10-15' }),
    fingerprintOf({ type: 'MANUAL_CREATE', currentTrackingDate: '2026-10-14' })
  );
});

test('money is summed at historically-stamped prices, not the current config', () => {
  const day = { date: 'd', counts: { cig: 2 }, trackerSnapshots: { cig: snap(10, 15, 2.5) } };
  const fin = calculateDailyFinancials(day, [], [], 999);
  assert.equal(fin.spent, 5);        // 2 × €2.50 (stamped), not €999
  assert.equal(fin.saved, 20);        // (10 − 2) × €2.50
});

test('migration plan: legacy €15 folded vs canonical €5 ⇒ NET delta −€10 (replacement, not additive)', () => {
  const day = {
    date: '2026-10-01', counts: { cig: 5 }, trackerSnapshots: { cig: snap(10, 15, 1) },
    aggregateCredit: { saved: 15, wasted: 5, smokingUnits: 5, baselineSaved: 0 },
  };
  const plan = migrationPlan([{ date: '2026-10-01', day, logs: [] }], [{ id: 'cig', type: 'CIGARETTE' }], 1);
  assert.equal(plan[0].category, 'A');
  assert.equal(plan[0].legacySaved, 15);
  assert.equal(plan[0].canonicalSaved, 5);
  assert.equal(plan[0].deltaSaved, -10);
  assert.equal(15 + plan[0].deltaSaved, 5); // applied once: 15 + (−10), never 15 + 5
});

test('migration plan: an already-correct date is category D (no delta, no rewrite)', () => {
  const day = {
    date: 'd', counts: { cig: 5 }, trackerSnapshots: { cig: snap(10, 15, 1) },
    aggregateCredit: { saved: 5, wasted: 5, smokingUnits: 5, baselineSaved: 10 },
  };
  const plan = migrationPlan([{ date: 'd', day, logs: [] }], [], 1);
  assert.equal(plan[0].category, 'D');
  assert.equal(plan[0].deltaSaved, 0);
  assert.equal(plan[0].deltaWasted, 0);
  assert.equal(plan[0].deltaBaselineSaved, 0);
  assert.equal(plan[0].deltaSmokingUnits, 0);
});

test('migration plan: a non-reconstructible date is category C (never invented)', () => {
  const log = { id: 'L', logDate: 'd', counts: { ghost: 4 }, origin: 'MANUAL_ENTRY' }; // no stamp, no config
  const plan = migrationPlan([{ date: 'd', day: null, logs: [log] }], [], 0.5);
  assert.equal(plan[0].category, 'C');
});

// --- DEFECT 1: historical price must not be revalued by the current config ----
test('HISTORICAL precedence: a past date keeps its stamped price, not the current config', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 5 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 5, saved: 5, smokingUnits: 5, baselineSaved: 0 } }];
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 2, baseline: 15 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.spent, 5);   // 5 × €1 (stamped), NOT €10 from the current €2 config
  assert.equal(fin.saved, 5);   // (10 − 5) × €1
});

test('CURRENT-day precedence: a manual-only TODAY uses the live config price', () => {
  const logs = [{ id: 'L', logDate: '2026-10-01', counts: { cig: 2 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 2, saved: 0, smokingUnits: 2, baselineSaved: 0 } }];
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 2, baseline: 15 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.spent, 4);   // 2 × €2 (live config)
  assert.equal(fin.saved, 16);  // (10 − 2) × €2
});

// --- DEFECT 2: deleting the last record must not manufacture savings ---------
test('PHANTOM SAVINGS guard: an empty date (no day doc, no logs) earns nothing', () => {
  const fin = calculateDailyFinancials(null, [], [{ id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 1, baseline: 15 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.eligible, false);
  assert.equal(fin.saved, 0);
  assert.equal(fin.baselineSaved, 0);
  assert.equal(fin.spent, 0);
});

test('PHANTOM SAVINGS guard: an explicitly tracked zero day is still eligible', () => {
  const day = { date: 'd', counts: {}, trackerSnapshots: { cig: snap(10, 15, 1) } };
  const fin = calculateDailyFinancials(day, [], [], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.eligible, true);
  assert.equal(fin.saved, 10); // a genuine zero day keeps its allowance
});

test('HISTORICAL with no stamp: a past date valued from the live config is flagged ambiguous', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 5 }, origin: 'MANUAL_ENTRY' }]; // no stamp
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 2, baseline: 15 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.ambiguous, true); // never a silently-confident historical value
});

// --- TASK A: no fabricated historical credit ---------------------------------
test('A: an unstamped historical date gains NO invented authoritative savings', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 5 }, origin: 'MANUAL_ENTRY' }]; // no stamp
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 15, pricePerUnit: 2, baseline: 20 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.saved, 0);        // NOT (15 − 5) × €2 = €20
  assert.equal(fin.baselineSaved, 0);
  assert.equal(fin.unresolved.saved, true);
  assert.equal(fin.ambiguous, true);
});

test('A: a fully stamped historical date retains its pricing after the current settings change', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 5 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 5, saved: 5, smokingUnits: 5, baselineSaved: 0 } }];
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 15, pricePerUnit: 2, baseline: 20 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.spent, 5);  // €1 historical price
  assert.equal(fin.saved, 5);  // reconstructed target 10, not the current 15
});

test('A: a known historical price keeps SPENT even when the target is unknown', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 5 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 6, smokingUnits: 5 } }]; // no saved/baselineSaved
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 15, pricePerUnit: 9, baseline: 20 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.spent, 6);        // preserved (5 × €1.20 stamped)
  assert.equal(fin.saved, 0);        // NOT invented from the current config
  assert.equal(fin.unresolved.saved, true);
});

// --- TASK B / point 10: zero-savings provenance ------------------------------
test('B: a DATED zero-savings snapshot (target == consumption) is a VERIFIED zero', () => {
  const day = { date: '2026-09-01', counts: { cig: 10 }, trackerSnapshots: { cig: snap(10, 10, 1) } };
  const fin = calculateDailyFinancials(day, [], [], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.spent, 10);
  assert.equal(fin.saved, 0);              // verified zero from a dated snapshot
  assert.equal(fin.unresolved.saved, false);
  assert.equal(fin.ambiguous, false);
});

test('B/10: a stamp-only saved:0 is NOT proof of zero (provenance insufficient)', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 10 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 10, saved: 0, smokingUnits: 10, baselineSaved: 0 } }];
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 1, baseline: 10 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.spent, 10);             // spending is preserved
  assert.equal(fin.unresolved.saved, true); // but the zero is not proven
});

// --- PART E: historical smokingUnits classification + migration guard --------
test('E1: historical smokingUnits use the DATED classification, not the current type', () => {
  const day = { date: '2026-09-01', counts: { cig: 3 }, trackerSnapshots: { cig: snap(10, 15, 1, 'CIGARETTE') } };
  const fin = calculateDailyFinancials(day, [], [{ id: 'cig', type: 'VAPE', limit: 10, pricePerUnit: 1, baseline: 15 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.smokingUnits, 3);       // historically a cigarette
  assert.equal(fin.unresolved.smokingUnits, false);
});

test('E1: an unproven historical classification does NOT add smoking units', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 3 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 3, saved: 7, smokingUnits: 3, baselineSaved: 0 } }];
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 1, baseline: 15 }], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.smokingUnits, 0);
  assert.equal(fin.unresolved.smokingUnits, true);
});

test('E2: an unreconstructible legacy date is classified B by the migration plan (never zeroed)', () => {
  // legacy money present, but the canonical allowance can't be reconstructed
  const day = { date: 'd', counts: { cig: 3 }, aggregateCredit: { saved: 7, wasted: 3, smokingUnits: 3, baselineSaved: 0 } };
  const plan = migrationPlan([{ date: 'd', day, logs: [] }], [], 1);
  assert.ok(plan[0].category === 'B' || plan[0].category === 'C'); // never 'A' with a fabricated −€7
});

// --- TASK C: conflicting historical stamps -----------------------------------
test('C: conflicting historical log stamps are flagged, not silently resolved', () => {
  const logs = [
    { id: 'A', logDate: '2026-09-01', counts: { cig: 2 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 2, saved: 8, smokingUnits: 2, baselineSaved: 0 } },  // price €1
    { id: 'B', logDate: '2026-09-01', counts: { cig: 2 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 4, saved: 16, smokingUnits: 2, baselineSaved: 0 } }, // price €2
  ];
  const fin = calculateDailyFinancials(null, logs, [], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.ambiguous, true);
  assert.ok(fin.conflicting.includes('cig'));
});

// --- TASK D: eligibility ------------------------------------------------------
test('D: a genuine zero day is eligible; a truly empty date is not', () => {
  const zeroDay = calculateDailyFinancials({ date: 'd', counts: {}, trackerSnapshots: { cig: snap(10, 15, 1) } }, [], [], 1, {});
  assert.equal(zeroDay.eligible, true);
  assert.equal(zeroDay.saved, 10);
  const empty = calculateDailyFinancials(null, [], [], 1, {});
  assert.equal(empty.eligible, false);
  assert.equal(empty.saved, 0);
});

// --- AUTHORITATIVE SAFETY: uncertain savings never reach canonicalCredit -------
test('SAFETY: an unresolved historical allowance contributes ZERO save/spend to canonicalCredit', () => {
  const logs = [{ id: 'L', logDate: '2026-09-01', counts: { cig: 5 }, origin: 'MANUAL_ENTRY' }];
  const fin = calculateDailyFinancials(null, logs, [{ id: 'cig', type: 'CIGARETTE', limit: 15, pricePerUnit: 2, baseline: 20 }], 1, { currentTrackingDate: '2026-10-01' });
  // No fabricated money; unproven classification yields no smoking units.
  assert.equal(fin.canonicalCredit.wasted, 0);
  assert.equal(fin.canonicalCredit.saved, 0);
  assert.equal(fin.canonicalCredit.baselineSaved, 0);
  assert.equal(fin.canonicalCredit.smokingUnits, 0);
  assert.equal(fin.unresolved.spent, true);
  assert.equal(fin.unresolved.saved, true);
  assert.equal(fin.unresolved.smokingUnits, true);
});

// Cross-platform parity: the same shared fixtures the Web
// (webApp/src/utils/domainFixtures.contract.test.js) and Kotlin
// (DomainContractFixturesTest) suites assert, run against the server port.
const sharedFixtures = JSON.parse(
  readFileSync(new URL('../shared-tests/domain-fixtures.json', import.meta.url), 'utf8'),
).fixtures;

for (const { case: name, input, expected } of sharedFixtures.filter((f) => f.op === 'dayCredit')) {
  test(`shared fixture parity — dayCredit: ${name}`, () => {
    assert.deepEqual(computeDayCredit(input.counts, input.trackerSnapshots, input.defaultUnitPrice), expected);
  });
}

for (const { case: name, input, expected } of sharedFixtures.filter((f) => f.op === 'lifetimeSmokingUnits')) {
  test(`shared fixture parity — lifetimeSmokingUnits: ${name}`, () => {
    assert.equal(nextLifetimeSmokingUnits(input.current, input.debit, input.credit), expected);
  });
}

test('lifetime smokingUnits: a back-fill under-count carried through migration floors at 0 on MANUAL_DELETE', () => {
  // A log for a since-deleted smoking tracker: the client back-fill (live
  // configs only) left lifetime smokingUnits at 0, yet the log is stamped 5.
  const log = {
    id: 'L', logDate: '2026-09-01', counts: { gone: 5 }, origin: 'MANUAL_ENTRY',
    trackerSnapshots: { gone: snap(0, 0, 1) },
    aggregateCredit: { wasted: 5, saved: 0, smokingUnits: 5, baselineSaved: 0 },
  };
  const [p] = migrationPlan([{ date: '2026-09-01', day: null, logs: [log] }], [], 1);
  // Stamp == canonical ⇒ Category D: migration adds NO delta, so lifetime
  // stays at the under-counted 0 while the ledger folds canonical 5.
  assert.equal(p.category, 'D');
  assert.equal(p.deltaSmokingUnits, 0);
  assert.equal(p.canonicalSmokingUnits, 5);
  const lifetimeAfterMigration = 0 + p.deltaSmokingUnits;
  // MANUAL_DELETE of the only log ⇒ date ineligible ⇒ debit the folded canonical.
  const after = calculateDailyFinancials(null, [], [], 1);
  assert.equal(after.eligible, false);
  assert.equal(lifetimeAfterMigration - p.canonicalSmokingUnits, -5); // the unfloored write
  assert.equal(nextLifetimeSmokingUnits(lifetimeAfterMigration, p.canonicalSmokingUnits, 0), 0);
  // MANUAL_UPDATE (replace 5 → 2) from the same state also floors.
  assert.equal(nextLifetimeSmokingUnits(lifetimeAfterMigration, 5, 2), 0);
});

test('lifetime smokingUnits floor leaves money fields signed and rounds to whole units', () => {
  assert.equal(nextLifetimeSmokingUnits(10, 2.4, 0), 8);
  assert.equal(nextLifetimeSmokingUnits(undefined, 3, null), 0);
  assert.equal(roundMoney(0 - 5), -5); // money is not floored
});

test('index.js: every lifetimeAggregates.smokingUnits write goes through nextLifetimeSmokingUnits', () => {
  // index.js needs firebase-admin at import time, so pin its write sites by source.
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  const writes = src.split(/\r?\n/).filter((l) => /^\s*smokingUnits:\s*\S/.test(l) && /cur|Agg/.test(l));
  assert.equal(writes.length, 4);
  for (const line of writes) assert.match(line, /nextLifetimeSmokingUnits\(/);
});

// ============================================================================
// REGRESSION SUITE: FULL REPOSITORY REMEDIATION (FIX 1, 2, 6, 7, 15)
// ============================================================================

test('FIX 1: Strict count ownership prevents double counting when closing day', () => {
  // Day document owns count = 3, manual log owns count = 2
  const dayDocOwned = { date: '2026-10-01', counts: { cig: 3 }, trackerSnapshots: { cig: snap(10, 15, 1) } };
  const manualLogs = [
    { id: 'log1', logDate: '2026-10-01', counts: { cig: 2 }, origin: 'MANUAL_ENTRY', aggregateCredit: { wasted: 2, saved: 0, smokingUnits: 2, baselineSaved: 0 } },
  ];
  // 1. Initial calculation: canonical combined count = 5
  const initialFin = calculateDailyFinancials(dayDocOwned, manualLogs, [], 1);
  assert.equal(initialFin.counts.cig, 5, 'Canonical total must be 3 + 2 = 5');
  assert.equal(initialFin.spent, 5);
  assert.equal(initialFin.saved, 5); // 10 - 5 = 5

  // 2. DAY_CLOSE invariant: days/{date}.counts retains ONLY day-document owned counts (3).
  // dailyFinancials/{date}.countsByTracker stores canonical combined counts (5).
  // Closing must NEVER write 5 back into days/{date}.counts.
  const closedDayDoc = { ...dayDocOwned, status: 'closed' }; // still counts: { cig: 3 }
  const afterCloseFin = calculateDailyFinancials(closedDayDoc, manualLogs, [], 1);
  assert.equal(afterCloseFin.counts.cig, 5, 'Recalculation after close must STILL be 5, never 7');
  assert.equal(afterCloseFin.spent, 5);

  // 3. Repeated close (idempotency check)
  const repeatedCloseFin = calculateDailyFinancials(closedDayDoc, manualLogs, [], 1);
  assert.equal(repeatedCloseFin.counts.cig, 5, 'Repeated close remains 5');
});

test('FIX 2: Multi-tracker manual log with snapshots calculates exact per-tracker unit prices', () => {
  // Tracker A: 2 × €1 = €2
  // Tracker B: 3 × €2 = €6
  // Total spent = €8, never €16!
  const logWithSnapshots = {
    id: 'multi_log',
    logDate: '2026-09-15',
    counts: { trkA: 2, trkB: 3 },
    origin: 'MANUAL_ENTRY',
    trackerSnapshots: {
      trkA: { unitPrice: 1, target: 5, baseline: 5, type: 'CIGARETTE' },
      trkB: { unitPrice: 2, target: 5, baseline: 5, type: 'CIGARETTE' },
    },
    aggregateCredit: { wasted: 8, saved: 0, smokingUnits: 5, baselineSaved: 0 },
  };

  const snapA = deriveSnapshotFromLog(logWithSnapshots, 'trkA', 'CIGARETTE');
  const snapB = deriveSnapshotFromLog(logWithSnapshots, 'trkB', 'CIGARETTE');
  assert.ok(snapA);
  assert.ok(snapB);
  assert.equal(snapA.unitPrice, 1);
  assert.equal(snapB.unitPrice, 2);

  const fin = calculateDailyFinancials(null, [logWithSnapshots], [], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.spent, 8, 'Total spent must be €8, never multiplied');
  assert.equal(fin.counts.trkA, 2);
  assert.equal(fin.counts.trkB, 3);
});

test('FIX 2: Legacy multi-tracker manual log without per-tracker snapshots does NOT divide total wasted across counts', () => {
  // Legacy log without snapshots: aggregate wasted = 8, counts: { trkA: 2, trkB: 3 }
  // Dividing 8/2 = 4 and 8/3 = 2.67 would fabricate prices and duplicate spending.
  const legacyMultiLog = {
    id: 'legacy_multi',
    logDate: '2026-09-15',
    counts: { trkA: 2, trkB: 3 },
    origin: 'MANUAL_ENTRY',
    aggregateCredit: { wasted: 8, saved: 0, smokingUnits: 5, baselineSaved: 0 },
  };

  const snapA = deriveSnapshotFromLog(legacyMultiLog, 'trkA', 'CIGARETTE');
  const snapB = deriveSnapshotFromLog(legacyMultiLog, 'trkB', 'CIGARETTE');
  assert.equal(snapA, null, 'Must be null (unresolved) rather than fabricating unit price');
  assert.equal(snapB, null, 'Must be null (unresolved) rather than fabricating unit price');

  const fin = calculateDailyFinancials(null, [legacyMultiLog], [], 1, { currentTrackingDate: '2026-10-01' });
  assert.equal(fin.unresolved.spent, true, 'Spent must be marked unresolved');
  assert.equal(fin.canonicalCredit.wasted, 0, 'No manufactured money in canonicalCredit');
});

test('FIX 6 & FIX 7: Migration plan reconciles all four metrics for Category A and reports clean Category D', () => {
  const dayA = {
    date: '2026-10-01', counts: { cig: 5 }, trackerSnapshots: { cig: snap(10, 15, 1) },
    aggregateCredit: { saved: 15, wasted: 5, smokingUnits: 5, baselineSaved: 20 },
  };
  const dayD = {
    date: '2026-10-02', counts: { cig: 5 }, trackerSnapshots: { cig: snap(10, 15, 1) },
    aggregateCredit: { saved: 5, wasted: 5, smokingUnits: 5, baselineSaved: 10 },
  };

  const plan = migrationPlan([
    { date: '2026-10-01', day: dayA, logs: [] },
    { date: '2026-10-02', day: dayD, logs: [] },
  ], [{ id: 'cig', type: 'CIGARETTE' }], 1);

  // Category A: all 4 metrics reconciled
  const itemA = plan.find((p) => p.date === '2026-10-01');
  assert.equal(itemA.category, 'A');
  assert.equal(itemA.legacySaved, 15);
  assert.equal(itemA.canonicalSaved, 5);
  assert.equal(itemA.deltaSaved, -10);
  assert.equal(itemA.deltaWasted, 0); // 5 -> 5
  assert.equal(itemA.deltaSmokingUnits, 0); // 5 -> 5
  assert.equal(itemA.deltaBaselineSaved, -10); // 20 -> 10 (baseline is 15 - 5 = 10)

  // Category D: zero deltas for all 4 metrics
  const itemD = plan.find((p) => p.date === '2026-10-02');
  assert.equal(itemD.category, 'D');
  assert.equal(itemD.deltaSaved, 0);
  assert.equal(itemD.deltaWasted, 0);
  assert.equal(itemD.deltaSmokingUnits, 0);
  assert.equal(itemD.deltaBaselineSaved, 0);
});

test('FIX 15: Consistent monetary precision (2 decimal places without floating point drift)', () => {
  const day = {
    date: '2026-10-01',
    counts: { cig: 3 },
    trackerSnapshots: { cig: snap(10, 15, 0.33) },
  };
  const fin = calculateDailyFinancials(day, [], [], 0.33);
  // 3 * 0.33 = 0.99
  assert.equal(fin.spent, 0.99);
  // (10 - 3) * 0.33 = 2.31
  assert.equal(fin.saved, 2.31);
  // (15 - 3) * 0.33 = 3.96
  assert.equal(fin.baselineSaved, 3.96);
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
});

test('Financial rounding: symmetric commercial half-away-from-zero precision policy', () => {
  // Required boundary cases from release gate
  assert.equal(roundMoney(1.005), 1.01, '1.005 rounds up to 1.01');
  assert.equal(roundMoney(10.075), 10.08, '10.075 overcomes IEEE 754 float representation and rounds to 10.08');
  assert.equal(roundMoney(-1.005), -1.01, '-1.005 rounds symmetrically away from zero to -1.01');
  assert.equal(roundMoney(-10.075), -10.08, '-10.075 rounds symmetrically away from zero to -10.08');
  assert.equal(roundMoney(0), 0);
  assert.equal(roundMoney(1.004), 1.00);
  assert.equal(roundMoney(-1.004), -1.00);
  assert.equal(roundMoney(0.125), 0.13);
  assert.equal(roundMoney(-0.125), -0.13);
  // Computed binary float half-cent values that land 1 ULP below .xx5 in IEEE-754
  assert.equal(roundMoney(3 * 0.075), 0.23, '3 * 0.075 = 0.22499999999999998 rounds half-away-from-zero to 0.23');
  assert.equal(roundMoney(-3 * 0.075), -0.23, '-3 * 0.075 rounds symmetrically to -0.23');
  assert.equal(roundMoney(1.4 + 0.005), 1.41, '1.4 + 0.005 = 1.4049999999999998 rounds to 1.41');
  assert.equal(roundMoney(-1.4 - 0.005), -1.41, '-1.4 - 0.005 rounds symmetrically to -1.41');
  // QA-03: realistic 3-decimal price x integer count ties — the fixed 1e-12
  // tolerance was below one ulp of the shifted value and rounded these DOWN.
  // Mirrors the web/Kotlin clients and shared-tests/domain-fixtures.json.
  assert.equal(roundMoney(4.249 * 35), 148.72);
  assert.equal(roundMoney(4.975 * 33), 164.18);
  assert.equal(roundMoney(1.005 * 131), 131.66);
  assert.equal(roundMoney(0.563 * 245), 137.94);
  assert.equal(roundMoney(-4.249 * 35), -148.72);
  assert.equal(roundMoney(4.249 * 34), 144.47);

  // Repeated positive and negative lifetime corrections (no asymmetric drift)
  let lifetimeCorrection = 0;
  for (let i = 0; i < 1000; i++) {
    lifetimeCorrection = roundMoney(lifetimeCorrection + roundMoney(1.005));
    lifetimeCorrection = roundMoney(lifetimeCorrection + roundMoney(-1.005));
  }
  assert.equal(lifetimeCorrection, 0, 'Symmetric corrections over 1000 iterations must yield 0 net drift');

  // Per-item vs per-day rounding policy:
  // Items accumulate at exact fractional rates; rounding occurs at the day aggregate boundary.
  // For a roll-your-own tracker at €0.125 per unit:
  // 1 unit = €0.125 -> rounds to €0.13 at day boundary
  // 2 units = €0.25 -> rounds to €0.25 at day boundary
  // 3 units = €0.375 -> rounds to €0.38 at day boundary
  // If rounded per-item, 3 units might erroneously be 3 * 0.13 = €0.39 or 3 * 0.12 = €0.36.
  const ryoSnap = { unitPrice: 0.125, target: 10, isFinanciallyTracked: true };
  const day1 = computeDayCredit({ ryo: 1 }, { ryo: ryoSnap });
  const day2 = computeDayCredit({ ryo: 2 }, { ryo: ryoSnap });
  const day3 = computeDayCredit({ ryo: 3 }, { ryo: ryoSnap });
  assert.equal(day1.wasted, 0.13, '1 unit of 0.125 rounds to 0.13');
  assert.equal(day2.wasted, 0.25, '2 units of 0.125 is 0.25');
  assert.equal(day3.wasted, 0.38, '3 units of 0.125 is 0.375 -> rounds to 0.38, not per-item 0.39');

  // Large transaction sequence (10,000 operations)
  let balance = 1000.00;
  for (let i = 0; i < 10000; i++) {
    // Add 10.075 rounded to 10.08, subtract 10.075 rounded to 10.08
    balance = roundMoney(balance + roundMoney(10.075));
    balance = roundMoney(balance - roundMoney(10.075));
  }
  assert.equal(balance, 1000.00, 'Balance must remain exactly 1000.00 without floating point drift after 10000 ops');
});

test('stampFromConfig: a tracker without its own price is stamped at the profile default, not as unknown (M1)', () => {
  const cfg = { id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: null, baseline: 15 };
  const stamp = stampFromConfig(cfg, 0.5);
  assert.equal(stamp.unitPrice, 0.5);
  assert.equal(stampFromConfig({ ...cfg, pricePerUnit: 0 }, 0.5).unitPrice, 0, 'an explicit 0 price is kept');
  assert.equal(stampFromConfig({ ...cfg, pricePerUnit: 2 }, 0.5).unitPrice, 2);
  // The stamp is dated truth: the canonical credit prices it, rather than
  // leaving spent/saved unresolved at €0.
  const day = { date: '2026-10-23', counts: { cig: 3 }, trackerSnapshots: { cig: stamp } };
  const fin = calculateDailyFinancials(day, [], [cfg], 0.5, { currentTrackingDate: '2026-10-23' });
  assert.deepEqual(fin.canonicalCredit, { wasted: 1.5, saved: 3.5, smokingUnits: 3, baselineSaved: 6 });
  assert.equal(fin.unresolved.spent, false);
  assert.equal(fin.unresolved.saved, false);
  // Parity with the client formula over the same stamp.
  assert.deepEqual(computeDayCredit(day.counts, day.trackerSnapshots, 0.5), fin.canonicalCredit);
});

test('manualUpdateCredit: a past-date edit of an unstamped legacy log never keeps the old-count spend', () => {
  const cfg = [{ id: 'a', type: 'CIGARETTE', limit: 10, pricePerUnit: 0.5 }];
  const opts = { currentTrackingDate: '2026-11-02' };
  // Pre-stamp legacy log: 2 cigs, €1 spent, no trackerSnapshots.
  const before = { id: 'L1', logDate: '2026-10-01', counts: { a: 2 }, aggregateCredit: { wasted: 1, saved: 4, smokingUnits: 2, baselineSaved: 0 } };
  assert.equal(calculateDailyFinancials(null, [before], cfg, 0.5, opts).canonicalCredit.wasted, 1);

  const { credit, unresolvedEconomics } = manualUpdateCredit({ a: 5 }, {}, false, 0.5);
  assert.equal(unresolvedEconomics, true);
  assert.equal(credit.wasted, 0);
  const after = { ...before, counts: { a: 5 }, trackerSnapshots: {}, aggregateCredit: credit };
  const fin = calculateDailyFinancials(null, [after], cfg, 0.5, opts);
  // Previously €1 (price silently re-derived as €0.20) and reported as resolved.
  assert.equal(fin.canonicalCredit.wasted, 0);
  assert.equal(fin.unresolved.spent, true, 'unknown spend must be reported as unresolved, not as a wrong number');
});

test('manualUpdateCredit: a past-date edit re-prices from the log\'s own stamps', () => {
  const stamps = { a: snap(10, null, 0.5) };
  const { credit, unresolvedEconomics } = manualUpdateCredit({ a: 5 }, stamps, false, 2);
  assert.equal(unresolvedEconomics, false);
  assert.deepEqual(credit, { saved: 0, wasted: 2.5, smokingUnits: 5, baselineSaved: 0 });
  // A partially stamped edit is still unknown money.
  assert.equal(manualUpdateCredit({ a: 5, b: 1 }, stamps, false, 2).unresolvedEconomics, true);
  // An untracked tracker needs no price.
  assert.equal(manualUpdateCredit({ a: 1 }, { a: { ...stamps.a, unitPrice: null, isFinanciallyTracked: false } }, false, 2).unresolvedEconomics, false);
});

test('manualUpdateCredit: the current tracking date prices from its (live) stamps', () => {
  const { credit, unresolvedEconomics } = manualUpdateCredit({ a: 3 }, { a: snap(10, null, 1) }, true, 0.5);
  assert.equal(unresolvedEconomics, false);
  assert.equal(credit.wasted, 3);
  assert.equal(credit.saved, 0, 'the allowance is day-level, never per log');
});

test('F-01: persistent empty-day policy across reload for zero-consumption, emptied open day, remaining manual logs, and closed historical day', () => {
  // 1. Legitimate zero-consumption tracking day (incremented then decremented to 0)
  const legitZeroDay = {
    date: '2026-10-01',
    status: 'open',
    counts: {},
    trackerSnapshots: { cig: snap(10, 15, 1) },
  };
  const finZero = calculateDailyFinancials(legitZeroDay, [], [{ id: 'cig', type: 'CIGARETTE', limit: 10, pricePerUnit: 1, baseline: 15 }], 1, {
    currentTrackingDate: '2026-10-01',
    ledgerSnapshots: { cig: snap(10, 15, 1) },
  });
  assert.equal(finZero.eligible, true, 'legitimate zero-consumption day must remain eligible');
  assert.equal(finZero.saved, 10);
  assert.equal(finZero.baselineSaved, 15);

  // 2. Emptied open day caused by deleting its last tracker, reloaded from Firestore
  const reloadedEmptiedDay = {
    date: '2026-10-01',
    status: 'open',
    counts: {},
    trackerSnapshots: {},
  };
  const finEmptied = calculateDailyFinancials(reloadedEmptiedDay, [], [], 1, {
    currentTrackingDate: '2026-10-01',
    ledgerSnapshots: { cig: snap(10, 15, 1) },
  });
  assert.equal(finEmptied.eligible, false, 'reloaded emptied open day must NOT be eligible');
  assert.equal(finEmptied.saved, 0, 'deleted tracker snapshot must not produce phantom savings');
  assert.equal(finEmptied.baselineSaved, 0);
  assert.equal(finEmptied.snapshots.cig, undefined, 'deleted tracker snapshot must be pruned from dailyFinancials');

  // 3. Emptied open day containing remaining manual logs
  const remainingLogs = [{
    id: 'm1',
    logDate: '2026-10-01',
    counts: { vape: 2 },
    origin: 'MANUAL_ENTRY',
    trackerSnapshots: { vape: snap(8, 10, 2) },
    aggregateCredit: { wasted: 4, saved: 0, smokingUnits: 2, baselineSaved: 0 },
  }];
  const finWithLogs = calculateDailyFinancials(
    reloadedEmptiedDay,
    remainingLogs,
    [{ id: 'vape', type: 'CIGARETTE', limit: 8, pricePerUnit: 2, baseline: 10, isFinanciallyTracked: true, isPrimaryTracked: true }],
    1,
    {
      currentTrackingDate: '2026-10-01',
      ledgerSnapshots: { cig: snap(10, 15, 1), vape: snap(8, 10, 2) },
    }
  );
  assert.equal(finWithLogs.eligible, true, 'day with remaining manual logs must stay eligible');
  assert.equal(finWithLogs.snapshots.cig, undefined, 'deleted tracker cig must not remain in ledger snapshots');
  assert.equal(finWithLogs.counts.vape, 2);
  assert.equal(finWithLogs.spent, 4);
  assert.equal(finWithLogs.saved, 12, 'only remaining tracker vape contributes savings ((8-2)*2 = 12)');

  // 4. Closed historical day whose snapshots must remain intact after tracker deletion
  const closedHistoricalDay = {
    date: '2026-09-15',
    status: 'closed',
    foldedIntoLifetime: true,
    counts: { cig: 4 },
    trackerSnapshots: { cig: snap(10, 15, 1) },
  };
  const finClosed = calculateDailyFinancials(closedHistoricalDay, [], [], 1, {
    currentTrackingDate: '2026-10-01',
    ledgerSnapshots: { cig: snap(10, 15, 1) },
  });
  assert.equal(finClosed.eligible, true);
  assert.ok(finClosed.snapshots.cig, 'closed historical day must keep its frozen snapshot');
  assert.equal(finClosed.spent, 4);
  assert.equal(finClosed.saved, 6);
  assert.equal(finClosed.baselineSaved, 11);
});

test('F-03 OPTION_B: historical edit validation and unrelated incomplete snapshot handling', () => {
  const closedDay = {
    date: '2026-09-15',
    status: 'closed',
    counts: { cig: 5 },
    trackerSnapshots: {
      cig: snap(10, 15, 1),
      unrelated: { type: 'OTHER', target: 0, baseline: null, unitPrice: null, isFinanciallyTracked: true },
    },
  };

  // Unrelated zero-count zero-target incomplete snapshot must not mark day unresolved or reject edit
  const finBeforeResolve = calculateDailyFinancials(
    { ...closedDay, counts: { cig: 3 } },
    [],
    [],
    1,
    { currentTrackingDate: '2026-10-01' }
  );
  assert.equal(finBeforeResolve.unresolved.spent, false);
  assert.equal(finBeforeResolve.unresolved.saved, false);
  assert.equal(finBeforeResolve.spent, 3);
  assert.equal(finBeforeResolve.saved, 7);

  const resolveHistoricalDayEdit = financialModule.resolveHistoricalDayEdit;
  assert.equal(typeof resolveHistoricalDayEdit, 'function', 'resolveHistoricalDayEdit must be exported');
  const merged = resolveHistoricalDayEdit(closedDay, { cig: 3, ghostZero: 0 }, {});
  assert.deepEqual(merged, { cig: 3 }, 'explicit zero for unreferenced tracker is ignored and cig is updated');

  // Setting existing tracker to 0 drops key for map replacement while preserving frozen snapshot allowance
  const mergedZero = resolveHistoricalDayEdit(closedDay, { cig: 0 }, {});
  assert.deepEqual(mergedZero, {}, 'setting existing tracker to 0 removes key from counts map');
  const finZeroEdit = calculateDailyFinancials(
    { ...closedDay, counts: mergedZero },
    [],
    [],
    1,
    { currentTrackingDate: '2026-10-01' }
  );
  assert.equal(finZeroEdit.spent, 0);
  assert.equal(finZeroEdit.saved, 10, 'frozen snapshot still credits full target allowance when count is edited to 0');

  // Editing a tracker with no historical snapshot must be rejected with HISTORICAL_PRICE_UNAVAILABLE
  assert.throws(
    () => resolveHistoricalDayEdit(closedDay, { cig: 3, unpricedNew: 2 }, {}),
    /HISTORICAL_PRICE_UNAVAILABLE/
  );

  // Editing a closed day whose relevant snapshot lacks unitPrice must be rejected rather than zeroing savings
  const unpricedClosedDay = {
    date: '2026-09-15',
    status: 'closed',
    counts: { cig: 5 },
    trackerSnapshots: {
      cig: { type: 'CIGARETTE', target: 10, baseline: 15, unitPrice: null, isFinanciallyTracked: true },
    },
  };
  assert.throws(
    () => resolveHistoricalDayEdit(unpricedClosedDay, { cig: 2 }, {}),
    /HISTORICAL_PRICE_UNAVAILABLE/
  );
});
