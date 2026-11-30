import { useState, useMemo, useCallback, useEffect } from 'react';
import { SmokingCalculator } from '../utils/smokingCalculator';
import { DEFAULT_ACCENT } from '../constants/ui';
import { subscribeDemoProfilePatch, getDemoProfilePatch } from './registryService';

// Seeded interactive demo state for portfolio previews and screenshot builds:
// realistic established user with two trackers (one with a personal baseline),
// multi-month synthetic history for Insights, and live in-memory mutations.

const config = (id, name, type, limit, price, order, baseline = null) => ({
  id,
  name,
  limit,
  order,
  type,
  pricePerUnit: price,
  baseline,
  isFinanciallyTracked: true,
  isPrimaryTracked: true,
});

const INITIAL_CONFIGS = [
  config('cig', 'Cigarettes', 'CIGARETTE', 20, 0.55, 0, 25),
  config('ryo', 'Roll-ups', 'RYO_ROLL', 8, 0.22, 1, null),
];

const demoTrackerCount = () => {
  if (typeof window === 'undefined') return INITIAL_CONFIGS.length;
  try {
    const n = Number(new URLSearchParams(window.location.search).get('trackers'));
    if (Number.isInteger(n) && n >= 1) return Math.min(n, INITIAL_CONFIGS.length);
  } catch { /* ignore */ }
  return INITIAL_CONFIGS.length;
};

// `?counts=cig:25,ryo:0` previews other states (zero, at target, over target,
// large values). Synthetic only; ignored outside the demo build.
const demoCounts = () => {
  const fallback = { cig: 7, ryo: 3 };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = new URLSearchParams(window.location.search).get('counts');
    if (!raw) return fallback;
    const parsed = {};
    for (const pair of raw.split(',')) {
      const [id, value] = pair.split(':');
      const n = Number(value);
      if (INITIAL_CONFIGS.some((c) => c.id === id) && Number.isInteger(n) && n >= 0 && n <= 10_000) parsed[id] = n;
    }
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
};
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return SmokingCalculator.getTrackingDate(d, 6);
};

const makeClosedDay = (date, cig, ryo) => {
  const counts = { cig, ryo };
  const trackerSnapshots = {
    cig: { name: 'Cigarettes', type: 'CIGARETTE', target: 20, baseline: 25, unitPrice: 0.55, isFinanciallyTracked: true, isPrimaryTracked: true },
    ryo: { name: 'Roll-ups', type: 'RYO_ROLL', target: 8, baseline: null, unitPrice: 0.22, isFinanciallyTracked: true, isPrimaryTracked: true },
  };
  return {
    date,
    counts,
    status: 'closed',
    foldedIntoLifetime: true,
    trackerSnapshots,
    aggregateCredit: SmokingCalculator.computeDayCredit(counts, trackerSnapshots, 0.55),
  };
};

// Deterministic 75-day synthetic history across the current + 2 prior months
const PATTERN = [
  [14, 4], [11, 3], [16, 5], [9, 3], [13, 4], [15, 4], [10, 3],
  [12, 4], [15, 5], [11, 3], [14, 4], [18, 5], [12, 3], [13, 4],
  [16, 5], [14, 4], [17, 5], [15, 4], [13, 4], [16, 5], [14, 4],
];

const INITIAL_DAY_DOCS = Array.from({ length: 75 }, (_, idx) => {
  const [c, r] = PATTERN[idx % PATTERN.length];
  // Gradual improvement from older months toward recent days
  const bump = idx > 45 ? 4 : idx > 20 ? 2 : 0;
  return makeClosedDay(daysAgo(idx + 1), c + bump, r);
});

const INITIAL_LOGS = [
  {
    id: `${daysAgo(1)}_MANUAL`,
    logDate: daysAgo(1),
    counts: { cig: 2 },
    origin: 'MANUAL_ENTRY',
    trackerSnapshots: {
      cig: { name: 'Cigarettes', type: 'CIGARETTE', target: 20, baseline: 25, unitPrice: 0.55, isFinanciallyTracked: true, isPrimaryTracked: true },
    },
  },
];

const demoAccent = () => {
  if (typeof window === 'undefined') return DEFAULT_ACCENT;
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('accent');
    if (fromQuery && /^#[0-9A-Fa-f]{6}$/.test(fromQuery)) return fromQuery;
  } catch { /* ignore */ }
  if (typeof window.__DEMO_ACCENT__ === 'string' && /^#[0-9A-Fa-f]{6}$/.test(window.__DEMO_ACCENT__)) {
    return window.__DEMO_ACCENT__;
  }
  return DEFAULT_ACCENT;
};

const INITIAL_LIFETIME = SmokingCalculator.expectedLifetimeAggregates(INITIAL_DAY_DOCS, []);

