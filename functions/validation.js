/**
 * Input validation for the trusted financial callables.
 *
 * The Admin SDK bypasses Firestore rules, so every bound the rules enforce on a
 * direct client write (date shape, id charset, count range, map size) has to be
 * re-enforced here — otherwise the "trusted" boundary is looser than the
 * untrusted one it replaces.
 */
import { HttpsError } from 'firebase-functions/v2/https';

export const DEFAULT_DAY_START_HOUR = 6;
export const MAX_COUNT = 10000;            // rules: validCountValue
export const MAX_DAY_TRACKERS = 25;        // rules: validDayCountMap
export const MAX_HISTORICAL_TRACKERS = 50; // rules: validCountMap

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// The furthest ahead any timezone's calendar date can be from UTC (UTC+14).
const MAX_ZONE_LEAD_MS = 14 * 60 * 60 * 1000;

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-31). */
export const isCalendarDate = (v) => {
  if (typeof v !== 'string') return false;
  const m = DATE_PATTERN.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
};

/**
 * A tracking date that is not in the future for ANY timezone. The server does
 * not know the user's zone, so this is the tightest bound it can enforce
 * without rejecting a legitimate "today" east of UTC.
 */
export const requireTrackingDate = (v, now = new Date()) => {
  if (!isCalendarDate(v)) throw new HttpsError('invalid-argument', 'INVALID_DATE');
  const latest = new Date(now.getTime() + MAX_ZONE_LEAD_MS).toISOString().slice(0, 10);
  if (v > latest) throw new HttpsError('invalid-argument', 'FUTURE_DATE');
  return v;
};

/**
 * A manual backfill may target the user's current tracking day or an earlier
 * one — never a future day (DOM-06). `requireTrackingDate`'s UTC+14 bound is too
 * loose: for a user in UTC-5 it admits dates up to two days ahead of their
 * tracking day, which would create future consumption and revive streaks.
 * Clients already enforce `isBackfillDateAllowed`; the trusted boundary must
 * too, against the server-resolved tracking date.
 */
export const requireBackfillDate = (date, currentTrackingDate) => {
  if (date > currentTrackingDate) throw new HttpsError('failed-precondition', 'FUTURE_DATE');
  return date;
};

/**
 * A Firestore document id safe to use as a single path segment. A `/` would
 * otherwise address a nested document the rules never validated.
 */
export const requireId = (v, code, maxLen = 128) => {
  if (typeof v !== 'string' || v.length === 0 || v.length > maxLen || !ID_PATTERN.test(v)) {
    throw new HttpsError('invalid-argument', code);
  }
  return v;
};

const validCount = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_COUNT;

/**
 * Validate a counts map. Keys must be tracker ids (rules' validCountKey) and
 * values whole numbers within the rules' bounds; anything else is rejected
 * rather than silently dropped, so a malformed client fails loudly.
 */
const sanitize = (counts, { keepZero, maxEntries }) => {
  if (counts == null) return {};
  if (typeof counts !== 'object' || Array.isArray(counts)) {
    throw new HttpsError('invalid-argument', 'INVALID_COUNTS');
  }
  const out = {};
  for (const [id, v] of Object.entries(counts)) {
    if (!ID_PATTERN.test(id) || id.length > 64) throw new HttpsError('invalid-argument', 'INVALID_TRACKER_ID');
    const n = Number(v);
    if (!validCount(n)) throw new HttpsError('invalid-argument', 'INVALID_COUNT');
    if (n > 0 || keepZero) out[id] = n;
  }
  if (Object.keys(out).length > maxEntries) throw new HttpsError('invalid-argument', 'TOO_MANY_TRACKERS');
  return out;
};

/** Manual-log counts: zero entries are dropped. */
export const sanitizeCounts = (counts) =>
  sanitize(counts, { keepZero: false, maxEntries: MAX_DAY_TRACKERS });

/** Historical-day edit counts: a zero clears that tracker's counter, so keep it. */
export const sanitizeHistoricalCounts = (counts) =>
  sanitize(counts, { keepZero: true, maxEntries: MAX_HISTORICAL_TRACKERS });

