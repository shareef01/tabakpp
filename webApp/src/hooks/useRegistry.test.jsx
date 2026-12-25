import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { RegistryService } from '../services/registryService';
import { SmokingCalculator } from '../utils/smokingCalculator';
import { useRegistry } from './useRegistry';

// Capture the subscription callbacks so tests can drive Firestore snapshots
// by hand. RegistryService is fully mocked; the real SmokingCalculator runs so
// the derived metrics are exercised for real.
const cap = vi.hoisted(() => ({
  profileCb: { current: null },
  profileErr: { current: null },
  configsCb: { current: null },
  logsCb: { current: null },
  daysCb: { current: null },
  dayCb: { current: null },
  avatarCb: { current: null },
  ledgersCb: { current: null },
  // Counts canonical-ledger subscriptions: a LEGACY account has no ledger by
  // definition, so subscribing would cost a query + listener for an empty
  // collection on every app start (Spark read budget).
  ledgerSubs: { current: 0 },
  unsub: { profile: vi.fn(), configs: vi.fn(), logs: vi.fn(), days: vi.fn(), day: vi.fn(), avatar: vi.fn(), ledgers: vi.fn() },
}));

vi.mock('firebase/firestore', () => ({
  doc: (_db, ...path) => ({ path: path.join('/') }),
  onSnapshot: (_ref, cb, errCb) => {
    cap.profileCb.current = cb;
    cap.profileErr.current = errCb || null;
    return cap.unsub.profile;
  },
}));

vi.mock('../services/registryService', () => ({
  MAX_TRACKERS: 8,
  RegistryService: {
    subscribeToConfigs: (_uid, cb, errCb) => {
      cap.configsCb.current = cb;
      cap.configsErr = errCb;
      return cap.unsub.configs;
    },
    subscribeToLogs: (_uid, cb, errCb) => {
      cap.logsCb.current = cb;
      cap.logsErr = errCb;
      return cap.unsub.logs;
    },
    subscribeToDays: (_uid, cb, errCb) => {
      cap.daysCb.current = cb;
      cap.daysErr = errCb;
      return cap.unsub.days;
    },
    subscribeToDay: (_uid, _date, cb, errCb) => {
      cap.dayCb.current = cb;
      cap.dayErr = errCb;
      return cap.unsub.day;
    },
    subscribeToProfileExtra: (_uid, cb) => {
      cap.avatarCb.current = cb;
      return cap.unsub.avatar;
    },
    subscribeToLedgers: (_uid, cb, errCb) => {
      cap.ledgerSubs.current += 1;
      cap.ledgersCb.current = cb;
      cap.ledgersErr = errCb;
      return cap.unsub.ledgers;
    },
    reconcileStaleDays: vi.fn(),
    adjustCounter: vi.fn(),
    closeDay: vi.fn(),
    reorderConfigs: vi.fn(),
    addProtocol: vi.fn(),
    updateProtocol: vi.fn(),
    deleteProtocol: vi.fn(),
    updateHistoricalLog: vi.fn(),
    updateHistoricalDay: vi.fn(),
    deleteLog: vi.fn(),
    restoreLog: vi.fn(),
    createManualEntry: vi.fn(),
    updateAvatar: vi.fn(),
  },
}));

const USER = { uid: 'u1' };
const TODAY = '2026-07-20';
const CIG = { id: 'cig', name: 'Cigarette', type: 'CIGARETTE', limit: 10, pricePerUnit: 1.0, isPrimaryTracked: true };

const profileSnap = (data) => ({ exists: () => true, data: () => data });
const defaultProfile = (over = {}) => ({
  lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 },
  accent: '#111', widgetSize: 'MEDIUM', unitPrice: 0.5, dayStartHour: 6, ...over,
});
const dayData = (counts = {}, over = {}) => ({ date: TODAY, counts, trackerSnapshots: {}, status: 'open', ...over });

// Mount the hook and push an initial profile/configs/logs/day snapshot through.
const mountHydrated = ({ user = USER, profile = defaultProfile(), configs = [CIG], logs = [], day = dayData(), ledgers = [] } = {}) => {
  // Pinned clock aligned with the fixed TODAY prop (Android test-seam parity):
  // mutation-time date derivation must resolve to TODAY, not the real clock.
  const pinnedNow = () => new Date('2026-07-20T12:00:00');
  const view = renderHook((props) => useRegistry(props.user, TODAY, 0.5, null, pinnedNow), { initialProps: { user } });
  if (user) {
    act(() => cap.profileCb.current(profileSnap(profile)));
    act(() => cap.configsCb.current(configs));
    act(() => cap.logsCb.current(logs));
    act(() => cap.daysCb.current([]));
    act(() => cap.dayCb.current(day));
    act(() => cap.avatarCb.current({ avatar: null }));
    // Only an OPTION_B/MIGRATING account subscribes to the canonical ledger.
    if (cap.ledgersCb.current) act(() => cap.ledgersCb.current(ledgers));
  }
  return view;
};

beforeEach(() => {
  cap.profileCb.current = null;
  cap.configsCb.current = null;
  cap.logsCb.current = null;
  cap.daysCb.current = null;
  cap.dayCb.current = null;
  cap.avatarCb.current = null;
  cap.ledgersCb.current = null;
  cap.ledgerSubs.current = 0;
  vi.clearAllMocks();
  // Re-establish a resolving default for every action spy (clearAllMocks keeps
  // implementations, but individual tests may override closeDay).
  for (const fn of Object.values(RegistryService)) {
    if (vi.isMockFunction(fn)) fn.mockResolvedValue(undefined);
  }
});

describe('useRegistry hydration', () => {
  it('subscribes and exposes configs, logs, settings and clears loading', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ accent: '#abc', unitPrice: 0.25 }),
      day: dayData({ cig: 3 }),
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.configs).toEqual([CIG]);
    expect(result.current.profileSettings.accent).toBe('#abc');
    expect(result.current.profileSettings.unitPrice).toBe(0.25);
    // metrics come from the real SmokingCalculator over the live day doc
    expect(result.current.metrics.count).toBe(3);
    expect(result.current.metrics.limit).toBe(10);
  });

  it('derives the budgetLeft alias', () => {
    const { result } = mountHydrated({ day: dayData({ cig: 2 }) });
    expect(result.current.metrics.budgetLeft).toBe(result.current.metrics.budgetLeftToday);
  });

  it('reconciles stale open days whenever the tracking date is (re)established', () => {
    mountHydrated();
    expect(RegistryService.reconcileStaleDays).toHaveBeenCalledWith('u1', TODAY);
  });
});

describe('useRegistry counter actions', () => {
  it('increments through RegistryService with the tracking date and unit price', async () => {
    const { result } = mountHydrated();
    await act(async () => { await result.current.increment('cig'); });
    expect(RegistryService.adjustCounter).toHaveBeenCalledWith('u1', 'cig', 1, TODAY, 0.5, expect.any(String));
  });

  it('updates the count optimistically before Firestore resolves', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );
    const { result } = mountHydrated({ day: dayData({ cig: 2 }) });

    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(3);

    await act(async () => {
      release();
      await pending;
    });
    expect(RegistryService.adjustCounter).toHaveBeenCalledWith('u1', 'cig', 1, TODAY, 0.5, expect.any(String));
  });

  it('decrements only when the live count is above zero', async () => {
    const { result } = mountHydrated({ day: dayData({ cig: 0 }) });

    await act(async () => { await result.current.decrement('cig'); });
    expect(RegistryService.adjustCounter).not.toHaveBeenCalled();

    act(() => cap.dayCb.current(dayData({ cig: 2 })));
    await act(async () => { await result.current.decrement('cig'); });
    expect(RegistryService.adjustCounter).toHaveBeenCalledWith('u1', 'cig', -1, TODAY, 0.5, expect.any(String));
  });

  it('rolls back an optimistic increment when the write fails', async () => {
    RegistryService.adjustCounter.mockRejectedValueOnce(new Error('denied'));
    const { result } = mountHydrated({ day: dayData({ cig: 2 }) });

    await act(async () => {
      await expect(result.current.increment('cig')).rejects.toThrow('denied');
    });
    expect(result.current.metrics.activeCounts.cig).toBe(2);
  });

  it('is inert with no signed-in user', async () => {
    const { result } = mountHydrated({ user: null });
    await act(async () => { await result.current.increment('cig'); });
    await act(async () => { await result.current.decrement('cig'); });
    expect(RegistryService.adjustCounter).not.toHaveBeenCalled();
  });
});

