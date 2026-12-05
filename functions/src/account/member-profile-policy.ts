import {
  PublicTextScreeningResult,
  screenPublicText,
} from '../hosting/public-text-screening.js';

const publicTextFields = [
  'displayName',
  'username',
  'bio',
  'country',
  'city',
  'languages',
  'interests',
] as const;

export function screenMemberProfileText(
  profile: Record<string, unknown>,
): PublicTextScreeningResult {
  let uncertain = false;
  for (const field of publicTextFields) {
    const value = profile[field];
    const values = typeof value === 'string'
      ? [value]
      : Array.isArray(value) ? value : [];
    for (const text of values) {
      if (typeof text !== 'string') continue;
      const result = screenPublicText(text);
      if (result === 'clear-sensitive-information') return result;
      if (result === 'uncertain-match') uncertain = true;
    }
  }
  return uncertain ? 'uncertain-match' : 'safe';
}