/** How recently the caller must have signed in for a destructive operation. */
export const RECENT_LOGIN_MAX_AGE_SEC = 5 * 60;

/**
 * Require that the ID token comes from a sign-in (or reauthentication) within
 * the last few minutes — the server-side twin of the client's reauth step, so a
 * leaked hour-long ID token alone cannot wipe an account.
 */
export const requireRecentLogin = (token, nowSec = Math.floor(Date.now() / 1000)) => {
  const authTime = Number(token?.auth_time);
  if (!Number.isFinite(authTime) || nowSec - authTime > RECENT_LOGIN_MAX_AGE_SEC) {
    throw new HttpsError('unauthenticated', 'RECENT_LOGIN_REQUIRED');
  }
};

// The westernmost zone in use (UTC-12); MAX_ZONE_LEAD_MS is the easternmost.
const MAX_ZONE_LAG_MS = 12 * 60 * 60 * 1000;

/** The tracking date for wall-clock `ms` (already shifted into a zone), day-start aware. */
const trackingDateAt = (ms, dayStartHour) =>
  new Date(ms - dayStartHour * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Validates whether a string is a recognized IANA timezone identifier. */
export const isValidIanaTimeZone = (tz) => {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Extracts local year, month, day, and hour for a given date in an IANA timezone. */
export const getZonedDateTimeParts = (date, timeZone) => {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const map = {};
  for (const { type, value } of parts) {
    map[type] = value;
  }
  return {
    year: parseInt(map.year, 10),
    month: parseInt(map.month, 10),
    day: parseInt(map.day, 10),
    hour: parseInt(map.hour, 10) % 24,
    minute: parseInt(map.minute, 10),
    second: parseInt(map.second, 10),
  };
};

/**
 * Derives the calendar tracking date for a given instant in a validated timezone,
 * applying the dayStartHour boundary (hours < dayStartHour roll back to previous day).
 */
export const computeTrackingDateForZone = (now, timeZone, dayStartHour = DEFAULT_DAY_START_HOUR) => {
  const start = resolveDayStartHour(dayStartHour);
  const parts = getZonedDateTimeParts(now, timeZone);
  let { year, month, day, hour } = parts;
  if (hour < start) {
    const d = new Date(Date.UTC(year, month - 1, day));
    d.setUTCDate(d.getUTCDate() - 1);
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
    day = d.getUTCDate();
  }
  const yStr = String(year).padStart(4, '0');
  const mStr = String(month).padStart(2, '0');
  const dStr = String(day).padStart(2, '0');
  return `${yStr}-${mStr}-${dStr}`;
};

/**
 * The user's CURRENT tracking date. The server has no timezone for the user,
 * so the client sends the date its device computes (same day-start rule both
 * apps use); the server accepts it only if it is the current tracking date
 * somewhere on Earth right now (UTC-12 … UTC+14). A client that omits it (an
 * older build) gets the previous behaviour: the date evaluated in UTC.
 *
 * Bounding is all the server can do — a stored profile timezone would allow
 * the same window, since any valid zone could be chosen.
 */
export const resolveCurrentTrackingDate = (claimed, dayStartHour, now = new Date()) => {
  const start = resolveDayStartHour(dayStartHour);
  const t = now.getTime();
  if (claimed == null) return trackingDateAt(t, start);
  if (!isCalendarDate(claimed)) throw new HttpsError('invalid-argument', 'INVALID_CURRENT_TRACKING_DATE');
  const earliest = trackingDateAt(t - MAX_ZONE_LAG_MS, start);
  const latest = trackingDateAt(t + MAX_ZONE_LEAD_MS, start);
  if (claimed < earliest || claimed > latest) {
    throw new HttpsError('invalid-argument', 'IMPLAUSIBLE_CURRENT_TRACKING_DATE');
  }
  return claimed;
};

/**
 * Trustworthy server-side resolution of the user's current tracking date:
 * 1. If stored profile timezone is a valid IANA zone, use it with server time.
 * 2. If profile timezone is missing/invalid, but request provides a valid IANA zone,
 *    use it and flag for persistence.
 * 3. Fallback: if client claimed date is plausible on Earth (UTC-12..UTC+14), accept it.
 * 4. Otherwise, fall back to server UTC time.
 */
export const resolveUserTrackingDate = ({
  now = new Date(),
  profileTimeZone,
  requestTimeZone,
  claimedDate,
  dayStartHour,
} = {}) => {
  const start = resolveDayStartHour(dayStartHour);

  // If a claimed date is supplied, it MUST be valid and plausible somewhere on Earth
  if (claimedDate != null) {
    resolveCurrentTrackingDate(claimedDate, start, now);
  }

  if (isValidIanaTimeZone(profileTimeZone)) {
    return {
      trackingDate: computeTrackingDateForZone(now, profileTimeZone, start),
      timeZone: profileTimeZone,
      shouldPersist: false,
    };
  }

  if (isValidIanaTimeZone(requestTimeZone)) {
    return {
      trackingDate: computeTrackingDateForZone(now, requestTimeZone, start),
      timeZone: requestTimeZone,
      shouldPersist: true,
    };
  }

  if (claimedDate != null) {
    return {
      trackingDate: claimedDate,
      timeZone: null,
      shouldPersist: false,
    };
  }

  return {
    trackingDate: computeTrackingDateForZone(now, 'UTC', start),
    timeZone: 'UTC',
    shouldPersist: false,
  };
};

/**
 * How long after a day-start boundary a counter tap may still land on the
 * tracking date that just ended — a tap sent at 05:59:59 can reach the server
 * after 06:00 without being rejected.
 */
export const COUNTER_GRACE_MS = 5 * 60 * 1000;

/**
 * Counter taps stamp the LIVE tracker config as the day's dated snapshot,
 * which is only true for the current tracking date. Any other date would
 * record today's price/target as historical fact and open a day that nothing
 * closes. `graceTrackingDate` (the date COUNTER_GRACE_MS ago, or null when the
 * server has no zone to evaluate it in) admits a tap that raced the boundary.
 * Late corrections to a past day go through HISTORICAL_DAY_UPDATE.
 */
export const counterGraceTrackingDate = (now, timeZone, dayStartHour) =>
  (timeZone ? computeTrackingDateForZone(new Date(now.getTime() - COUNTER_GRACE_MS), timeZone, dayStartHour) : null);

export const requireCounterDate = (date, currentTrackingDate, graceTrackingDate = null) => {
  if (date === currentTrackingDate || (graceTrackingDate != null && date === graceTrackingDate)) return date;
  throw new HttpsError('failed-precondition', 'COUNTER_MUST_TARGET_CURRENT_DATE');
};

/**
 * Per-user ceilings for applied trusted operations. App Check is not used, so
 * without these any signed-in account could mint unbounded receipts (one
 * Firestore write each) with fresh operationIds. Far above human use: a fast
 * tapper manages ~2 taps/s, and a day of real tracking is well under 1000 ops.
 */
export const RATE_LIMITS = [
  { key: 'minute', windowMs: 60 * 1000, max: 120 },
  { key: 'day', windowMs: 24 * 60 * 60 * 1000, max: 5000 },
];

/**
 * Fixed-window counters: returns the next state, or throws resource-exhausted
 * when any window is full. `state` is the stored limiter document (or null).
 */
export const consumeRateLimit = (state, nowMs, limits = RATE_LIMITS) => {
  const next = {};
  for (const { key, windowMs, max } of limits) {
    const cur = state?.[key];
    const start = Number(cur?.windowStart);
    const fresh = !Number.isFinite(start) || nowMs < start || nowMs - start >= windowMs;
    const count = fresh ? 0 : Number(cur?.count) || 0;
    if (count >= max) throw new HttpsError('resource-exhausted', 'RATE_LIMITED');
    next[key] = { windowStart: fresh ? nowMs : start, count: count + 1 };
  }
  return next;
};

/** The profile's day-start hour; 0 (midnight) is a valid setting, not "unset". */
export const resolveDayStartHour = (v) => {
  const n = Number(v);
  return v == null || !Number.isInteger(n) || n < 0 || n > 23 ? DEFAULT_DAY_START_HOUR : n;
};
