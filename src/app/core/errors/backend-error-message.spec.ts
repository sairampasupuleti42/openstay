import { describe, expect, it } from 'vitest';
import { backendErrorMessage } from './backend-error-message';

describe('backendErrorMessage', () => {
  it('replaces internal and unavailable backend details with a safe service message', () => {
    expect(backendErrorMessage({
      code: 'functions/internal',
      message: 'INTERNAL: Firestore transaction stack trace',
    })).toBe("Openstay's services are temporarily unavailable. Please try again shortly.");
    expect(backendErrorMessage({
      code: 'firestore/unavailable',
      message: 'Connection details',
    })).toBe("Openstay's services are temporarily unavailable. Please try again shortly.");
  });

  it('uses actionable messages for timeouts, expired sessions and permission errors', () => {
    expect(backendErrorMessage({ code: 'functions/deadline-exceeded' }))
      .toContain('too long to respond');
    expect(backendErrorMessage({ code: 'functions/unauthenticated' }))
      .toContain('Sign in again');
    expect(backendErrorMessage(new Error('AUTH_SESSION_EXPIRED')))
      .toContain('Sign in again');
    expect(backendErrorMessage({ code: 'firestore/permission-denied', message: 'rules details' }))
      .toBe('You do not have permission to complete this action.');
  });

  it('does not classify App Check, permission or network failures as expired authentication', () => {
    expect(backendErrorMessage({
      code: 'functions/unauthenticated',
      message: 'App Check token is invalid.',
    })).toBe('App verification failed. Refresh the page and try again.');
    expect(backendErrorMessage({
      code: 'functions/permission-denied',
      message: 'Sign in is not allowed for this operation.',
    })).toBe('You do not have permission to complete this action.');
    expect(backendErrorMessage({ code: 'auth/network-request-failed' }))
      .toBe('Check your internet connection and try again.');
  });

  it('preserves expected user-facing callable errors and safe local errors', () => {
    expect(backendErrorMessage({
      code: 'functions/resource-exhausted',
      message: 'You have reached the report limit. Please try again later.',
    })).toBe('You have reached the report limit. Please try again later.');
    expect(backendErrorMessage({
      code: 'functions/failed-precondition',
      message: 'This stay cannot be cancelled.',
    })).toBe('This stay cannot be cancelled.');
    expect(backendErrorMessage(new Error('The saved listing is invalid.')))
      .toBe('The saved listing is invalid.');
  });

  it('shows an actionable message for incomplete authentication config in callable errors', () => {
    expect(backendErrorMessage({
      code: 'functions/failed-precondition',
      message: 'Authentication service configuration is incomplete.',
    })).toBe(
      'Account creation and sign-in are temporarily unavailable. Please try again later or contact support.',
    );
    expect(backendErrorMessage({
      code: 'functions/failed-precondition',
      message: JSON.stringify({
        error: {
          message: 'Authentication service configuration is incomplete.',
          status: 'FAILED_PRECONDITION',
        },
        message: 'Authentication service configuration is incomplete.',
        status: 'FAILED_PRECONDITION',
      }),
    })).toBe(
      'Account creation and sign-in are temporarily unavailable. Please try again later or contact support.',
    );
  });

  it('preserves recoverable Google sign-in replay guidance from the callable', () => {
    const message = 'This Google sign-in has already been used. Try signing in again; contact support if it continues.';
    expect(backendErrorMessage({ code: 'functions/already-exists', message })).toBe(message);
  });

  it('provides a safe fallback for unknown coded errors and network failures', () => {
    expect(backendErrorMessage({
      code: 'functions/unknown-code',
      message: 'Sensitive backend detail',
    })).toBe('Something went wrong. Please try again.');
    expect(backendErrorMessage(new TypeError('Failed to fetch')))
      .toBe('Check your internet connection and try again.');
  });
});
