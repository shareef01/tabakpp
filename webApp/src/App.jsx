import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from 'react';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import { AlertCircle, Loader2, Plus, LayoutGrid, Columns2, Square } from 'lucide-react';
import { RegistryService, MAX_TRACKERS } from './services/registryService';
import { clearAppStorage, importWithRecovery } from './utils/appRecovery';
import { auth } from './firebase';

// --- CONSTANTS & UTILS ---
import { hexToRgbValues, formatDateDisplay } from './utils/formatters';
import { SmokingCalculator } from './utils/smokingCalculator';
import { pathForTab, tabForPath } from './utils/routing';
import { DEFAULT_ACCENT, CLOSE_DAY_CONFIRM_MESSAGE } from './constants/ui';
import { cn } from './utils/utils';

const FIRESTORE_ACCENT_DEFAULT = DEFAULT_ACCENT;
const TRACKER_CAP = MAX_TRACKERS ?? 8;

const DENSITY_OPTIONS = [
  { id: 'SMALL', icon: LayoutGrid, label: 'Compact' },
  { id: 'MEDIUM', icon: Columns2, label: 'Comfortable' },
  { id: 'LARGE', icon: Square, label: 'Spacious' },
];

const loadInitialAccent = () => {
  try {
    const fromQuery = new URLSearchParams(window.location.search).get('accent');
    if (fromQuery && /^#[0-9A-Fa-f]{6}$/.test(fromQuery)) return fromQuery;
    const cached = localStorage.getItem('tabak_accent_last');
    if (cached && /^#[0-9A-Fa-f]{6}$/.test(cached)) return cached;
  } catch { /* ignore */ }
  return FIRESTORE_ACCENT_DEFAULT;
};

const defaultSettings = () => ({
  accent: loadInitialAccent(),
  widgetSize: 'MEDIUM',
  avatar: null,
  name: '',
  unitPrice: 0.5,
  unitsPerPack: 20,
  dayStartHour: 6,
  // Persisted IANA zone when the account has one (OPTION_B server writes it);
  // null means "follow the device zone", matching Android's resolvedTimeZone().
  timeZone: null,
  purchaseType: 'PACK',
  pouchPrice: 0,
  estimatedYield: 0
});

// --- CONTEXT & HOOKS ---
import { AuthProvider, useAuth } from './context/AuthContext';
import { useRegistry } from './hooks/useRegistry';
import { useMediaQuery } from './hooks/useMediaQuery';

// --- SHARED COMPONENTS ---
import { TopBanner } from './components/layout/TopBanner';
import { BottomNav } from './components/layout/BottomNav';
import { LogoutModal } from './components/modals/Modals';
import { ConfirmModal } from './components/modals/ConfirmModal';
import { DashboardSkeleton } from './components/dashboard/DashboardSkeleton';
import { ProtocolFormOverlay } from './components/modals/ProtocolFormOverlay';
import { EditOverlay } from './components/modals/EditOverlay';
import { ManualEntryOverlay } from './components/modals/ManualEntryOverlay';
import { UndoToast, UNDO_TOAST_MS } from './components/feedback/UndoToast';

// --- LAZY LOADED SCREENS ---
const lazyWithRetry = (componentImport) => lazy(() => importWithRecovery(componentImport,
  typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 'initial'));

const AuthScreen = lazyWithRetry(() => import('./components/auth/AuthScreen').then(m => ({ default: m.AuthScreen })));
const TrackerCard = lazyWithRetry(() => import('./components/dashboard/TrackerCard').then(m => ({ default: m.TrackerCard })));
const MetricBanner = lazyWithRetry(() => import('./components/dashboard/MetricBanner').then(m => ({ default: m.MetricBanner })));
import { GettingStartedCard } from './components/dashboard/GettingStartedCard';
const HistoryScreen = lazyWithRetry(() => import('./components/history/HistoryScreen').then(m => ({ default: m.HistoryScreen })));
const SettingsScreen = lazyWithRetry(() => import('./components/settings/SettingsScreen').then(m => ({ default: m.SettingsScreen })));

// --- CORE SYSTEM COMPONENTS ---

const LoadingView = React.memo(() => (
  <div role="status" aria-live="polite" className="flex flex-col items-center justify-center min-h-screen min-h-dvh w-full gap-4 bg-black text-white font-inter antialiased">
    <Loader2 className="animate-spin text-accent" size={32} strokeWidth={2.5} aria-hidden />
    <span className="text-xs font-medium text-neutral-400">Syncing your data…</span>
    <span className="sr-only">Loading your data</span>
  </div>
));

const OfflineBanner = ({ isOffline }) => (
  <AnimatePresence>
    {isOffline && (
      <motion.div
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: 'auto', opacity: 1 }}
        exit={{ height: 0, opacity: 0 }}
        className="w-full bg-amber-500/12 border-b border-amber-500/25 overflow-hidden"
      >
        <div className="flex items-center justify-center py-2 px-4 gap-2 text-amber-300">
          <AlertCircle size={14} strokeWidth={2.5} className="shrink-0" />
          <span className="text-xs font-medium">Offline — live tracking requires a connection</span>
        </div>
      </motion.div>
    )}
  </AnimatePresence>
);