describe('useRegistry.endDay (closeDay under the hood)', () => {
  it('guards against a concurrent second call while one is in flight', async () => {
    let release;
    RegistryService.closeDay.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated();

    act(() => { result.current.endDay(); });
    expect(result.current.isEndingDay).toBe(true);
    expect(RegistryService.closeDay).toHaveBeenCalledTimes(1);

    // second invocation while still pending must be ignored
    act(() => { result.current.endDay(); });
    expect(RegistryService.closeDay).toHaveBeenCalledTimes(1);

    await act(async () => { release(); });
    expect(result.current.isEndingDay).toBe(false);
  });

  it('never assigns a date — it only closes the current tracking date', async () => {
    const { result } = mountHydrated();
    await act(async () => { await result.current.endDay(); });
    expect(RegistryService.closeDay).toHaveBeenCalledWith('u1', TODAY);
  });
});

describe('useRegistry optimistic overlay', () => {
  it('merges mid-flight server snapshots with pending taps', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { release = resolve; })
    );
    const { result } = mountHydrated({ day: dayData({ cig: 2 }) });

    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(3);

    // Higher mid-flight snapshot merges with the still-pending tap.
    act(() => cap.dayCb.current(dayData({ cig: 9 })));
    expect(result.current.metrics.activeCounts.cig).toBe(10);

    await act(async () => { release(); await pending; });
    expect(result.current.metrics.activeCounts.cig).toBe(10);
  });

  it('does not snap back on a stale server echo during burst taps', async () => {
    const releases = [];
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { releases.push(resolve); })
    );
    const { result } = mountHydrated({ day: dayData({ cig: 2 }) });

    let pending1;
    let pending2;
    act(() => {
      pending1 = result.current.increment('cig');
      pending2 = result.current.increment('cig');
    });
    expect(result.current.metrics.activeCounts.cig).toBe(4);

    act(() => cap.dayCb.current(dayData({ cig: 2 })));
    expect(result.current.metrics.activeCounts.cig).toBe(4);

    await act(async () => {
      releases.forEach((release) => release());
      await pending1;
      await pending2;
    });
    expect(result.current.metrics.activeCounts.cig).toBe(4);
  });
});

describe('useRegistry listener errors', () => {
  it('surfaces registryError and clears loading when a listener fails', () => {
    const { result } = renderHook(() => useRegistry(USER, TODAY, 0.5));
    act(() => {
      cap.profileErr.current?.(new Error('permission-denied'));
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.registryError).toMatch(/Could not sync registry/);
  });

  it('reports profileLoaded so the UI can leave the skeleton and offer a retry', () => {
    // Regression: a failed profile listener used to leave profileSettings null
    // with no terminal flag, so App.jsx's `!isHydrated` gate rendered the
    // dashboard skeleton forever with no way to retry (its only control was a
    // "Dismiss" that hid the error). profileLoaded is what breaks that loop.
    const { result, rerender } = renderHook(
      ({ epoch }) => useRegistry(USER, TODAY, 0.5, null, () => new Date(), epoch),
      { initialProps: { epoch: 0 } },
    );

    expect(result.current.profileLoaded).toBe(false);
    expect(result.current.profileSettings).toBeNull();

    act(() => {
      cap.profileErr.current?.(new Error('permission-denied'));
    });

    expect(result.current.profileLoaded).toBe(true);
    expect(result.current.profileSettings).toBeNull();

    // Bumping listenerEpoch (App's "Retry sync") re-attaches the listeners and
    // resets the flag, so the retry gets a real outcome rather than a stale one.
    rerender({ epoch: 1 });
    expect(result.current.profileLoaded).toBe(false);
    expect(result.current.registryError).toBeNull();

    act(() => {
      cap.profileCb.current?.(profileSnap({ accent: '#abc' }));
    });
    expect(result.current.profileLoaded).toBe(true);
    expect(result.current.profileSettings.accent).toBe('#abc');
  });
});

describe('useRegistry.reorder', () => {
  const configs = [
    { ...CIG, id: 'a', order: 0 },
    { ...CIG, id: 'b', order: 1 },
    { ...CIG, id: 'c', order: 2 },
  ];

  it('swaps a config with its neighbour', () => {
    const { result } = mountHydrated({ configs });
    act(() => { result.current.reorder('b', 'up'); });
    expect(RegistryService.reorderConfigs).toHaveBeenCalledWith('u1', configs[1], configs[0]);
  });

  it('is a no-op at the list boundaries', () => {
    const { result } = mountHydrated({ configs });
    act(() => { result.current.reorder('a', 'up'); });
    act(() => { result.current.reorder('c', 'down'); });
    expect(RegistryService.reorderConfigs).not.toHaveBeenCalled();
  });
});

describe('useRegistry protocol helpers', () => {
  it('assigns the next order index when adding a protocol', () => {
    const { result } = mountHydrated({ configs: [CIG, { ...CIG, id: 'c2' }] });
    act(() => { result.current.addProtocol({ name: 'New' }); });
    expect(RegistryService.addProtocol).toHaveBeenCalledWith('u1', { name: 'New', order: 2 });
  });

  // AUDIT-2026-10 (tracker-limit TOCTOU): addProtocol is read-then-create, so
  // two in-flight calls both pass the cap check and each creates a NEW auto-id
  // doc — a 9th tracker that no tracking day can use. The hook is now
  // single-flight, so a double-tap cannot create two trackers.
  it('is single-flight — a second add while one is pending shares its outcome', async () => {
    let release;
    // Only the FIRST call stays pending; later calls resolve normally.
    RegistryService.addProtocol.mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve; })
    );
    const { result } = mountHydrated({ configs: [CIG] });

    let pending;
    let second;
    let secondSettled = false;
    act(() => { pending = result.current.addProtocol({ name: 'First' }); });
    act(() => { second = result.current.addProtocol({ name: 'Second' }); second.then(() => { secondSettled = true; }); });
    await act(async () => { await Promise.resolve(); });

    expect(RegistryService.addProtocol).toHaveBeenCalledTimes(1);
    expect(RegistryService.addProtocol).toHaveBeenCalledWith('u1', { name: 'First', order: 1 });
    // F-09: the duplicate must NOT resolve before the real save — a caller that
    // closes its form on resolve would otherwise close before anything saved.
    expect(secondSettled).toBe(false);

    await act(async () => { release(); await pending; await second; });
    expect(secondSettled).toBe(true);
    // Guard released: a later add is accepted again.
    await act(async () => { await result.current.addProtocol({ name: 'Third' }); });
    expect(RegistryService.addProtocol).toHaveBeenCalledTimes(2);
  });

  it('releases the single-flight guard when the add fails', async () => {
    RegistryService.addProtocol.mockRejectedValueOnce(new Error('offline'));
    const { result } = mountHydrated({ configs: [CIG] });

    await act(async () => {
      await expect(result.current.addProtocol({ name: 'Boom' })).rejects.toThrow('offline');
    });

    await act(async () => { await result.current.addProtocol({ name: 'Retry' }); });
    expect(RegistryService.addProtocol).toHaveBeenCalledTimes(2);
  });

  it('deleteProtocol passes the current tracking date for live cleanup', () => {
    const { result } = mountHydrated();
    act(() => { result.current.deleteProtocol('cig'); });
    expect(RegistryService.deleteProtocol).toHaveBeenCalledWith('u1', 'cig', TODAY);
  });
});