export const useRegistry = () => {
  const today = SmokingCalculator.getTrackingDate(new Date(), 6);
  const [configs, setConfigs] = useState(() => INITIAL_CONFIGS.slice(0, demoTrackerCount()));
  const [activeCounts, setActiveCounts] = useState(demoCounts);
  const [dayDocs, setDayDocs] = useState(INITIAL_DAY_DOCS);
  const [logs, setLogs] = useState(INITIAL_LOGS);
  const [avatar, setAvatar] = useState(null);
  const [profileSettings, setProfileSettings] = useState(() => ({
    name: 'Alex Rendine',
    accent: demoAccent(),
    widgetSize: 'MEDIUM',
    avatar: null,
    unitPrice: 0.55,
    unitsPerPack: 20,
    dayStartHour: 6,
    purchaseType: 'PACK',
    pouchPrice: 0,
    estimatedYield: 0,
    ...getDemoProfilePatch(),
  }));

  useEffect(() => subscribeDemoProfilePatch((patch) => {
    setProfileSettings((prev) => ({ ...prev, ...patch }));
  }), []);

  const increment = useCallback(async (id) => {
    setActiveCounts((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
    return { trackingDate: today, operationId: `demo_${Date.now()}` };
  }, [today]);

  const decrement = useCallback(async (id) => {
    setActiveCounts((prev) => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) - 1) }));
  }, []);

  const undoIncrement = useCallback(async (id) => {
    setActiveCounts((prev) => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) - 1) }));
  }, []);

  const endDay = useCallback(async () => {
    setDayDocs((prev) => {
      const rest = prev.filter((d) => d.date !== today);
      const snapshots = Object.fromEntries(
        configs.map((c) => [c.id, SmokingCalculator.buildTrackerSnapshot(c, profileSettings.unitPrice)])
      );
      const closed = {
        date: today,
        counts: { ...activeCounts },
        status: 'closed',
        foldedIntoLifetime: true,
        trackerSnapshots: snapshots,
        aggregateCredit: SmokingCalculator.computeDayCredit(activeCounts, snapshots, profileSettings.unitPrice),
      };
      return [closed, ...rest];
    });
  }, [today, configs, activeCounts, profileSettings.unitPrice]);

  const reorder = useCallback((id, dir) => {
    setConfigs((prev) => {
      const sorted = [...prev].sort((a, b) => a.order - b.order);
      const idx = sorted.findIndex((c) => c.id === id);
      const swap = dir === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || swap < 0 || swap >= sorted.length) return prev;
      [sorted[idx], sorted[swap]] = [sorted[swap], sorted[idx]];
      return sorted.map((c, i) => ({ ...c, order: i }));
    });
  }, []);

  const addProtocol = useCallback(async (data) => {
    setConfigs((prev) => {
      if (prev.length >= 8) throw new Error('TRACKER_LIMIT');
      return [...prev, { ...data, id: `demo_${Date.now()}`, order: prev.length }];
    });
  }, []);

  const updateProtocol = useCallback(async (id, data) => {
    setConfigs((prev) => prev.map((c) => (c.id === id ? { ...c, ...data } : c)));
  }, []);

  const deleteProtocol = useCallback(async (id) => {
    setConfigs((prev) => prev.filter((c) => c.id !== id).map((c, i) => ({ ...c, order: i })));
  }, []);

  const createManualEntry = useCallback(async (date, counts) => {
    setLogs((prev) => [{ id: `manual_${Date.now()}`, logDate: date, counts, origin: 'MANUAL_ENTRY' }, ...prev]);
  }, []);

  const updateHistoricalLog = useCallback(async (id, counts) => {
    setLogs((prev) => prev.map((l) => (l.id === id ? { ...l, counts } : l)));
  }, []);

  const updateHistoricalDay = useCallback(async (date, counts) => {
    setDayDocs((prev) => prev.map((d) => (d.date === date ? { ...d, counts } : d)));
  }, []);

  const deleteLog = useCallback(async (id) => {
    setLogs((prev) => prev.filter((l) => l.id !== id));
  }, []);

  const restoreLog = useCallback(async (log) => {
    setLogs((prev) => [log, ...prev]);
  }, []);

  const updateAvatar = useCallback(async (dataUrl) => {
    setAvatar(dataUrl);
  }, []);

  const metrics = useMemo(() => {
    const base = SmokingCalculator.getGlobalMetrics(
      logs,
      configs,
      activeCounts,
      today,
      profileSettings.unitPrice,
      INITIAL_LIFETIME,
      dayDocs
    );
    const xp = SmokingCalculator.calculateXP([...logs, ...dayDocs.map((d) => ({ logDate: d.date }))], base.streak);
    return { ...base, budgetLeft: base.budgetLeftToday, rank: SmokingCalculator.getRank(xp), xp };
  }, [logs, configs, activeCounts, today, profileSettings.unitPrice, dayDocs]);

  return {
    configs,
    logs,
    dayDocs,
    metrics,
    loading: false,
    isEndingDay: false,
    isOnline: true,
    profileSettings,
    profileLoaded: true,
    avatar,
    registryError: null,
    syncError: null,
    clearRegistryError: () => {},
    pendingConfigIds: [],
    canonical: null,
    ledgers: [],
    increment,
    decrement,
    undoIncrement,
    endDay,
    updateHistoricalLog,
    updateHistoricalDay,
    deleteLog,
    restoreLog,
    createManualEntry,
    reorder,
    addProtocol,
    updateProtocol,
    deleteProtocol,
    updateAvatar,
  };
};