const SyncFailedState = React.memo(({ onRetry }) => (
  <div
    role="alert"
    className="min-h-[20rem] rounded-card border border-dashed border-red-500/30 bg-red-950/15 flex flex-col items-center justify-center text-center px-6 py-10"
  >
    <div className="w-12 h-12 rounded-xl bg-red-500/12 text-rose-400 flex items-center justify-center border border-red-500/25">
      <AlertCircle size={22} aria-hidden />
    </div>
    <h2 className="mt-4 text-lg font-bold tracking-tight text-white">We couldn&apos;t load your data</h2>
    <p className="mt-1.5 max-w-sm text-sm text-neutral-400 leading-relaxed">
      Your counts are not lost — they live in your account. Retry the sync, or sign out and back in.
    </p>
    <div className="mt-5 flex flex-col sm:flex-row items-center gap-2.5">
      <button
        type="button"
        onClick={onRetry}
        className="min-h-11 px-5 rounded-[10px] bg-accent text-black text-sm font-semibold focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-black"
      >
        Retry sync
      </button>
      <button
        type="button"
        onClick={() => { auth?.signOut?.(); }}
        className="min-h-11 px-5 rounded-[10px] border border-white/15 text-white text-sm font-semibold hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-accent"
      >
        Sign out
      </button>
    </div>
  </div>
));

class GlobalErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(error, info) {
    console.error('[SYS] Uncaught render error', error, info?.componentStack);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen min-h-dvh w-full p-8 text-center bg-black text-white font-inter antialiased">
          <div className="p-5 mb-5 bg-red-600/12 rounded-2xl text-rose-400 border border-red-500/25"><AlertCircle size={36} /></div>
          <h2 className="mb-2 text-2xl font-bold tracking-tight">Something went wrong</h2>
          <p className="max-w-md mb-6 text-sm leading-relaxed text-neutral-400">{this.state.error?.toString() || 'Sync error.'}</p>
          <button
            type="button"
            onClick={async () => { try { await auth.signOut(); } catch { /* ignore */ } clearAppStorage(); window.location.reload(); }}
            className="min-h-11 px-6 rounded-[10px] bg-white text-black text-sm font-semibold active:scale-95 transition-transform"
          >
            Reset app
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- APP ARCHITECTURE ---

const AppContent = () => {
  const { user, loading: isAuthLoading, deleteError, clearDeleteError } = useAuth();
  const isDesktop = useMediaQuery('(min-width: 768px)', false);

  useEffect(() => {
    const serverBuildId = String(typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 'initial');
    let localBuildId = null;
    try { localBuildId = localStorage.getItem('tabak_build_id'); } catch { /* storage blocked */ }

    if (localBuildId && localBuildId !== serverBuildId && localBuildId !== 'initial') {
      try { localStorage.setItem('tabak_build_id', serverBuildId); } catch { /* storage blocked */ }
      window.location.reload();
    } else {
      try { localStorage.setItem('tabak_build_id', serverBuildId); } catch { /* storage blocked */ }
    }
  }, []);

  const [settings, setSettings] = useState(defaultSettings);
  const [isHydrated, setIsHydrated] = useState(false);
  const [listenerEpoch, setListenerEpoch] = useState(0);
  const [activeTab, setActiveTab] = useState(() => tabForPath(window.location.pathname));
  const scrollPositions = useRef({ track: 0 });
  const activeTabRef = useRef(activeTab);
  const [incrementUndo, setIncrementUndo] = useState(null);

  useEffect(() => {
    const canonicalPath = pathForTab(activeTabRef.current);
    if (window.location.pathname !== canonicalPath) {
      window.history.replaceState({ tab: activeTabRef.current }, '', canonicalPath);
    }
    const onPopState = () => {
      const tab = tabForPath(window.location.pathname);
      if (tab === activeTabRef.current) return;
      scrollPositions.current[activeTabRef.current] = window.scrollY;
      activeTabRef.current = tab;
      setActiveTab(tab);
      window.requestAnimationFrame(() => window.scrollTo({ top: scrollPositions.current[tab] ?? 0, behavior: 'auto' }));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setIsHydrated(false);
      return;
    }
    setIsHydrated(false);
    setSettings(defaultSettings());
    setIncrementUndo(null);
  }, [user?.uid]);

  // Modal States
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [historyUpdate, setHistoryUpdate] = useState(null);
  const [editProtocol, setEditProtocol] = useState(null);
  const [isLogoutOpen, setIsLogoutOpen] = useState(false);
  const [isManualEntryOpen, setIsManualEntryOpen] = useState(false);
  const [showEndDayConfirm, setShowEndDayConfirm] = useState(false);
  const [protocolToDelete, setProtocolToDelete] = useState(null);

  const [today, setToday] = useState(() => SmokingCalculator.getTrackingDate());
  useEffect(() => {
    // Same zone precedence as Android/trustedExecute: a stored profile zone
    // wins over the device zone; null falls back to the device's local clock.
    const tick = () => setToday(SmokingCalculator.getTrackingDate(new Date(), settings.dayStartHour, settings.timeZone));
    tick();
    const id = setInterval(tick, 30000);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', tick);
    };
  }, [settings.dayStartHour, settings.timeZone]);