describe('useRegistry lifecycle', () => {
  it('clears prior account state when user becomes null', () => {
    const { result, rerender } = mountHydrated({
      configs: [CIG],
      day: dayData({ cig: 3 }),
    });
    expect(result.current.configs).toHaveLength(1);
    act(() => rerender({ user: null }));
    expect(result.current.configs).toEqual([]);
    expect(result.current.metrics.activeCounts).toEqual({});
    expect(result.current.loading).toBe(false);
  });

  it('drops the previous account when switching users', () => {
    const USER_B = { uid: 'u2' };
    const { result, rerender } = mountHydrated({
      configs: [CIG],
      profile: defaultProfile({ accent: '#abc' }),
      day: dayData({ cig: 3 }),
    });
    expect(result.current.profileSettings.accent).toBe('#abc');

    rerender({ user: USER_B });
    expect(result.current.configs).toEqual([]);
    expect(result.current.profileSettings).toBeNull();
    expect(result.current.loading).toBe(true);

    act(() => cap.profileCb.current(profileSnap(defaultProfile({ accent: '#def' }))));
    act(() => cap.configsCb.current([]));
    act(() => cap.logsCb.current([]));
    expect(result.current.loading).toBe(false);
    expect(result.current.profileSettings.accent).toBe('#def');
  });

  it('unsubscribes every listener on unmount', () => {
    const { unmount } = mountHydrated();
    unmount();
    expect(cap.unsub.profile).toHaveBeenCalled();
    expect(cap.unsub.configs).toHaveBeenCalled();
    expect(cap.unsub.logs).toHaveBeenCalled();
    expect(cap.unsub.days).toHaveBeenCalled();
    expect(cap.unsub.day).toHaveBeenCalled();
    expect(cap.unsub.avatar).toHaveBeenCalled();
  });

  // Sign-out/unmount must release the conditional ledger listener too — it is
  // attached by a separate effect, so it needs its own cleanup assertion.
  it('unsubscribes the canonical ledger listener on unmount for an OPTION_B account', () => {
    const { unmount } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B' }),
      ledgers: [LEDGER()],
    });
    expect(cap.ledgerSubs.current).toBe(1);
    unmount();
    expect(cap.unsub.ledgers).toHaveBeenCalled();
  });

  it.each([
    ['addProtocol', (r) => r.addProtocol({ name: 'New' }), 'Connect to the internet to add a tracker.'],
    ['updateProtocol', (r) => r.updateProtocol('cig', { limit: 15 }), 'Connect to the internet to update this tracker.'],
    ['updateAvatar', (r) => r.updateAvatar('data:x'), 'Connect to the internet to change your photo.'],
  ])('R-02: %s is refused offline and works again once online', async (method, call, message) => {
    const { result } = mountHydrated({ configs: [CIG] });
    act(() => window.dispatchEvent(new Event('offline')));
    await act(async () => {
      await expect(call(result.current)).rejects.toMatchObject({ code: 'offline', message });
    });
    expect(RegistryService[method]).not.toHaveBeenCalled();
    expect(result.current.registryError).toBe(message);

    act(() => window.dispatchEvent(new Event('online')));
    await act(async () => { await call(result.current); });
    expect(RegistryService[method]).toHaveBeenCalledTimes(1);
  });

  it('tracks connectivity via window online/offline events', () => {
    const { result } = mountHydrated();
    act(() => window.dispatchEvent(new Event('offline')));
    expect(result.current.isOnline).toBe(false);
    act(() => window.dispatchEvent(new Event('online')));
    expect(result.current.isOnline).toBe(true);
  });
});

