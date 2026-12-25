/**
 * TABAK++ Error Management
 */

/**
 * Map Firebase Auth errors to generic, non-enumerating copy.
 * @param {unknown} err
 * @param {'login'|'register'|'reset'|'delete'} [context='login']
 */
export const mapAuthError = (err, context = 'login') => {
  const code = err?.code || '';
  if (context === 'reset') {
    return 'If an account exists for that email, a reset link was sent.';
  }
  if (context === 'delete') {
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'Deletion cancelled.';
    }
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      return 'Incorrect password or Google confirmation failed.';
    }
    if (code === 'auth/requires-recent-login') {
      return 'Please sign in again, then retry deletion.';
    }
    return 'Could not delete account. Try again.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-email'
  ) {
    return 'Invalid email or password.';
  }
  if (code === 'auth/weak-password') {
    return 'Use a password with at least 12 characters.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Try again later.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error. Check your connection.';
  }
  return context === 'register' ? 'Could not create account.' : 'Sign-in failed. Try again.';
};

/**
 * Map Firestore / registry write failures to short UI copy.
 * @param {unknown} err
 * @param {string} [fallback='Could not save. Try again.']
 */
export const mapFirestoreError = (err, fallback = 'Could not save. Try again.') => {
  const code = err?.code || '';
  const msg = err?.message || '';
  // Raised by our own online guards; the message is already user-facing.
  if (code === 'offline' && msg) return msg;
  if (code === 'permission-denied' || msg.includes('PERMISSION_DENIED')) {
    return 'Save blocked by security rules. Refresh and try again.';
  }
  if (msg === 'USER_NOT_FOUND') {
    return 'Profile not ready yet. Refresh and try again.';
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return 'Network error. Check your connection.';
  }
  // Android parity (RegistryErrorMapper): surface contention and quota
  // exhaustion as actionable copy instead of the generic fallback.
  if (code === 'aborted' || msg.includes('ABORTED')) {
    return 'A conflict was detected. Slow down and try again.';
  }
  if (code === 'resource-exhausted' || msg.includes('RESOURCE_EXHAUSTED')) {
    return 'Too many requests. Slow down and try again.';
  }
  if (code === 'unauthenticated' || msg.includes('UNAUTHENTICATED')) {
    return 'Sign-in required. Refresh and try again.';
  }
  if (msg === 'NOTHING_TO_ARCHIVE') return 'Nothing to archive yet.';
  if (msg === 'DAY_CLOSED') return 'That day is already closed. Edit it in History instead.';
  if (msg === 'DAY_CLOSED_NO_SNAPSHOT') return 'This day is closed and this tracker was not used on it. Add it with a manual entry in History.';
  if (msg === 'HISTORICAL_PRICE_UNAVAILABLE') return 'This older record has no reliable historical price. Its stored totals were preserved; changing its amounts is unavailable.';
  if (msg === 'TRACKER_LIMIT') return 'A tracking day supports up to 8 trackers. Remove an unused tracker before adding another.';
  if (msg === 'INVALID_COUNT') return 'Counts must be whole numbers between 0 and 10000.';
  if (msg === 'FUTURE_DATE') return 'Pick today or an earlier date.';
  if (msg === 'INVALID_DATE') return 'That date does not exist. Check the day and month.';
  if (msg === 'INVALID_TRACKER' || msg === 'CONFIG_NOT_FOUND') return 'That tracker no longer exists. Refresh and try again.';
  return fallback;
};
