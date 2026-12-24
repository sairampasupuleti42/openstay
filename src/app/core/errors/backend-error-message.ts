const fallbackMessage = 'Something went wrong. Please try again.';
const authenticationConfigurationMessage =
  'Account creation and sign-in are temporarily unavailable. Please try again later or contact support.';
const serviceUnavailableMessage =
  "Openstay's services are temporarily unavailable. Please try again shortly.";
const timeoutMessage =
  'The service took too long to respond. Check your connection and try again.';
const networkMessage = 'Check your internet connection and try again.';
const permissionMessage = 'You do not have permission to complete this action.';
const signInMessage = 'Your session has expired. Sign in again and retry.';
const limitedMessage = 'This action is temporarily limited. Please try again later.';

const userFacingFunctionCodes = new Set([
  'aborted',
  'already-exists',
  'failed-precondition',
  'invalid-argument',
  'not-found',
  'out-of-range',
  'resource-exhausted',
]);

function codeOf(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) return '';
  return typeof error.code === 'string' ? error.code : '';
}

function messageOf(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('message' in error)) return '';
  return typeof error.message === 'string' ? error.message.trim() : '';
}

export function backendErrorMessage(error: unknown): string {
  const code = codeOf(error);
  let message = messageOf(error);

  if (message.startsWith('{') && message.endsWith('}')) {
    try {
      const parsed = JSON.parse(message) as Record<string, unknown>;
      if (typeof parsed['error'] === 'string') {
        message = parsed['error'];
      } else if (typeof parsed['message'] === 'string') {
        message = parsed['message'];
      } else if (
        typeof parsed['error'] === 'object' &&
        parsed['error'] !== null &&
        'message' in parsed['error'] &&
        typeof parsed['error'].message === 'string'
      ) {
        message = parsed['error'].message;
      }
    } catch {
      // ignore JSON parse failure
    }
  }

  if (/^Authentication service configuration is incomplete\.?$/i.test(message)) {
    return authenticationConfigurationMessage;
  }
  if ([
    'functions/internal',
    'functions/unavailable',
    'functions/unknown',
    'firestore/unavailable',
    'unavailable',
    'internal',
    'unknown',
  ].includes(code)) {
    return serviceUnavailableMessage;
  }
  if ([
    'functions/deadline-exceeded',
    'firestore/deadline-exceeded',
    'deadline-exceeded',
  ].includes(code)) {
    return timeoutMessage;
  }
  if (/app check/i.test(message)) {
    return 'App verification failed. Refresh the page and try again.';
  }
  if (['functions/unauthenticated', 'unauthenticated'].includes(code)) {
    return signInMessage;
  }
  if (message === 'AUTH_SESSION_EXPIRED') {
    return signInMessage;
  }
  if (message === 'AUTH_ACCOUNT_CHANGED') {
    return 'Your account changed. Please retry the action.';
  }
  if (message === 'NO_SIGNED_IN_USER') {
    return 'Sign in before continuing.';
  }
  if ([
    'functions/permission-denied',
    'firestore/permission-denied',
    'permission-denied',
  ].includes(code) || /missing or insufficient permissions|permission-denied/i.test(message)) {
    return permissionMessage;
  }
  if (['auth/network-request-failed', 'network-request-failed'].includes(code) || /failed to fetch|networkerror|load failed/i.test(message)) {
    return networkMessage;
  }
  if (['auth/too-many-requests', 'too-many-requests'].includes(code)) {
    return 'Too many attempts. Please wait a while and try again.';
  }
  if (code.startsWith('functions/')) {
    const functionCode = code.slice('functions/'.length);
    if (userFacingFunctionCodes.has(functionCode) && message && !message.startsWith('{')) return message;
    if (functionCode === 'resource-exhausted') return limitedMessage;
    return fallbackMessage;
  }
  if (code.startsWith('auth/') || code.startsWith('firestore/')) {
    return fallbackMessage;
  }
  if (code) return fallbackMessage;

  if (error instanceof Error && message) {
    if (/^(internal|unknown|unavailable|deadline[_-]exceeded)$/i.test(message)) {
      return serviceUnavailableMessage;
    }
    if (error instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(message)) {
      return networkMessage;
    }
    if (message.startsWith('{')) {
      return permissionMessage;
    }
    return message;
  }
  return fallbackMessage;
}