describe('H-01 Concurrency & Day Rollover Invariants', () => {
  it('Scenario A: listener snapshot arrives before mutation completes without double-counting', async () => {
    let releaseMutation;
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { releaseMutation = resolve; })
    );
    const { result } = mountHydrated({ day: dayData({ cig: 5 }) });
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    // User taps increment -> optimistic UI shows 6
    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Firestore listener emits server count = 6 BEFORE mutation promise resolves
    act(() => cap.dayCb.current(dayData({ cig: 6 })));
    // Invariant: MUST NOT double-count to 7!
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Mutation promise finally resolves
    await act(async () => {
      releaseMutation();
      await pending;
    });
    // Invariant: MUST remain 6!
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });

  it('Scenario B: mutation promise resolves before snapshot without downward flicker', async () => {
    let releaseMutation;
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { releaseMutation = resolve; })
    );
    const { result } = mountHydrated({ day: dayData({ cig: 5 }) });
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Mutation promise resolves BEFORE snapshot arrives
    await act(async () => {
      releaseMutation();
      await pending;
    });
    // Invariant: MUST NOT flicker down to 5! Stays at 6!
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Snapshot finally arrives
    act(() => cap.dayCb.current(dayData({ cig: 6 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });

  it('Scenario C: two very fast increments before any acknowledgements', async () => {
    const releases = [];
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { releases.push(resolve); })
    );
    const { result } = mountHydrated({ day: dayData({ cig: 5 }) });

    let p1, p2;
    act(() => { p1 = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    act(() => { p2 = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(7);

    // First snapshot arrives
    act(() => cap.dayCb.current(dayData({ cig: 6 })));
    expect(result.current.metrics.activeCounts.cig).toBe(7);

    // Second snapshot arrives
    act(() => cap.dayCb.current(dayData({ cig: 7 })));
    expect(result.current.metrics.activeCounts.cig).toBe(7);

    // Mutations resolve
    await act(async () => {
      releases.forEach((r) => r());
      await Promise.all([p1, p2]);
    });
    expect(result.current.metrics.activeCounts.cig).toBe(7);
  });

  it('Scenario D: increment and decrement overlap cleanly', async () => {
    const releases = [];
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { releases.push(resolve); })
    );
    const { result } = mountHydrated({ day: dayData({ cig: 5 }) });

    let p1, p2;
    act(() => { p1 = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    act(() => { p2 = result.current.decrement('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    await act(async () => {
      releases.forEach((r) => r());
      await Promise.all([p1, p2]);
    });
    expect(result.current.metrics.activeCounts.cig).toBe(5);
  });

  it('Scenario F: midnight day-rollover while mutation for yesterday is in flight does not mutate today', async () => {
    let releaseYesterday;
    RegistryService.adjustCounter.mockImplementation(
      () => new Promise((resolve) => { releaseYesterday = resolve; })
    );
    const TOMORROW = '2026-07-21';
    // Injectable clock: pinned just before midnight, advanced when the test
    // simulates midnight (mutation-time date derivation reads THIS clock).
    let pinned = new Date('2026-07-20T23:59:59');
    const { result, rerender } = renderHook(
      (props) => useRegistry(props.user, props.today, 0.5, null, () => pinned),
      { initialProps: { user: USER, today: TODAY } }
    );
    act(() => cap.profileCb.current(profileSnap(defaultProfile())));
    act(() => cap.configsCb.current([CIG]));
    act(() => cap.logsCb.current([]));
    act(() => cap.daysCb.current([]));
    act(() => cap.dayCb.current(dayData({ cig: 5 })));
    act(() => cap.avatarCb.current({ avatar: null }));

    expect(result.current.metrics.activeCounts.cig).toBe(5);

    // User taps increment at 23:59:59 for yesterday
    let pendingYesterday;
    act(() => { pendingYesterday = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Wall-clock midnight arrives -> today changes to TOMORROW
    act(() => {
      pinned = new Date('2026-07-21T00:00:01');
      rerender({ user: USER, today: TOMORROW });
    });
    // Attach listener for TOMORROW (starts empty / 0)
    act(() => {
      cap.dayCb.current({ date: TOMORROW, counts: {}, trackerSnapshots: {}, status: 'open' });
    });

    // Invariant: Today MUST be 0! Yesterday's pending operation must NOT infect today!
    expect(result.current.metrics.activeCounts.cig || 0).toBe(0);

    // Yesterday's mutation finishes afterward
    await act(async () => {
      releaseYesterday();
      await pendingYesterday;
    });

    // Invariant: Today MUST STILL be 0! Not mutated by yesterday's resolved operation!
    expect(result.current.metrics.activeCounts.cig || 0).toBe(0);
  });

  // A-2: when `today` advances by the 30-second tick (a prop change, not a
  // tap), the previous date's settled-but-unconfirmed ops must be dropped.
  // Left behind, the date-blind purge paired them with today's ops, so a
  // stale yesterday increment "cancelled" a fresh today decrement and the
  // count jumped back up until the next snapshot.
  it('Scenario I: a tick-driven rollover drops the previous date\'s ops', async () => {
    const TOMORROW = '2026-07-21';
    let pinned = new Date('2026-07-20T23:59:00');
    const { result, rerender } = renderHook(
      (props) => useRegistry(props.user, props.today, 0.5, null, () => pinned),
      { initialProps: { user: USER, today: TODAY } }
    );
    act(() => cap.profileCb.current(profileSnap(defaultProfile({ dayStartHour: 0 }))));
    act(() => cap.configsCb.current([CIG]));
    act(() => cap.logsCb.current([]));
    act(() => cap.daysCb.current([]));
    act(() => cap.dayCb.current(dayData({ cig: 5 })));
    act(() => cap.avatarCb.current({ avatar: null }));

    // Yesterday's tap settles, but its snapshot never confirms it.
    await act(async () => { await result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // The 30-second tick moves `today` on — no tap involved.
    act(() => {
      pinned = new Date('2026-07-21T00:00:30');
      rerender({ user: USER, today: TOMORROW });
    });
    act(() => cap.dayCb.current({ date: TOMORROW, counts: { cig: 2 }, trackerSnapshots: {}, status: 'open' }));
    expect(result.current.metrics.activeCounts.cig).toBe(2);

    // Today's decrement settles before its snapshot arrives: the overlay
    // must keep showing it, not cancel it against yesterday's increment.
    await act(async () => { await result.current.decrement('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(1);
  });

  it('Scenario H: mutation failure cleanly rolls back display', async () => {
    RegistryService.adjustCounter.mockRejectedValueOnce(new Error('Network error'));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }) });
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    let failed = false;
    await act(async () => {
      try {
        await result.current.increment('cig');
      } catch {
        failed = true;
      }
    });
    expect(failed).toBe(true);
    expect(result.current.metrics.activeCounts.cig).toBe(5);
  });
});

describe('useRegistry tracking-date boundary (AUD-011)', () => {
  it('resolves the write date at mutation time and notifies on a rollover', async () => {
    const onRollover = vi.fn();
    const spy = vi.spyOn(SmokingCalculator, 'getTrackingDate').mockReturnValue('2026-07-21');
    try {
      // Reconciled signature: useRegistry(user, today, unitPrice,
      // onTrackingDayChange, nowFn). The pinned clock reads AFTER the day
      // boundary, so the cached `today` (2026-07-20) is stale by one tick.
      const { result } = renderHook(() => useRegistry(USER, '2026-07-20', 0.5, onRollover, () => new Date('2026-07-21T10:00:00')));
      act(() => cap.profileCb.current(profileSnap(defaultProfile())));
      act(() => cap.configsCb.current([CIG]));
      act(() => cap.logsCb.current([]));
      act(() => cap.daysCb.current([]));
      act(() => cap.dayCb.current(dayData({ cig: 2 })));
      act(() => cap.avatarCb.current({ avatar: null }));

      await act(async () => { await result.current.increment('cig'); });

      // The write must land on the freshly resolved tracking date.
      expect(RegistryService.adjustCounter).toHaveBeenLastCalledWith('u1', 'cig', 1, '2026-07-21', 0.5, expect.any(String));
      expect(onRollover).toHaveBeenCalledWith('2026-07-21');
    } finally {
      spy.mockRestore();
    }
  });

  it('still derives the date at mutation time when no rollover handler is supplied', async () => {
    const spy = vi.spyOn(SmokingCalculator, 'getTrackingDate').mockReturnValue('2099-01-01');
    try {
      // No onTrackingDayChange handler: the write STILL uses the freshly
      // derived date (mutation-time derivation is unconditional; the handler
      // only drives the App-level `today` state).
      const { result } = mountHydrated();
      await act(async () => { await result.current.increment('cig'); });
      expect(RegistryService.adjustCounter).toHaveBeenLastCalledWith('u1', 'cig', 1, '2099-01-01', 0.5, expect.any(String));
    } finally {
      spy.mockRestore();
    }
  });
});

describe('useRegistry effective-today state model (AUD-001)', () => {
  it('keeps a delivered zero authoritative over a stale days-window copy', () => {
    // The live overlay delivered {cig: 0} (a real, loaded zero). A momentarily
    // stale `days` window showing {cig: 5} for the same date must NOT resurrect
    // the old value.
    const { result } = mountHydrated({ day: dayData({ cig: 0 }) });
    expect(result.current.metrics.activeCounts).toEqual({ cig: 0 });

    act(() => cap.daysCb.current([{ date: TODAY, counts: { cig: 5 }, status: 'open' }]));

    expect(result.current.metrics.activeCounts).toEqual({ cig: 0 });
    expect(result.current.metrics.count).toBe(0);
  });
});

describe('useRegistry tracker limit (AUD-005)', () => {
  const eight = Array.from({ length: 8 }, (_, i) => ({ ...CIG, id: `c${i}`, order: i }));

  it('refuses to add a 9th tracker: rejects (so the form stays open) and surfaces a message', async () => {
    const { result } = mountHydrated({ configs: eight });
    await act(async () => {
      // F-09: resolving here let the add form close although nothing was saved.
      await expect(result.current.addProtocol({ name: 'Ninth', limit: 5, type: 'SIMPLE' }))
        .rejects.toThrow('TRACKER_LIMIT');
    });
    expect(RegistryService.addProtocol).not.toHaveBeenCalled();
    expect(result.current.registryError).toMatch(/up to 8 counters/);
  });

  it('allows adding a tracker while below the cap', async () => {
    const { result } = mountHydrated({ configs: [CIG] });
    await act(async () => {
      await result.current.addProtocol({ name: 'Second', limit: 5, type: 'SIMPLE' });
    });
    expect(RegistryService.addProtocol).toHaveBeenCalledTimes(1);
  });
});

const LEDGER = (over = {}) => ({
  date: TODAY,
  canonicalCredit: { wasted: 6, saved: 4, smokingUnits: 6, baselineSaved: 9 },
  unresolvedComponents: { spent: false, saved: false, baselineSaved: false, smokingUnits: false },
  eligible: true, ambiguous: false, foldedIntoLifetime: false,
  ...over,
});

describe('useRegistry — OPTION_B canonical financial integration', () => {
  it('canonical 3+2+1: metrics come from the ledger (spent €6, saved €4, baseline €9, units 6)', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B' }),
      day: dayData({ cig: 3 }),
      logs: [
        { id: 'A', logDate: TODAY, counts: { cig: 2 }, origin: 'MANUAL_ENTRY' },
        { id: 'B', logDate: TODAY, counts: { cig: 1 }, origin: 'MANUAL_ENTRY' },
      ],
      ledgers: [LEDGER()],
    });
    expect(result.current.financialMode).toBe('OPTION_B');
    expect(result.current.metrics.financialSource).toBe('OPTION_B_CANONICAL_SOURCE');
    expect(result.current.metrics.spentToday).toBe(6);
    expect(result.current.metrics.saved).toBe(4);
    expect(result.current.metrics.baselineSavedToday).toBe(9);
    expect(result.current.metrics.smokingUnitsToday).toBe(6);
    expect(result.current.canonical.totals.saved).toBe(4);
    expect(result.current.canonical.totals.complete).toBe(true);
  });

  it('LEGACY account: no canonical override (established behaviour preserved)', () => {
    const { result } = mountHydrated({ day: dayData({ cig: 3 }), ledgers: [LEDGER()] });
    expect(result.current.financialMode).toBe('LEGACY');
    expect(result.current.canonical).toBeNull();
    expect(result.current.metrics.financialSource).toBeUndefined();
  });

  // AUDIT-2026-10 (Spark read budget): a LEGACY account has no canonical ledger
  // by definition — the ledger is an OPTION_B-only projection and `canonical`
  // returns null for LEGACY regardless. Subscribing anyway paid for a query
  // (Firestore bills the minimum 1 read even for an empty result) plus a live
  // listener for every LEGACY account on every app start, and `ledgersLoaded`
  // could never become meaningful.
  it('LEGACY account never subscribes to the canonical ledger collection (Spark reads)', () => {
    const { result } = mountHydrated({ day: dayData({ cig: 3 }), ledgers: [LEDGER()] });
    expect(cap.ledgerSubs.current).toBe(0);
    // "no ledger expected" — not "ledger still loading".
    expect(result.current.ledgersLoaded).toBe(true);
    expect(result.current.ledgers).toEqual([]);
    expect(result.current.canonical).toBeNull();
  });

  it('OPTION_B account subscribes to the canonical ledger exactly once', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B' }),
      ledgers: [LEDGER()],
    });
    expect(cap.ledgerSubs.current).toBe(1);
    expect(result.current.ledgersLoaded).toBe(true);
    expect(result.current.canonical.byDate[TODAY]).toBeTruthy();
  });

  it('MIGRATING account still reads the ledger per date (partial migration)', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'MIGRATING' }),
      ledgers: [LEDGER()],
    });
    expect(cap.ledgerSubs.current).toBe(1);
    expect(result.current.metrics.financialSource).toBe('OPTION_B_CANONICAL_SOURCE');
  });

  // Lifecycle of the conditional listener. The mode arrives asynchronously with
  // the profile and can change while the app is open (a migration completing, or
  // an operator resetting the account), so the effect must attach/detach exactly
  // once per transition and never guess a mode.
  it('never subscribes to the ledger before the financial mode is resolved', () => {
    const view = renderHook((props) => useRegistry(props.user, TODAY, 0.5), { initialProps: { user: USER } });
    expect(cap.ledgerSubs.current).toBe(0);
    expect(view.result.current.financialMode).toBeNull();
    expect(view.result.current.canonical).toBeNull();
    act(() => cap.profileCb.current(profileSnap(defaultProfile({ financialMode: 'MIGRATING' }))));
    expect(cap.ledgerSubs.current).toBe(1);
  });

  it('attaches the ledger listener when the account transitions LEGACY → OPTION_B', () => {
    const { result } = mountHydrated({ day: dayData({ cig: 3 }) });
    expect(cap.ledgerSubs.current).toBe(0);

    act(() => cap.profileCb.current(profileSnap(defaultProfile({ financialMode: 'OPTION_B' }))));
    expect(cap.ledgerSubs.current).toBe(1);
    expect(result.current.financialMode).toBe('OPTION_B');
    // Not yet delivered ⇒ gated (null), not an empty projection.
    expect(result.current.canonical).toBeNull();

    act(() => cap.ledgersCb.current([LEDGER()]));
    expect(result.current.canonical.byDate[TODAY]).toBeTruthy();
  });

  it('detaches and clears the projection if the mode reverts to LEGACY', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B' }),
      ledgers: [LEDGER()],
    });
    expect(cap.ledgerSubs.current).toBe(1);

    act(() => cap.profileCb.current(profileSnap(defaultProfile())));
    expect(cap.unsub.ledgers).toHaveBeenCalled();
    expect(result.current.financialMode).toBe('LEGACY');
    expect(result.current.canonical).toBeNull();
    expect(result.current.ledgersLoaded).toBe(true);
    expect(result.current.ledgers).toEqual([]);
  });

  it('OPTION_B + source activity but NO ledger ⇒ unavailable (never legacy fallback, never zero)', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B' }),
      logs: [{ id: 'A', logDate: TODAY, counts: { cig: 1 }, origin: 'MANUAL_ENTRY' }],
      ledgers: [],
    });
    expect(result.current.metrics.financialSource).toBe('MISSING_CANONICAL_LEDGER');
    expect(result.current.metrics.todayAvailable).toBe(false);
    expect(result.current.metrics.saved).toBeNull();
    expect(result.current.metrics.spentToday).toBeNull();
  });

  it('OPTION_B, ledger still LOADING ⇒ no canonical/legacy financial publish', () => {
    const view = renderHook((props) => useRegistry(props.user, TODAY, 0.5), { initialProps: { user: USER } });
    act(() => cap.profileCb.current(profileSnap(defaultProfile({ financialMode: 'OPTION_B' }))));
    act(() => cap.configsCb.current([CIG]));
    act(() => cap.logsCb.current([]));
    act(() => cap.daysCb.current([]));
    act(() => cap.dayCb.current(dayData({ cig: 3 })));
    // cap.ledgersCb is NOT invoked → ledgersLoaded stays false
    expect(view.result.current.canonical).toBeNull();
    // No legacy estimate stands in for the not-yet-loaded authoritative ledger.
    expect(view.result.current.metrics.todayAvailable).toBe(false);
    expect(view.result.current.metrics.spentToday).toBeNull();
    expect(view.result.current.metrics.saved).toBeNull();
    expect(view.result.current.metrics.financialComplete).toBe(false);
  });

  // F-03 regression: a FAILED ledger subscription used to leave canonical null,
  // so metrics silently fell back to the legacy derivation (valid-looking money
  // for an account whose authoritative source could not be read).
  it('OPTION_B, ledger listener FAILS ⇒ money unavailable, error surfaced, retry re-subscribes', () => {
    const view = renderHook((props) => useRegistry(props.user, TODAY, 0.5, null, undefined, props.epoch), { initialProps: { user: USER, epoch: 0 } });
    act(() => cap.profileCb.current(profileSnap(defaultProfile({ financialMode: 'OPTION_B' }))));
    act(() => cap.configsCb.current([CIG]));
    act(() => cap.logsCb.current([]));
    act(() => cap.daysCb.current([dayData({ cig: 3 })]));
    act(() => cap.dayCb.current(dayData({ cig: 3 })));
    act(() => cap.ledgersErr(new Error('permission-denied')));

    const m = view.result.current.metrics;
    expect(view.result.current.canonical).toBeNull();
    expect(m.todayAvailable).toBe(false);
    expect(m.spentToday).toBeNull();
    expect(m.budgetLeft).toBeNull();
    expect(view.result.current.syncError).toMatch(/financial ledger/);
    expect(view.result.current.registryError).toMatch(/financial ledger/);

    // Retry bumps listenerEpoch: every listener re-attaches and re-delivers.
    const subsBefore = cap.ledgerSubs.current;
    act(() => view.rerender({ user: USER, epoch: 1 }));
    act(() => cap.profileCb.current(profileSnap(defaultProfile({ financialMode: 'OPTION_B' }))));
    act(() => cap.configsCb.current([CIG]));
    act(() => cap.logsCb.current([]));
    act(() => cap.daysCb.current([dayData({ cig: 3 })]));
    act(() => cap.dayCb.current(dayData({ cig: 3 })));
    expect(cap.ledgerSubs.current).toBeGreaterThan(subsBefore);
    act(() => cap.ledgersCb.current([LEDGER()]));
    expect(view.result.current.syncError).toBeNull();
    expect(view.result.current.metrics.spentToday).toBe(6);
  });

  it('LEGACY account: an unloaded ledger never blanks legacy money', () => {
    const { result } = mountHydrated({ day: dayData({ cig: 3 }) });
    expect(result.current.metrics.todayAvailable).not.toBe(false);
    expect(result.current.metrics.spentToday).toBeGreaterThan(0);
  });

  it('unresolved savings: spending stays known, savings are flagged (not a confident zero)', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B' }),
      logs: [{ id: 'A', logDate: TODAY, counts: { cig: 6 }, origin: 'MANUAL_ENTRY' }],
      ledgers: [LEDGER({
        canonicalCredit: { wasted: 6, saved: 0, smokingUnits: 6, baselineSaved: 0 },
        unresolvedComponents: { spent: false, saved: true, baselineSaved: true, smokingUnits: false },
        ambiguous: true,
      })],
    });
    expect(result.current.metrics.spentToday).toBe(6);
    expect(result.current.metrics.saved).toBe(0);
    expect(result.current.metrics.todayUnresolved.saved).toBe(true);
    expect(result.current.canonical.totals.complete).toBe(false);
  });

  it('empty OPTION_B date (no activity, no ledger) ⇒ genuine zero, not unavailable', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B' }),
      logs: [],
      ledgers: [],
    });
    expect(result.current.metrics.financialSource).toBe('NO_FINANCIAL_ACTIVITY');
    expect(result.current.metrics.saved).toBe(0);
  });
});

