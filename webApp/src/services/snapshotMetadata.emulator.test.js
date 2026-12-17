/**
 * IR-01 — real Firestore Web SDK snapshot metadata / acknowledgement behaviour.
 *
 * Unit tests mock `onSnapshot`, so they cannot prove what the SDK actually
 * delivers. These tests use @firebase/rules-unit-testing (real Firestore SDK +
 * emulator + real rules) and the production `RegistryService.subscribeToDay` /
 * `RegistryService.adjustCounter` implementations.
 *
 * Verified against the real SDK:
 *  - `{ includeMetadataChanges: true }` delivers the local pending snapshot
 *    (`fromCache:false, hasPendingWrites:true`) AND the metadata-only server
 *    confirmation (`fromCache:false, hasPendingWrites:false`);
 *  - without `includeMetadataChanges`, the metadata-only confirmation is NOT
 *    delivered (so the listener could never observe server confirmation for a
 *    pending write);
 *  - a transaction can resolve before its listener snapshot is delivered;
 *  - a legacy full-replace removing `rev` followed by a current transaction
 *    resets the epoch to 1 and both server snapshots are delivered.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';

const holder = vi.hoisted(() => ({ db: null }));
vi.mock('../firebase', () => ({
  get db() { return holder.db; },
}));

const { RegistryService } = await import('./registryService');

const UID = 'snapalice';
const PROFILE = {
  name: '', accent: '#FF5F5F', widgetSize: 'MEDIUM', purchaseType: 'PACK',
  unitPrice: 0.5, pouchPrice: 0, estimatedYield: 0, dayStartHour: 6,
  lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
  smokingUnitsMigrated: true, schemaVersion: 2,
};
const CIG = { name: 'Cigarettes', limit: 10, order: 0, type: 'CIGARETTE', pricePerUnit: 1, isFinanciallyTracked: true, isPrimaryTracked: true };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, label, timeout = 6000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await sleep(25);
  }
  throw new Error(`waitFor timeout: ${label}`);
};
const day = (date, rev, count = 4) => ({
  date, counts: { cig: count }, trackerSnapshots: {}, status: 'open', rev,
  aggregateCredit: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
});

let env;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-tabakpp-snapshotmeta',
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

const seedDay = (date, rev, count = 4) => env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), 'users', UID, 'days', date), day(date, rev, count));
});

const subscribe = (date) => {
  const events = [];
  const unsub = RegistryService.subscribeToDay(UID, date, (data, meta) => {
    events.push({ at: Date.now(), rev: data?.rev, count: data?.counts?.cig, meta });
  }, (err) => { throw err; });
  return { events, unsub };
};

describe('IR-01 — real SDK metadata and acknowledgement', () => {
  it('subscribeToDay requests metadata changes: receives local pending + metadata-only server confirmation', async () => {
    const date = '2026-07-30';
    await seedDay(date, 5, 4);
    const { events, unsub } = subscribe(date);
    try {
      await waitFor(() => events.some((e) => e.meta && e.meta.fromCache === false && e.meta.hasPendingWrites === false && e.rev === 5), 'initial server snapshot');
      const before = events.length;
      // Plain write (legacy-shape client / local pending write) -> real SDK emits
      // pending snapshot then metadata-only confirmation.
      await updateDoc(doc(holder.db, 'users', UID, 'days', date), { counts: { cig: 5 }, rev: 6 });
      await waitFor(() => events.slice(before).some((e) => e.meta.hasPendingWrites === true && e.rev === 6), 'pending snapshot');
      await waitFor(() => events.slice(before).some((e) => e.meta.hasPendingWrites === false && e.meta.fromCache === false && e.rev === 6), 'server confirmation');
      const pending = events.findIndex((e) => e.meta.hasPendingWrites === true && e.rev === 6);
      const confirmed = events.findIndex((e) => e.meta.hasPendingWrites === false && e.meta.fromCache === false && e.rev === 6);
      expect(pending).toBeGreaterThanOrEqual(0);
      expect(confirmed).toBeGreaterThan(pending);
      // The server-confirmed predicate the hook uses requires BOTH flags false.
      expect(events[confirmed].meta).toEqual({ fromCache: false, hasPendingWrites: false });
      console.log('IR01_PENDING_SERVER_EVENTS', JSON.stringify(events.slice(before).map((e) => ({ rev: e.rev, ...e.meta }))));
    } finally { unsub(); }
  });

  it('contrast: without includeMetadataChanges the metadata-only server confirmation is NOT delivered', async () => {
    const date = '2026-07-31';
    await seedDay(date, 5, 4);
    const events = [];
    const unsub = onSnapshot(doc(holder.db, 'users', UID, 'days', date), (s) => {
      events.push({ rev: s.data()?.rev, fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites });
    });
    try {
      // Let the initial listener settle.
      await sleep(900);
      const before = events.length;
      await updateDoc(doc(holder.db, 'users', UID, 'days', date), { counts: { cig: 5 }, rev: 6 });
      await waitFor(() => events.slice(before).some((e) => e.hasPendingWrites === true && e.rev === 6), 'pending snapshot without metadata option');
      await sleep(900);
      const confirmations = events.slice(before).filter((e) => e.hasPendingWrites === false && e.fromCache === false && e.rev === 6);
      // Real SDK observation: no metadata-only event without the option.
      expect(confirmations).toHaveLength(0);
      console.log('IR01_NO_METADATA_OPTION_EVENTS', JSON.stringify(events.slice(before)));
    } finally { unsub(); }
  });

  it('transaction completion vs snapshot delivery: returned rev is eventually confirmed by a server snapshot', async () => {
    const date = '2026-08-01';
    await seedDay(date, 10, 5);
    const { events, unsub } = subscribe(date);
    try {
      await waitFor(() => events.some((e) => e.rev === 10 && e.meta?.hasPendingWrites === false), 'initial rev10 snapshot');
      const before = events.length;
      const result = await RegistryService.adjustCounter(UID, 'cig', 1, date, 1);
      const beforeResolve = events.slice(before);
      await waitFor(() => events.slice(before).some((e) => e.meta?.hasPendingWrites === false && e.meta?.fromCache === false && e.rev === result.rev), 'server snapshot for committed rev');
      const after = events.slice(before);
      const confirmedIndex = after.findIndex((e) => e.meta?.hasPendingWrites === false && e.rev === result.rev);
      expect(result.rev).toBe(11);
      expect(result.counts.cig).toBe(6);
      expect(confirmedIndex).toBeGreaterThanOrEqual(0);
      // Record whether the committed-rev snapshot was delivered before the
      // transaction promise resolved or after (both orderings must converge).
      const snapshotBeforeResolve = beforeResolve.some((e) => e.meta?.hasPendingWrites === false && e.rev === result.rev);
      console.log('IR01_TX_ORDER', JSON.stringify({
        resultRev: result.rev,
        snapshotBeforeResolve,
        eventsAtResolve: beforeResolve.length,
        eventsAfterWait: after.map((e) => ({ rev: e.rev, count: e.count, ...e.meta })),
      }));
    } finally { unsub(); }
  });

  it('legacy rev reset then current transaction initialises rev 1; both server snapshots delivered', async () => {
    const date = '2026-08-02';
    await seedDay(date, 10, 5);
    const { events, unsub } = subscribe(date);
    try {
      await waitFor(() => events.some((e) => e.rev === 10 && e.meta?.hasPendingWrites === false), 'initial rev10');
      const before = events.length;
      // Legacy v1.0.6/v1.0.7 full-replace shape: no rev field.
      await setDoc(doc(holder.db, 'users', UID, 'days', date), {
        date, counts: { cig: 5 }, trackerSnapshots: {}, status: 'open',
        aggregateCredit: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
      });
      await waitFor(() => events.slice(before).some((e) => e.meta?.hasPendingWrites === false && e.meta?.fromCache === false && e.rev === undefined), 'legacy reset snapshot');
      const result = await RegistryService.adjustCounter(UID, 'cig', 1, date, 1);
      expect(result.rev).toBe(1);
      await waitFor(() => events.slice(before).some((e) => e.meta?.hasPendingWrites === false && e.meta?.fromCache === false && e.rev === 1), 'new epoch rev1 snapshot');
      console.log('IR01_RESET_EVENTS', JSON.stringify(events.slice(before).map((e) => ({ rev: e.rev, ...e.meta }))));
    } finally { unsub(); }
  });
});
