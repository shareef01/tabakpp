// Interactive demo stub for portfolio preview & screenshot builds.
// Keeps state in memory so Settings updates (accent, density, economics, name)
// and exports work cleanly without touching Firebase.
export const MAX_TRACKERS = 8;

const listeners = new Set();
let demoProfilePatch = {};

export const subscribeDemoProfilePatch = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const getDemoProfilePatch = () => demoProfilePatch;

const asyncNoop = () => Promise.resolve();
const unsubscribe = () => () => {};
const SUBSCRIBERS = new Set([
  'subscribeToConfigs', 'subscribeToLogs', 'subscribeToDay', 'subscribeToDays', 'subscribeToProfileExtra',
]);

export const RegistryService = new Proxy({}, {
  get(_target, prop) {
    if (prop === 'MAX_TRACKERS') return MAX_TRACKERS;
    if (SUBSCRIBERS.has(prop)) return unsubscribe;
    if (prop === 'fetchOlderLogs') return () => Promise.resolve({ items: [], hasMore: false, nextCursor: null, nextCursorDocId: null });
    if (prop === 'fetchOlderDays') return () => Promise.resolve({ items: [], hasMore: false, nextCursor: null });
    if (prop === 'updateProfileSettings') {
      return (_uid, patch) => {
        demoProfilePatch = { ...demoProfilePatch, ...patch };
        listeners.forEach((fn) => fn(demoProfilePatch));
        return Promise.resolve();
      };
    }
    if (prop === 'readCompleteExportSnapshot') {
      return () => Promise.resolve({
        generatedAt: new Date().toISOString(),
        profile: { name: 'Alex Rendine', accent: '#FF5F5F', ...demoProfilePatch },
        profileMeta: null,
        configs: [],
        days: [],
        logs: [],
        consistency: { stable: true },
      });
    }
    return asyncNoop;
  },
});