  const registry = useRegistry(user, today, settings.unitPrice, setToday, undefined, listenerEpoch);

  const {
    configs, logs, dayDocs, metrics, loading: isRegistryLoading, isEndingDay, isOnline, profileSettings, profileLoaded,
    avatar, registryError, syncError, clearRegistryError, pendingConfigIds,
    increment, decrement, undoIncrement, endDay, reorder, addProtocol, updateProtocol, deleteProtocol,
    createManualEntry, deleteLog, restoreLog, updateHistoricalLog, updateHistoricalDay, updateAvatar,
    canonical, ledgers
  } = registry || { configs: [], logs: [], dayDocs: [], metrics: {}, loading: true, isOnline: true, profileSettings: null, profileLoaded: false, avatar: null, configsHasPendingWrites: false, pendingConfigIds: [], canonical: null, ledgers: [] };

  const onboardingState = SmokingCalculator.getFirstWeekGuidance(
    configs, logs, dayDocs, metrics.activeCounts || {}, today
  );

  const [bootstrapError, setBootstrapError] = useState(null);

  useEffect(() => {
    if (!user) {
      setBootstrapError(null);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        await RegistryService.ensureUserDocument(user.uid, {
          name: user.displayName || '',
          accent: FIRESTORE_ACCENT_DEFAULT
        });
        if (!cancelled) await RegistryService.migrateSmokingUnitsIfNeeded(user.uid);
        if (!cancelled) await RegistryService.migrateLegacyActiveCounts(user.uid);
        if (!cancelled) await RegistryService.migrateAvatarToProfileMeta(user.uid);
        if (!cancelled) setBootstrapError(null);
      } catch (e) {
        console.error('[SYS] Profile bootstrap failed', e);
        if (!cancelled) {
          const detail = e?.message || e?.code;
          setBootstrapError(detail ? `Could not prepare your profile: ${detail}` : 'Could not prepare your profile. Check your connection and try again.');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  useEffect(() => {
    if (!profileSettings) return;
    setSettings(prev => ({
      ...prev,
      name: profileSettings.name ?? prev.name,
      accent: profileSettings.accent || prev.accent,
      widgetSize: profileSettings.widgetSize || prev.widgetSize,
      unitPrice: profileSettings.unitPrice ?? 0.5,
      unitsPerPack: profileSettings.unitsPerPack ?? 20,
      dayStartHour: profileSettings.dayStartHour ?? 6,
      timeZone: profileSettings.timeZone ?? null,
      purchaseType: profileSettings.purchaseType || 'PACK',
      pouchPrice: profileSettings.pouchPrice ?? 0,
      estimatedYield: profileSettings.estimatedYield ?? 0
    }));
    if (profileSettings.accent) {
      try { localStorage.setItem('tabak_accent_last', profileSettings.accent); } catch { /* ignore */ }
    }
    setIsHydrated(true);
  }, [profileSettings]);

  useEffect(() => {
    setSettings(prev => (prev.avatar === avatar ? prev : { ...prev, avatar }));
  }, [avatar]);

  const [settingsError, setSettingsError] = useState(null);

  // QA-02 / SEC-02: account-scoped editor/overlay state must never survive an
  // account change. `AppShell` remounts this component on a uid change, so
  // this reset is belt-and-braces for any path that keeps it mounted.
  useEffect(() => {
    setIsAddOpen(false);
    setEditTarget(null);
    setHistoryUpdate(null);
    setEditProtocol(null);
    setIsLogoutOpen(false);
    setIsManualEntryOpen(false);
    setShowEndDayConfirm(false);
    setProtocolToDelete(null);
    setBootstrapError(null);
    setSettingsError(null);
  }, [user?.uid]);
  const handleUpdateSettings = useCallback(async (upd) => {
    if (!user) return;
    // The Firestore cache is memory-only: a write queued offline is lost if the
    // tab closes before reconnecting, so refuse it instead.
    if (!isOnline) {
      const err = new Error('Connect to the internet to change your settings.');
      err.code = 'offline';
      setSettingsError(err.message);
      throw err;
    }
    try {
      await RegistryService.updateProfileSettings(user.uid, upd);
      setSettingsError(null);
    } catch (e) {
      console.error('[SYS] Update failed', e);
      setSettingsError('Could not save settings. Try again.');
      throw e;
    }
  }, [user, isOnline]);

  const handleAddProtocol = async (data) => {
    try { await addProtocol(data); setIsAddOpen(false); } catch (e) { console.error(e); throw e; }
  };

  const handleUpdateProtocol = async (data) => {
    try { await updateProtocol(editProtocol.id, data); setEditProtocol(null); } catch (e) { console.error(e); throw e; }
  };

  const configsRef = useRef(configs);
  configsRef.current = configs;

  const handleIncrement = useCallback((id) => {
    increment(id).then((result) => {
      const config = configsRef.current.find((item) => item.id === id);
      setIncrementUndo({ id, trackingDate: result?.trackingDate ?? null, name: config?.name || 'Counter', key: `${id}-${Date.now()}` });
    }).catch((e) => console.error('[SYS] Increment failed', e));
  }, [increment]);

  const handleDecrement = useCallback((id) => {
    setIncrementUndo((prev) => (prev?.id === id ? null : prev));
    decrement(id).catch(() => {});
  }, [decrement]);

  const handleTabChange = useCallback((nextTab) => {
    const current = activeTabRef.current;
    if (nextTab === current) return;
    scrollPositions.current[current] = window.scrollY;
    activeTabRef.current = nextTab;
    setActiveTab(nextTab);
    window.history.pushState({ tab: nextTab }, '', pathForTab(nextTab));
    window.requestAnimationFrame(() => window.scrollTo({ top: scrollPositions.current[nextTab] ?? 0, behavior: 'auto' }));
  }, []);

  const pendingIds = useMemo(() => new Set(pendingConfigIds || []), [pendingConfigIds]);
  const syncFailed = profileLoaded && !isHydrated && !isRegistryLoading && !!registryError;
  const retrySync = useCallback(() => {
    setBootstrapError(null);
    setSettingsError(null);
    clearRegistryError();
    setListenerEpoch((n) => n + 1);
  }, [clearRegistryError]);

  if (isAuthLoading) return <LoadingView />;

  const getAdaptiveGrid = (count) => {
    if (count === 1) return 'grid-cols-1 max-w-xl mx-auto';
    if (count === 2) return 'grid-cols-1 sm:grid-cols-2';
    if (count === 3) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
    return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  };

  const gridClasses = cn('grid gap-3 sm:gap-4 w-full', getAdaptiveGrid(configs.length));
  const activeDensity = DENSITY_OPTIONS.some((o) => o.id === settings.widgetSize) ? settings.widgetSize : 'MEDIUM';
  const atTrackerCap = configs.length >= TRACKER_CAP;

  return (
    <div
      className="flex flex-col min-h-screen min-h-dvh w-full bg-bg-base text-white font-inter antialiased selection:bg-accent/30 overflow-x-clip relative"
      style={{ '--accent': settings.accent, '--accent-rgb': hexToRgbValues(settings.accent) }}
    >
      {!user ? (
        <Suspense fallback={<LoadingView />}>
          <AuthScreen accent={settings.accent} />
        </Suspense>
      ) : (
        <>
          <div className="sticky top-0 z-300 w-full bg-bg-panel pt-[env(safe-area-inset-top)]">
            <OfflineBanner isOffline={!isOnline} />
            {(bootstrapError || registryError || settingsError || deleteError) && (
              <div className="w-full bg-red-500/12 border-b border-red-500/25">
                <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-center gap-3 py-2 px-4 text-rose-300">
                  <AlertCircle size={14} strokeWidth={2.5} className="shrink-0" />
                  <span role="alert" className="text-xs font-medium">{bootstrapError || registryError || settingsError || deleteError?.message || deleteError?.title || deleteError}</span>
                  {syncError && registryError === syncError && (
                    <button type="button" onClick={retrySync} className="min-h-11 px-2 text-xs font-semibold underline">
                      Retry
                    </button>
                  )}
                  <button type="button" aria-label="Dismiss error" onClick={() => { setBootstrapError(null); clearRegistryError(); setSettingsError(null); clearDeleteError(); }} className="min-h-11 px-2 text-xs font-semibold underline">
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            <TopBanner
              user={{ ...user, displayName: settings.name || user.displayName, photoURL: settings.avatar || user.photoURL }}
              activeTab={activeTab}
              onNavigate={handleTabChange}
              showDesktopNav={isDesktop}
              onRequestLogout={() => setIsLogoutOpen(true)}
            />
          </div>

          <main
            className={cn(
              'flex-1 w-full pt-4 md:pt-6 relative z-10',
              isDesktop
                ? 'pb-12'
                : 'pb-[max(5.5rem,calc(4.75rem+env(safe-area-inset-bottom)))]'
            )}
          >
            <div className="max-w-5xl mx-auto w-full px-4 md:px-6">
              <Suspense fallback={
                <div className="flex items-center justify-center py-24">
                  <Loader2 className="animate-spin text-accent" size={28} strokeWidth={2.5} />
                </div>
              }>
                <AnimatePresence mode="wait">
                  {activeTab === 'track' && (
                    <motion.div
                      key="track"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                      className="space-y-4"
                    >
                      <h1 className="sr-only">Track</h1>
                      {syncFailed ? (
                        <SyncFailedState onRetry={retrySync} />
                      ) : !isHydrated || isRegistryLoading ? (
                        <DashboardSkeleton widgetSize={settings.widgetSize} />
                      ) : (
                        <>
                          {/* Track view context toolbar: active tracking date, card density, quick add */}
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <span className="text-sm font-semibold text-white">Today</span>
                              <span className="text-xs text-neutral-400 tabular-nums">
                                {formatDateDisplay(today)}
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              {configs.length > 0 && (
                                <div
                                  role="radiogroup"
                                  aria-label="Card density"
                                  className="inline-flex items-center p-0.5 gap-0.5 rounded-lg bg-bg-card border border-white/[0.08]"
                                >
                                  {DENSITY_OPTIONS.map((sz) => {
                                    const selected = activeDensity === sz.id;
                                    return (
                                      <button
                                        key={sz.id}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        aria-label={sz.label}
                                        title={sz.label}
                                        onClick={() => {
                                          if (!selected) {
                                            Promise.resolve(handleUpdateSettings({ widgetSize: sz.id })).catch(() => {});
                                          }
                                        }}
                                        className={cn(
                                          'min-w-9 min-h-9 w-9 h-9 flex items-center justify-center rounded-md outline-hidden transition-colors touch-manipulation',
                                          'focus-visible:ring-2 focus-visible:ring-accent',
                                          selected ? 'bg-white text-black' : 'text-neutral-400 hover:text-white hover:bg-white/[0.05]'
                                        )}
                                      >
                                        <sz.icon size={14} strokeWidth={selected ? 2.4 : 2} />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              <button
                                type="button"
                                disabled={atTrackerCap}
                                onClick={() => setIsAddOpen(true)}
                                title={atTrackerCap ? `Maximum ${TRACKER_CAP} trackers reached` : 'Add counter'}
                                className="inline-flex items-center gap-1.5 min-h-10 h-10 px-3 rounded-lg bg-white/[0.06] border border-white/[0.09] text-xs font-semibold text-white hover:bg-white/[0.1] disabled:opacity-40 disabled:pointer-events-none transition-colors outline-hidden focus-visible:ring-2 focus-visible:ring-accent touch-manipulation"
                              >
                                <Plus size={14} strokeWidth={2.5} />
                                <span>Add</span>
                              </button>
                            </div>
                          </div>

                          {onboardingState?.showGettingStarted && (
                            <GettingStartedCard onboarding={onboardingState} />
                          )}

                          {configs.length ? (
                            <div className={gridClasses}>
                              {[...configs].sort((a, b) => a.order - b.order).map((c, i) => (
                                <TrackerCard
                                  key={c.id}
                                  config={c}
                                  count={metrics.activeCounts?.[c.id] || 0}
                                  onInc={handleIncrement}
                                  onDec={handleDecrement}
                                  index={i}
                                  globalSize={settings.widgetSize}
                                  isPending={pendingIds.has(c.id)}
                                />
                              ))}
                            </div>
                          ) : (
                            <div className="min-h-[18rem] rounded-card border border-dashed border-white/[0.12] bg-bg-card flex flex-col items-center justify-center text-center px-6 py-10">
                              <div className="w-12 h-12 rounded-xl bg-accent/12 text-accent flex items-center justify-center border border-accent/25">
                                <Plus size={22} />
                              </div>
                              <h2 className="mt-4 text-lg font-bold tracking-tight">Start tracking</h2>
                              <p className="mt-1.5 max-w-sm text-sm text-neutral-400">
                                Add a counter for cigarettes, rolls, or any habit you want to measure.
                              </p>
                              <button
                                type="button"
                                onClick={() => setIsAddOpen(true)}
                                className="mt-5 min-h-11 px-5 rounded-[10px] bg-accent text-black text-sm font-semibold hover:brightness-110 transition-all"
                              >
                                Add counter
                              </button>
                            </div>
                          )}

                          <MetricBanner
                            m={metrics}
                            onEndDay={() => setShowEndDayConfirm(true)}
                            isEnding={isEndingDay}
                          />
                        </>
                      )}
                    </motion.div>
                  )}

                  {activeTab === 'history' && (
                    <motion.div
                      key="history"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                    >
                      <h1 className="sr-only">History</h1>
                      {syncFailed ? <SyncFailedState onRetry={retrySync} /> : !isHydrated || isRegistryLoading ? <DashboardSkeleton widgetSize={settings.widgetSize} /> : <HistoryScreen
                        logs={logs}
                        dayDocs={dayDocs}
                        historyUpdate={historyUpdate}
                        configs={configs}
                        m={metrics}
                        onEdit={(target) => setEditTarget({ ...target, __ownerUid: user.uid })}
                        onAddEntry={() => setIsManualEntryOpen(true)}
                        userId={user.uid}
                        today={today}
                        unitPrice={settings.unitPrice}
                        onDeleteLog={deleteLog}
                        onRestoreLog={restoreLog}
                        historyIsTruncated={logs.length >= 1200}
                        canonical={canonical}
                        ledgers={ledgers}
                      />}
                    </motion.div>
                  )}

                  {activeTab === 'settings' && (
                    <motion.div
                      key="settings"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                    >
                      <h1 className="sr-only">Settings</h1>
                      {syncFailed ? <SyncFailedState onRetry={retrySync} /> : !isHydrated || isRegistryLoading ? <DashboardSkeleton widgetSize={settings.widgetSize} /> : <SettingsScreen
                        configs={configs}
                        user={user}
                        settings={settings}
                        onAdd={() => setIsAddOpen(true)}
                        onReo={reorder}
                        onEditP={setEditProtocol}
                        onUpd={handleUpdateSettings}
                        onUpdAvatar={updateAvatar}
                        onDel={(id) => setProtocolToDelete(id)}
                      />}
                    </motion.div>
                  )}
                </AnimatePresence>
              </Suspense>
            </div>
          </main>

          {!isDesktop && <BottomNav activeTab={activeTab} onTabChange={handleTabChange} />}

          <AnimatePresence>
            {isLogoutOpen && (
              <LogoutModal
                isOpen={isLogoutOpen}
                onClose={() => setIsLogoutOpen(false)}
                onConfirm={() => { setIsLogoutOpen(false); auth.signOut(); }}
              />
            )}
            {isAddOpen && (
              <ProtocolFormOverlay
                isOpen={isAddOpen}
                onClose={() => setIsAddOpen(false)}
                onApply={handleAddProtocol}
                title="Create Counter"
              />
            )}
            {editProtocol && (
              <ProtocolFormOverlay
                isOpen={!!editProtocol}
                onClose={() => setEditProtocol(null)}
                onApply={handleUpdateProtocol}
                title="Configure Counter"
                initialData={editProtocol}
              />
            )}
            {editTarget && (
              <EditOverlay
                log={editTarget}
                configs={configs}
                onClose={() => setEditTarget(null)}
                onSave={async (id, counts) => {
                  const uid = user.uid;
                  // Defense-in-depth: an edit target is only valid for the
                  // account that opened it (AppShell also remounts on uid).
                  if (editTarget.__ownerUid && editTarget.__ownerUid !== uid) return;
                  if (editTarget.__dayDoc) {
                    await updateHistoricalDay(editTarget.logDate, counts);
                    const record = await RegistryService.getHistoricalDay(uid, editTarget.logDate);
                    setHistoryUpdate({ uid, kind: 'day', record });
                  } else {
                    await updateHistoricalLog(id, counts);
                    const record = await RegistryService.getHistoricalLog(uid, id);
                    setHistoryUpdate({ uid, kind: 'log', record });
                  }
                }}
              />
            )}
            {isManualEntryOpen && (
              <ManualEntryOverlay
                configs={configs}
                initialDate={today}
                maxDate={today}
                onClose={() => setIsManualEntryOpen(false)}
                onSave={createManualEntry}
              />
            )}
            <ConfirmModal
              isOpen={showEndDayConfirm}
              onClose={() => setShowEndDayConfirm(false)}
              onConfirm={async () => {
                try {
                  await endDay();
                  setShowEndDayConfirm(false);
                } catch { /* registryError set in hook */ }
              }}
              title="Close tracking day?"
              message={CLOSE_DAY_CONFIRM_MESSAGE}
              confirmText="Close Day"
              danger={false}
            />
            <ConfirmModal
              isOpen={!!protocolToDelete}
              onClose={() => setProtocolToDelete(null)}
              onConfirm={async () => {
                const id = protocolToDelete;
                setProtocolToDelete(null);
                if (id) {
                  try { await deleteProtocol(id); } catch (e) { console.error(e); }
                }
              }}
              title="Delete tracker?"
              message="This counter will be removed from your dashboard. Closed-day history is kept; any open counts for it today are removed."
              confirmText="Delete"
            />
          </AnimatePresence>
          <UndoToast
            open={!!incrementUndo}
            toastKey={incrementUndo?.key}
            message={`${incrementUndo?.name || 'Counter'} increased`}
            detail="Undo available for 5 seconds"
            duration={UNDO_TOAST_MS}
            onUndo={async () => {
              const item = incrementUndo;
              setIncrementUndo(null);
              if (!item) return;
              try { await undoIncrement(item.id, item.trackingDate); } catch { /* shown via registryError */ }
            }}
            onDismiss={() => setIncrementUndo(null)}
          />
        </>
      )}
    </div>
  );
};

/**
 * Keys the whole application tree by account UID so a sign-out / sign-in (or
 * a direct identity replacement in another tab) remounts every piece of
 * session state — overlays, edit targets, errors, registry subscriptions —
 * instead of the next account inheriting the previous account's UI state
 * (QA-02 / SEC-02). Token refreshes keep the same uid and do not remount.
 */
const AppShell = () => {
  const { user } = useAuth();
  return <AppContent key={user?.uid ?? 'signed-out'} />;
};

const App = () => (
  <GlobalErrorBoundary>
    <AuthProvider>
      <MotionConfig reducedMotion="user">
        <AppShell />
      </MotionConfig>
    </AuthProvider>
  </GlobalErrorBoundary>
);

export default App;
