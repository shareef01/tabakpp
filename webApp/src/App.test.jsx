import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

/**
 * QA-02 / SEC-02 regression: account-scoped modal/editor state must not survive
 * an account switch. A real `App` render (mocked auth + registry + screens)
 * opens user A's History edit overlay, flips the signed-in user to B, and
 * asserts that A's record is gone and cannot be saved into B's account.
 */

const h = vi.hoisted(() => ({
  auth: { current: null },
  registry: null,
  historyProps: { current: null },
  settingsProps: { current: null },
  updateHistoricalDay: null,
  getHistoricalDay: null,
  navigate: null,
}));

vi.mock('./context/AuthContext', () => ({
  AuthProvider: ({ children }) => children,
  useAuth: () => h.auth.current,
}));

vi.mock('./firebase', () => ({
  auth: { signOut: vi.fn(), currentUser: null },
  db: {},
}));

vi.mock('./services/registryService', () => ({
  MAX_TRACKERS: 8,
  RegistryService: {
    ensureUserDocument: vi.fn().mockResolvedValue(undefined),
    migrateSmokingUnitsIfNeeded: vi.fn().mockResolvedValue(undefined),
    migrateLegacyActiveCounts: vi.fn().mockResolvedValue(undefined),
    migrateAvatarToProfileMeta: vi.fn().mockResolvedValue(undefined),
    updateProfileSettings: vi.fn().mockResolvedValue(undefined),
    getHistoricalDay: (...args) => h.getHistoricalDay(...args),
    getHistoricalLog: vi.fn().mockResolvedValue(null),
    readCompleteExportSnapshot: vi.fn(),
  },
}));

vi.mock('./hooks/useRegistry', () => ({
  useRegistry: () => h.registry,
}));

// Lazy screens: keep the shell under test small and deterministic.
vi.mock('./components/auth/AuthScreen', () => ({ AuthScreen: () => <div>auth-screen</div> }));
vi.mock('./components/dashboard/TrackerCard', () => ({ TrackerCard: () => <div data-testid="tracker-card" /> }));
vi.mock('./components/dashboard/MetricBanner', () => ({ MetricBanner: () => <div /> }));
vi.mock('./components/settings/SettingsScreen', () => ({
  SettingsScreen: (props) => { h.settingsProps.current = props; return <div>settings-screen</div>; },
}));
vi.mock('./components/dashboard/GettingStartedCard', () => ({ GettingStartedCard: () => null }));
vi.mock('./components/dashboard/DashboardSkeleton', () => ({ DashboardSkeleton: () => <div>skeleton</div> }));
vi.mock('./components/layout/TopBanner', () => ({ TopBanner: () => <div data-testid="top-banner" /> }));
vi.mock('./components/layout/BottomNav', () => ({ BottomNav: () => <div /> }));
vi.mock('./components/modals/Modals', () => ({ LogoutModal: () => null }));
vi.mock('./components/modals/ConfirmModal', () => ({ ConfirmModal: () => null }));
vi.mock('./components/modals/ProtocolFormOverlay', () => ({ ProtocolFormOverlay: () => null }));
vi.mock('./components/modals/ManualEntryOverlay', () => ({ ManualEntryOverlay: () => null }));
vi.mock('./components/feedback/UndoToast', () => ({ UndoToast: () => null, UNDO_TOAST_MS: 5000 }));
vi.mock('./components/history/HistoryScreen', () => ({
  HistoryScreen: (props) => {
    h.historyProps.current = props;
    return (
      <div>
        <span data-testid="history-owner">{props.userId}</span>
        <button
          type="button"
          onClick={() => props.onEdit({
            id: 'day:2026-07-20',
            logDate: '2026-07-20',
            counts: { cig: 7 },
            trackerSnapshots: { cig: { name: 'Alice Cigarettes', target: 10 } },
            __dayDoc: true,
          })}
        >
          open-edit
        </button>
      </div>
    );
  },
}));
vi.mock('./components/modals/EditOverlay', () => ({
  EditOverlay: ({ log, onSave }) => (
    <div data-testid="edit-overlay">
      <span data-testid="edit-owner-data">{JSON.stringify(log.counts)}</span>
      <button type="button" onClick={() => onSave(log.id, log.counts)}>save-edit</button>
    </div>
  ),
}));

import App from './App';
import { RegistryService } from './services/registryService';

const USER_A = { uid: 'alice', displayName: 'Alice', email: 'a@example.com', photoURL: null };
const USER_B = { uid: 'bob', displayName: 'Bob', email: 'b@example.com', photoURL: null };
const CIG = { id: 'cig', name: 'Cigarettes', type: 'CIGARETTE', limit: 10, pricePerUnit: 1, isPrimaryTracked: true };