describe('useRegistry — lifetime accounting + MIGRATING ownership (Task C/E)', () => {
  const todayLog = [{ id: 'A', logDate: TODAY, counts: { cig: 6 }, origin: 'MANUAL_ENTRY' }];

  it('Case 1 (unfolded): the current canonical credit is added to lifetime exactly once', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B', lifetimeAggregates: { saved: 0, wasted: 0, smokingUnits: 0, baselineSaved: 0 } }),
      logs: todayLog,
      ledgers: [LEDGER({ foldedIntoLifetime: false })],
    });
    expect(result.current.metrics.savedLifetime).toBe(4);
  });

  it('Case 2 (already folded): the same credit must NOT be added a second time', () => {
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'OPTION_B', lifetimeAggregates: { saved: 4, wasted: 6, smokingUnits: 6, baselineSaved: 9 } }),
      logs: todayLog,
      ledgers: [LEDGER({ foldedIntoLifetime: true })],
    });
    expect(result.current.metrics.savedLifetime).toBe(4); // not 8
  });

  it('MIGRATING: a date WITH a ledger is canonical (today); a date WITHOUT is still legacy', () => {
    const other = '2026-07-19';
    const { result } = mountHydrated({
      profile: defaultProfile({ financialMode: 'MIGRATING' }),
      logs: todayLog,
      ledgers: [LEDGER()],
    });
    expect(result.current.financialMode).toBe('MIGRATING');
    expect(result.current.metrics.financialSource).toBe('OPTION_B_CANONICAL_SOURCE');
    expect(result.current.canonical.resolve(other).source).toBe('LEGACY_FINANCIAL_SOURCE');
  });
});

