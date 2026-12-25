import { describe, it, expect } from 'vitest';
import { mapAuthError, mapFirestoreError } from './errorHandlers';

describe('mapAuthError', () => {
  it('hides credential enumeration on login', () => {
    expect(mapAuthError({ code: 'auth/user-not-found' }, 'login')).toBe('Invalid email or password.');
    expect(mapAuthError({ code: 'auth/wrong-password' }, 'login')).toBe('Invalid email or password.');
  });

  it('always returns the same reset acknowledgment', () => {
    expect(mapAuthError({ code: 'auth/user-not-found' }, 'reset')).toMatch(/reset link was sent/);
    expect(mapAuthError(null, 'reset')).toMatch(/reset link was sent/);
  });

  it('does not reveal existing accounts during registration', () => {
    expect(mapAuthError({ code: 'auth/email-already-in-use' }, 'register'))
      .toBe(mapAuthError({ code: 'auth/internal-error' }, 'register'));
  });

  it('describes the client password minimum', () => {
    expect(mapAuthError({ code: 'auth/weak-password' }, 'register'))
      .toMatch(/12 characters/);
  });
});

describe('mapFirestoreError', () => {
  it('points a closed-day tap on an unstamped tracker to manual entry', () => {
    expect(mapFirestoreError({ message: 'DAY_CLOSED_NO_SNAPSHOT' })).toMatch(/manual entry in History/);
  });

  it('shows an online-guard message as written', () => {
    const err = Object.assign(new Error('Connect to the internet to add a tracker.'), { code: 'offline' });
    expect(mapFirestoreError(err, 'fallback')).toBe('Connect to the internet to add a tracker.');
  });

  it('maps permission-denied clearly', () => {
    expect(mapFirestoreError({ code: 'permission-denied' })).toMatch(/security rules/);
  });

  it('maps missing profile', () => {
    expect(mapFirestoreError({ message: 'USER_NOT_FOUND' })).toMatch(/Profile not ready/);
  });

  it('maps stale tracker references', () => {
    expect(mapFirestoreError({ message: 'CONFIG_NOT_FOUND' }))
      .toMatch(/tracker no longer exists/i);
  });

  it('maps contention, quota exhaustion and unauthenticated like Android', () => {
    expect(mapFirestoreError({ code: 'aborted' })).toMatch(/conflict was detected/);
    expect(mapFirestoreError({ code: 'resource-exhausted' })).toMatch(/Too many requests/);
    expect(mapFirestoreError({ code: 'unauthenticated' })).toMatch(/Sign-in required/);
  });
});