const registryFor = (owner) => ({
  configs: [CIG],
  logs: [],
  dayDocs: [],
  metrics: { activeCounts: { cig: 2 }, saved: 0, savedLifetime: 0, baselineSavedLifetime: 0 },
  loading: false,
  isEndingDay: false,
  isOnline: true,
  profileSettings: {
    name: owner, accent: '#FF5F5F', widgetSize: 'MEDIUM', unitPrice: 0.5,
    unitsPerPack: 20, dayStartHour: 6, purchaseType: 'PACK', pouchPrice: 0,
    estimatedYield: 0, timeZone: null,
  },
  profileLoaded: true,
  avatar: null,
  registryError: null,
  syncError: null,
  clearRegistryError: vi.fn(),
  pendingConfigIds: [],
  configsHasPendingWrites: false,
  canonical: null,
  ledgers: [],
  increment: vi.fn(), decrement: vi.fn(), undoIncrement: vi.fn(), endDay: vi.fn(),
  reorder: vi.fn(), addProtocol: vi.fn(), updateProtocol: vi.fn(), deleteProtocol: vi.fn(),
  createManualEntry: vi.fn(), deleteLog: vi.fn(), restoreLog: vi.fn(),
  updateHistoricalLog: vi.fn(), updateHistoricalDay: vi.fn(), updateAvatar: vi.fn(),
});

/** Let session hydration + the lazy screen imports settle (real timers). */
const settle = async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
};

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/history');
  h.auth.current = { user: USER_A, loading: false, deleteError: null, clearDeleteError: vi.fn() };
  h.registry = registryFor('Alice');
  h.historyProps.current = null;
  h.updateHistoricalDay = vi.fn().mockResolvedValue(undefined);
  h.getHistoricalDay = vi.fn().mockResolvedValue({ date: '2026-07-20', counts: { cig: 7 } });
  h.registry.updateHistoricalDay = h.updateHistoricalDay;
});

describe('QA-02 — account switch resets App-level editor state', () => {
  it('does not show account A\'s open history edit to account B, and never writes A\'s record into B', async () => {
    const view = render(<App />);
    await settle();
    // Account A opens the History day-edit overlay.
    await act(async () => { fireEvent.click(await screen.findByText('open-edit', {}, { timeout: 5000 })); });
    expect(screen.getByTestId('edit-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('edit-owner-data').textContent).toContain('"cig":7');
    expect(screen.getByTestId('history-owner').textContent).toBe('alice');

    // Account B signs in on the same tab (A -> B without a page reload).
    h.auth.current = { ...h.auth.current, user: USER_B };
    h.registry = registryFor('Bob');
    view.rerender(<App />);
    await settle();

    // The whole session tree remounted: A's overlay and its edit target are gone.
    expect(screen.queryByTestId('edit-overlay')).toBeNull();
    expect(screen.getByTestId('history-owner').textContent).toBe('bob');
    expect(screen.queryByText('"cig":7')).toBeNull();
    expect(h.updateHistoricalDay).not.toHaveBeenCalled();
    expect(h.registry.updateHistoricalDay).not.toHaveBeenCalled();
  });

  it('R-02: refuses a settings save while offline and allows it once online', async () => {
    window.history.replaceState({}, '', '/settings');
    h.registry = { ...h.registry, isOnline: false };
    const view = render(<App />);
    await settle();
    const message = 'Connect to the internet to change your settings.';
    await act(async () => {
      await expect(h.settingsProps.current.onUpd({ dayStartHour: 4 })).rejects.toMatchObject({ code: 'offline', message });
    });
    expect(RegistryService.updateProfileSettings).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(message);

    h.registry = { ...h.registry, isOnline: true };
    view.rerender(<App />);
    await act(async () => { await h.settingsProps.current.onUpd({ dayStartHour: 4 }); });
    expect(RegistryService.updateProfileSettings).toHaveBeenCalledWith('alice', { dayStartHour: 4 });
  });

  it('keeps the session mounted across a token refresh (same uid)', async () => {
    const view = render(<App />);
    await settle();
    await act(async () => { fireEvent.click(await screen.findByText('open-edit', {}, { timeout: 5000 })); });
    expect(screen.getByTestId('edit-overlay')).toBeInTheDocument();

    // Firebase replaces the User object on token refresh; uid is unchanged.
    h.auth.current = { ...h.auth.current, user: { ...USER_A, displayName: 'Alice Refreshed' } };
    view.rerender(<App />);
    await act(async () => { await Promise.resolve(); });
    await settle();

    expect(screen.getByTestId('edit-overlay')).toBeInTheDocument();
  });
});