// --- 2026-11-04 audit regressions -------------------------------------------

const mountWithClock = (nowRef, epoch = 0) => {
  const view = renderHook(
    (props) => useRegistry(props.user, props.today, 0.5, null, () => nowRef.current, props.epoch),
    { initialProps: { user: USER, today: TODAY, epoch } },
  );
  act(() => cap.profileCb.current(profileSnap(defaultProfile())));
  act(() => cap.configsCb.current([CIG]));
  act(() => cap.logsCb.current([]));
  act(() => cap.daysCb.current([]));
  act(() => cap.dayCb.current(dayData()));
  return view;
};

describe('F-01 — Undo reverses the original dated increment', () => {
  it('increment just before the 06:00 day start, Undo just after ⇒ decrements the ORIGINAL date', async () => {
    const now = { current: new Date('2026-07-21T05:59:58') }; // tracking date 2026-07-20
    const { result } = mountWithClock(now);

    let inc;
    await act(async () => { inc = await result.current.increment('cig'); });
    expect(inc.trackingDate).toBe(TODAY);
    expect(RegistryService.adjustCounter).toHaveBeenLastCalledWith('u1', 'cig', 1, TODAY, 0.5, expect.any(String));

    now.current = new Date('2026-07-21T06:00:02'); // tracking date is now 2026-07-21
    await act(async () => { await result.current.undoIncrement('cig', inc.trackingDate); });

    expect(RegistryService.adjustCounter).toHaveBeenLastCalledWith('u1', 'cig', -1, TODAY, 0.5, expect.any(String));
    // Never the new day — that was the bug (wrong-day decrement or silent no-op).
    expect(RegistryService.adjustCounter).not.toHaveBeenCalledWith('u1', 'cig', -1, '2026-07-21', expect.anything(), expect.anything());
  });

  it('same-day Undo uses the ordinary optimistic decrement', async () => {
    const now = { current: new Date('2026-07-20T12:00:00') };
    const { result } = mountWithClock(now);
    let inc;
    await act(async () => { inc = await result.current.increment('cig'); });
    await act(async () => { await result.current.undoIncrement('cig', inc.trackingDate); });
    expect(RegistryService.adjustCounter).toHaveBeenCalledTimes(2);
    expect(RegistryService.adjustCounter).toHaveBeenLastCalledWith('u1', 'cig', -1, TODAY, 0.5, expect.any(String));
  });

  it('a cross-boundary Undo that the server rejects surfaces an error and rejects', async () => {
    const now = { current: new Date('2026-07-21T05:59:58') };
    const { result } = mountWithClock(now);
    let inc;
    await act(async () => { inc = await result.current.increment('cig'); });
    now.current = new Date('2026-07-21T06:00:02');
    RegistryService.adjustCounter.mockRejectedValueOnce(new Error('DAY_CLOSED'));
    await act(async () => {
      await expect(result.current.undoIncrement('cig', inc.trackingDate)).rejects.toThrow('DAY_CLOSED');
    });
    expect(result.current.registryError).toMatch(/already closed/);
  });
});

