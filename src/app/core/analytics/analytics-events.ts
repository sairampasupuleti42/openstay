export type AuthMethod = 'password' | 'google';
export type PwaInstallSurface = 'desktop_banner' | 'nav_menu' | 'unknown';
export type PwaInstallOutcome = 'accepted' | 'dismissed' | 'unavailable' | 'error';

export type AnalyticsParamValue = string | number | boolean;

export interface AnalyticsEventPayloadMap {
  sign_up_success: { method: AuthMethod };
  sign_in_success: { method: AuthMethod };
  pwa_install_click: { surface: PwaInstallSurface; eligible: boolean };
  pwa_install_outcome: { surface: PwaInstallSurface; outcome: PwaInstallOutcome };
  pwa_install_dismiss: { surface: PwaInstallSurface };
  pwa_installed: Record<string, never>;
  password_reset_requested: Record<string, never>;
  onboarding_completed: Record<string, never>;
  host_profile_created: Record<string, never>;
  stay_request_submitted: Record<string, never>;
}

export type AnalyticsEventName = keyof AnalyticsEventPayloadMap;

export interface SanitizedAnalyticsEvent<K extends AnalyticsEventName = AnalyticsEventName> {
  name: K;
  params: Record<string, AnalyticsParamValue>;
}

const VALID_PARAM_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_STRING_PARAM_LENGTH = 100;
const BLOCKED_PII_KEY_FRAGMENTS = [
  'email',
  'mail',
  'uid',
  'userid',
  'user_id',
  'displayname',
  'display_name',
  'username',
  'phone',
  'token',
  'password',
  'secret',
  'address',
  'message',
  'bio',
  'name',
] as const;
const EMAIL_VALUE_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isBlockedPiiKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  return BLOCKED_PII_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function sanitizeParamValue(value: unknown): AnalyticsParamValue | undefined {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || EMAIL_VALUE_PATTERN.test(trimmed)) {
      return undefined;
    }
    return trimmed.slice(0, MAX_STRING_PARAM_LENGTH);
  }
  return undefined;
}

export function sanitizeAnalyticsParams(
  params?: Record<string, unknown>,
): Record<string, AnalyticsParamValue> {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    return {};
  }

  const sanitized: Record<string, AnalyticsParamValue> = {};
  for (const [rawKey, rawValue] of Object.entries(params)) {
    const key = rawKey.trim().toLowerCase();
    if (!VALID_PARAM_KEY.test(key) || isBlockedPiiKey(key)) {
      continue;
    }
    const cleanValue = sanitizeParamValue(rawValue);
    if (cleanValue !== undefined) {
      sanitized[key] = cleanValue;
    }
  }
  return sanitized;
}

export function buildAnalyticsEvent<K extends AnalyticsEventName>(
  name: K,
  params?: AnalyticsEventPayloadMap[K],
): SanitizedAnalyticsEvent<K> {
  return {
    name,
    params: sanitizeAnalyticsParams(params as Record<string, unknown> | undefined),
  };
}