describe('L-01 — pending counter ops acknowledge by the day document rev', () => {
  // Regression scenarios for the target-count heuristic: a committed op is
  // acknowledged only when a listener snapshot at or after its committed rev
  // arrives. Before the rev contract each of these left a dead op in the
  // overlay, so the displayed count stayed wrong until a reload.

  it('a decrement with a concurrent external increment settles on the server value', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 3 }) });

    let pending;
    act(() => { pending = result.current.decrement('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(4);

    // Another device increments 5 -> 6 (rev 4) while our write is in flight.
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 4 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    // Our transaction read 6 and wrote 5 at rev 5.
    await act(async () => {
      release({ rev: 5, counts: { cig: 5 } });
      await pending;
    });
    act(() => cap.dayCb.current(dayData({ cig: 5 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);
  });

  it('an increment with a concurrent external decrement settles on the server value', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 3 }) });

    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Another device decrements 5 -> 4 (rev 4) while our write is in flight.
    act(() => cap.dayCb.current(dayData({ cig: 4 }, { rev: 4 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    // Our transaction read 4 and wrote 5 at rev 5.
    await act(async () => {
      release({ rev: 5, counts: { cig: 5 } });
      await pending;
    });
    act(() => cap.dayCb.current(dayData({ cig: 5 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);
  });

  it('two rapid increments delivered as one coalesced snapshot show the server value', async () => {
    const releases = [];
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { releases.push(r); }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 3 }) });

    let p1;
    let p2;
    act(() => { p1 = result.current.increment('cig'); });
    act(() => { p2 = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(7);

    await act(async () => {
      releases[0]({ rev: 4, counts: { cig: 6 } });
      releases[1]({ rev: 5, counts: { cig: 7 } });
      await Promise.all([p1, p2]);
    });
    // The listener coalesces both commits into the final rev-5 snapshot.
    act(() => cap.dayCb.current(dayData({ cig: 7 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(7);
  });

  it('two rapid decrements delivered as one coalesced snapshot show the server value', async () => {
    const releases = [];
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { releases.push(r); }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 3 }) });

    let p1;
    let p2;
    act(() => { p1 = result.current.decrement('cig'); });
    act(() => { p2 = result.current.decrement('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(3);

    await act(async () => {
      releases[0]({ rev: 4, counts: { cig: 4 } });
      releases[1]({ rev: 5, counts: { cig: 3 } });
      await Promise.all([p1, p2]);
    });
    act(() => cap.dayCb.current(dayData({ cig: 3 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(3);
  });

  it('a refused decrement at zero settles without double-counting a later snapshot', async () => {
    // Server has 1, external device adds 1 (rev 4 -> 2); our decrement lands at
    // rev 5 -> 1. The overlay must return to 1 and stop subtracting, so the
    // user can still decrement the remaining count.
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 1 }, { rev: 3 }) });

    let pending;
    act(() => { pending = result.current.decrement('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(0);
    act(() => cap.dayCb.current(dayData({ cig: 2 }, { rev: 4 })));
    await act(async () => {
      release({ rev: 5, counts: { cig: 1 } });
      await pending;
    });
    act(() => cap.dayCb.current(dayData({ cig: 1 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(1);

    RegistryService.adjustCounter.mockResolvedValueOnce({ rev: 6, counts: { cig: 0 } });
    await act(async () => { await result.current.decrement('cig'); });
    expect(RegistryService.adjustCounter).toHaveBeenCalledTimes(2);
  });
});

describe('Phase 2 — revision resets from legacy full-replace clients (v1.0.6/v1.0.7 Android)', () => {
  // Released Android v1.0.6/v1.0.7 use unconditional `set(dayRef, day.copy(...))`
  // for counters/close/history edits. Their DayDocument has no `rev`, so a write
  // from such a client removes `rev` from a document a current client wrote.
  // The old `rev >= committedRev` rule then never acknowledges the pending op
  // and its delta stays in the overlay forever. These tests pin the bounded,
  // reset-tolerant behaviour.

  it('a settled op is dropped when a legacy snapshot resets rev (no stuck overlay)', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });

    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Our transaction commits rev=11; the listener has not delivered it yet.
    await act(async () => {
      release({ rev: 11, counts: { cig: 6 } });
      await pending;
    });
    // Still optimistic until the listener confirms (or reset is observed).
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // v1.0.6/7 full replace: count 5, no rev (the documented legacy write shape).
    act(() => cap.dayCb.current(dayData({ cig: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    // A subsequent current-client write initializes rev=1 and is acked normally.
    RegistryService.adjustCounter.mockResolvedValueOnce({ rev: 1, counts: { cig: 6 } });
    await act(async () => { await result.current.increment('cig'); });
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 1 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });

  it('a reset while the op is in flight acks on settlement (reset observed)', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });

    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Legacy full replace lands while our write is still in flight.
    act(() => cap.dayCb.current(dayData({ cig: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Our old-epoch commit resolves; it must not stay as a pending delta.
    await act(async () => {
      release({ rev: 11, counts: { cig: 6 } });
      await pending;
    });
    expect(result.current.metrics.activeCounts.cig).toBe(5);
  });

  it('an unseen rev snapshot followed by a reset is released by the bounded grace timer', async () => {
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });
    vi.useFakeTimers();
    try {
      let release;
      RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
      let pending;
      act(() => { pending = result.current.increment('cig'); });

      // Commit rev=11; no snapshot ever delivers rev 11 on this tab (the legacy
      // client overwrote the day before the listener caught up).
      await act(async () => {
        release({ rev: 11, counts: { cig: 6 } });
        await pending;
      });
      expect(result.current.metrics.activeCounts.cig).toBe(6);

      await act(async () => { vi.advanceTimersByTime(1600); });
      // Grace expired: the overlay falls back to the authoritative snapshot.
      expect(result.current.metrics.activeCounts.cig).toBe(5);

      // A legacy snapshot (no rev) arriving afterwards must not resurrect it.
      act(() => cap.dayCb.current(dayData({ cig: 5 })));
      expect(result.current.metrics.activeCounts.cig).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('revision reuse after reset (ABA) does not double-count or deadlock', async () => {
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });

    let release1;
    RegistryService.adjustCounter.mockImplementationOnce(() => new Promise((r) => { release1 = r; }));
    let p1;
    act(() => { p1 = result.current.increment('cig'); });
    await act(async () => {
      release1({ rev: 11, counts: { cig: 6 } });
      await p1;
    });
    // Legacy reset clears rev (op 1 acknowledged/superseded).
    act(() => cap.dayCb.current(dayData({ cig: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    // New client initializes rev=1; the old op must not be resurrected.
    RegistryService.adjustCounter.mockResolvedValueOnce({ rev: 1, counts: { cig: 6 } });
    await act(async () => { await result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 1 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });

  it('coalesced legacy reset + new-epoch snapshot drops the old op', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });
    let pending;
    act(() => { pending = result.current.increment('cig'); });
    await act(async () => {
      release({ rev: 11, counts: { cig: 6 } });
      await pending;
    });
    // Listener skips rev 0 entirely and delivers only the next epoch's rev=1.
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 1 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });

  it('reverse-order promise completion after a coalesced snapshot: intermediate counts, convergence and ledger cleanup', async () => {
    // IR-04: genuinely release releases[1] (rev 5) BEFORE releases[0] (rev 4)
    // after a coalesced snapshot; assert intermediate UI counts, final
    // convergence and that the pending-op ledger is actually empty.
    const releases = [];
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { releases.push(r); }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 3 }) });
    let p1;
    let p2;
    act(() => {
      p1 = result.current.increment('cig');
      p2 = result.current.increment('cig');
    });
    expect(result.current.metrics.activeCounts.cig).toBe(7);
    // Coalesced server snapshot arrives before either promise resolves.
    // rev5 already contains both writes: op2 (target 7) is acknowledged; op1
    // is retargeted to 8 and remains pending -> overcount transient 8.
    act(() => cap.dayCb.current(dayData({ cig: 7 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(8);

    // Reverse completion: the LATER op's promise resolves first.
    await act(async () => {
      releases[1]({ rev: 5, counts: { cig: 7 } });
      await p2;
    });
    // op2 was already acknowledged; op1 is still unresolved -> overlay 8.
    expect(result.current.metrics.activeCounts.cig).toBe(8);

    await act(async () => {
      releases[0]({ rev: 4, counts: { cig: 6 } });
      await p1;
    });
    // Both resolved: rev5 >= both committed revs (5 and 4) -> op1 drops.
    expect(result.current.metrics.activeCounts.cig).toBe(7);

    // Pending ledger cleanup: a further server snapshot at the same rev/count
    // must not add any residual op delta (would be 8 or 9 if a leak remained).
    act(() => cap.dayCb.current(dayData({ cig: 7 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(7);

    // A follow-up decrement starts from the converged count and stays correct.
    RegistryService.adjustCounter.mockResolvedValueOnce({ rev: 6, counts: { cig: 6 } });
    await act(async () => { await result.current.decrement('cig'); });
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 6 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });

  it('follow-up decrement during an overcount transient converges without corruption', async () => {
    // Overcount transient: coalesced snapshot rev5/count7 acked op2 and
    // retargeted op1 to 8, so UI shows 8 while the server is at 7 and op1 is
    // still unresolved. A decrement pressed now must not corrupt final state.
    const releases = [];
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { releases.push(r); }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 3 }) });
    let p1;
    let p2;
    act(() => {
      p1 = result.current.increment('cig');
      p2 = result.current.increment('cig');
    });
    act(() => cap.dayCb.current(dayData({ cig: 7 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(8); // overcount transient

    let p3;
    act(() => { p3 = result.current.decrement('cig'); });
    // Server baseline 7 + pending op1 (+1) + op3 (-1) = 7.
    expect(result.current.metrics.activeCounts.cig).toBe(7);
    expect(RegistryService.adjustCounter).toHaveBeenLastCalledWith(
      'u1', 'cig', -1, TODAY, 0.5, expect.any(String),
    );

    // Resolve later op first, then earlier op; then the decrement.
    await act(async () => {
      releases[1]({ rev: 5, counts: { cig: 7 } });
      await p2;
    });
    await act(async () => {
      releases[0]({ rev: 4, counts: { cig: 6 } });
      await p1;
    });
    // op1 acknowledged (rev5 >= 4); server baseline 7 + pending op3 (-1) = 6.
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    await act(async () => {
      releases[2]({ rev: 6, counts: { cig: 6 } });
      await p3;
    });
    // op3's rev6 is not yet observed: still overlay 6 (7 - 1).
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    // Authoritative snapshot rev6/count6 acknowledges op3.
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 6 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    // No residual pending delta on a later remote change.
    act(() => cap.dayCb.current(dayData({ cig: 7 }, { rev: 7 })));
    expect(result.current.metrics.activeCounts.cig).toBe(7);
  });

  it('follow-up decrement during an undercount transient converges to the true server count', async () => {
    // Undercount transient: op1 commits rev4/count6, then a stale server
    // snapshot rev3/count5 arrives after settlement -> the settled op is
    // dropped and the UI shows 5 while the server is actually at 6. A
    // decrement pressed now must converge, not corrupt.
    let release;
    RegistryService.adjustCounter.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 3 }) });
    let p1;
    act(() => { p1 = result.current.increment('cig'); });
    await act(async () => {
      release({ rev: 4, counts: { cig: 6 } });
      await p1;
    });
    // Stale snapshot with lower rev after settlement -> op1 dropped, undercount 5.
    act(() => cap.dayCb.current(dayData({ cig: 5 }, { rev: 3 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);

    // Attempted decrement while undercounting: baseline 5 -> optimistic 4;
    // the real transaction reads server 6 and commits rev5/count5.
    RegistryService.adjustCounter.mockResolvedValueOnce({ rev: 5, counts: { cig: 5 } });
    await act(async () => { await result.current.decrement('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(4); // optimistic decrement
    // Server confirmation rev5/count5 acknowledges op2 and converges.
    act(() => cap.dayCb.current(dayData({ cig: 5 }, { rev: 5 })));
    expect(result.current.metrics.activeCounts.cig).toBe(5);
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 6 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });

  it('a cache-only stale snapshot does not acknowledge/drop a settled versioned op', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });
    let pending;
    act(() => { pending = result.current.increment('cig'); });
    await act(async () => {
      release({ rev: 11, counts: { cig: 6 } });
      await pending;
    });
    // Cached old snapshot: not server truth, must not ack the pending op.
    act(() => cap.dayCb.current(dayData({ cig: 5 }), { fromCache: true }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    // Server confirmation now acks it.
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 11 })));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
  });
});

describe('IR-01 — server-confirmed snapshot metadata contract', () => {
  it('ignores a local pending snapshot and acks only on the metadata-only server confirmation', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });

    let pending;
    act(() => { pending = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    await act(async () => {
      release({ rev: 11, counts: { cig: 6 } });
      await pending;
    });
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Real SDK emits this local pending snapshot (fromCache:false,
    // hasPendingWrites:true). It must not replace the server baseline or ack.
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 11 }), { fromCache: false, hasPendingWrites: true }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    // Even a wildly different pending count is ignored (no baseline corruption).
    act(() => cap.dayCb.current(dayData({ cig: 99 }, { rev: 12 }), { fromCache: false, hasPendingWrites: true }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);

    // Metadata-only server confirmation: same data as pending (rev11/count6)
    // but hasPendingWrites:false. This is the only event that acks the op.
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 11 }), { fromCache: false, hasPendingWrites: false }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    // Op acknowledged: a later server snapshot is not double-counted.
    act(() => cap.dayCb.current(dayData({ cig: 7 }, { rev: 12 }), { fromCache: false, hasPendingWrites: false }));
    expect(result.current.metrics.activeCounts.cig).toBe(7);
  });

  it('ignores cache snapshots for baseline and ordering; reconnect server snapshot converges', async () => {
    let release;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });
    let pending;
    act(() => { pending = result.current.increment('cig'); });
    await act(async () => {
      release({ rev: 11, counts: { cig: 6 } });
      await pending;
    });
    // Reconnect cached snapshots (fromCache:true), including stale/absurd ones.
    act(() => cap.dayCb.current(dayData({ cig: 5 }, { rev: 10 }), { fromCache: true, hasPendingWrites: false }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    act(() => cap.dayCb.current(dayData({ cig: 99 }, { rev: 0 }), { fromCache: true, hasPendingWrites: false }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    // A cache snapshot with hasPendingWrites:true is also not server truth.
    act(() => cap.dayCb.current(dayData({ cig: 99 }, { rev: 12 }), { fromCache: true, hasPendingWrites: true }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    // Server-confirmed snapshot arrives after reconnect and acks.
    act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 11 }), { fromCache: false, hasPendingWrites: false }));
    expect(result.current.metrics.activeCounts.cig).toBe(6);
    act(() => cap.dayCb.current(dayData({ cig: 7 }, { rev: 12 }), { fromCache: false, hasPendingWrites: false }));
    expect(result.current.metrics.activeCounts.cig).toBe(7);
  });

  it('delayed confirmation beyond grace: expiry is bounded overlay fallback, later snapshot is authoritative', async () => {
    vi.useFakeTimers();
    try {
      let release;
      RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { release = r; }));
      const { result } = mountHydrated({ day: dayData({ cig: 5 }, { rev: 10 }) });
      let pending;
      act(() => { pending = result.current.increment('cig'); });
      await act(async () => {
        release({ rev: 11, counts: { cig: 6 } });
        await pending;
      });
      // Confirmation delayed past the 1.5s grace: timer only stops the overlay
      // contribution; it does not claim fresh server state. Until the real
      // snapshot arrives the UI legitimately falls back to the last server
      // snapshot (5), then the delayed rev11 snapshot restores 6.
      await act(async () => { vi.advanceTimersByTime(1600); });
      expect(result.current.metrics.activeCounts.cig).toBe(5);
      act(() => cap.dayCb.current(dayData({ cig: 6 }, { rev: 11 }), { fromCache: false, hasPendingWrites: false }));
      expect(result.current.metrics.activeCounts.cig).toBe(6);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Phase 2 — locked-account tracker edit guard (D4)', () => {
  it('skips the open-day restamp for MIGRATING/OPTION_B accounts so the config edit still succeeds', async () => {
    const { result } = mountHydrated({ profile: defaultProfile({ financialMode: 'OPTION_B' }) });
    await act(async () => { await result.current.updateProtocol('cig', { limit: 15 }); });
    expect(RegistryService.updateProtocol).toHaveBeenCalledWith('u1', 'cig', { limit: 15 }, null, 0.5);
  });

  it('still restamps the open day for LEGACY accounts', async () => {
    const { result } = mountHydrated({ profile: defaultProfile({ financialMode: 'LEGACY' }) });
    await act(async () => { await result.current.updateProtocol('cig', { limit: 15 }); });
    expect(RegistryService.updateProtocol).toHaveBeenCalledWith('u1', 'cig', { limit: 15 }, TODAY, 0.5);
  });
});

describe('L-03 — endDay waits for in-flight counter writes', () => {
  it('does not close the day until an in-flight increment has settled', async () => {
    let releaseInc;
    RegistryService.adjustCounter.mockImplementation(() => new Promise((r) => { releaseInc = r; }));
    const { result } = mountHydrated({ day: dayData({ cig: 0 }, { rev: 0 }) });

    let inc;
    act(() => { inc = result.current.increment('cig'); });
    expect(result.current.metrics.activeCounts.cig).toBe(1);

    let closePromise;
    act(() => { closePromise = result.current.endDay(); });
    await act(async () => { await Promise.resolve(); });
    // Android parity: closeDay must not run while the increment is in flight.
    expect(RegistryService.closeDay).not.toHaveBeenCalled();
    expect(result.current.isEndingDay).toBe(true);

    await act(async () => {
      releaseInc({ rev: 1, counts: { cig: 1 } });
      await inc;
      await closePromise;
    });
    expect(RegistryService.closeDay).toHaveBeenCalledTimes(1);
    expect(RegistryService.closeDay).toHaveBeenCalledWith('u1', TODAY);
    expect(result.current.isEndingDay).toBe(false);
  });
});

describe('QA-01 — mutation dates use the stored profile timezone when present', () => {
  it('derives the write date in the profile zone, not the device zone', async () => {
    // 2026-07-21T05:30Z: in Europe/Berlin (host) it is 07:30 → tracking 2026-07-21;
    // in America/Los_Angeles it is 22:30 on 2026-07-20 → tracking 2026-07-20.
    const onRollover = vi.fn();
    const pinnedNow = () => new Date('2026-07-21T05:30:00Z');
    const { result } = renderHook(
      (props) => useRegistry(props.user, props.today, 0.5, onRollover, pinnedNow),
      { initialProps: { user: USER, today: '2026-07-21' } }
    );
    act(() => cap.profileCb.current(profileSnap(defaultProfile({
      timeZone: 'America/Los_Angeles',
      dayStartHour: 6,
    }))));
    act(() => cap.configsCb.current([CIG]));
    act(() => cap.logsCb.current([]));
    act(() => cap.daysCb.current([]));
    act(() => cap.dayCb.current(dayData({ cig: 2 })));
    act(() => cap.avatarCb.current({ avatar: null }));

    expect(result.current.profileSettings.timeZone).toBe('America/Los_Angeles');
    await act(async () => { await result.current.increment('cig'); });

    // Must match trustedExecute/server (stored zone), like Android.
    expect(RegistryService.adjustCounter).toHaveBeenLastCalledWith(
      'u1', 'cig', 1, '2026-07-20', 0.5, expect.any(String),
    );
    expect(onRollover).toHaveBeenCalledWith('2026-07-20');
  });
});

describe('F-05 / F-02 — listener errors are independent and visible', () => {
  it('a later healthy configs snapshot does NOT clear a logs listener failure', () => {
    const { result } = mountHydrated();
    act(() => cap.logsErr(new Error('unavailable')));
    expect(result.current.syncError).toMatch(/Could not sync/);
    act(() => cap.configsCb.current([CIG]));
    act(() => cap.dayCb.current(dayData({ cig: 1 })));
    expect(result.current.syncError).toMatch(/Could not sync/);
    expect(result.current.registryError).toMatch(/Could not sync/);
  });

  it('a successful mutation does not clear an unrelated listener failure', async () => {
    const { result } = mountHydrated();
    act(() => cap.daysErr(new Error('unavailable')));
    await act(async () => { await result.current.increment('cig'); });
    expect(result.current.syncError).toMatch(/Could not sync/);
  });

  it("a live-day listener failure reaches the UI and Retry (listenerEpoch) re-subscribes", () => {
    const now = { current: new Date('2026-07-20T12:00:00') };
    const view = mountWithClock(now);
    act(() => cap.dayErr(new Error('permission-denied')));
    expect(view.result.current.syncError).toMatch(/today's counts/);

    const firstDayCb = cap.dayCb.current;
    act(() => view.rerender({ user: USER, today: TODAY, epoch: 1 }));
    expect(cap.unsub.day).toHaveBeenCalled();
    expect(cap.dayCb.current).not.toBe(firstDayCb);
    act(() => cap.dayCb.current(dayData({ cig: 2 })));
    expect(view.result.current.syncError).toBeNull();
    expect(view.result.current.metrics.activeCounts.cig).toBe(2);
  });

  it('the listener that failed clears its own error when it recovers', () => {
    const { result } = mountHydrated();
    act(() => cap.logsErr(new Error('unavailable')));
    act(() => cap.logsCb.current([]));
    expect(result.current.syncError).toBeNull();
  });
});
