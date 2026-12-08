export const LOGO_EXTRACTED_COLORS = {
  wordmarkLime: '#91c10b',
  wordmarkLimeHover: '#7ea809',
  softPistachio: '#b7d97a',
  oliveLeaf: '#7b942e',
  paleMeadow: '#e3f2ca',
  deepHouseInk: '#233004',
} as const;

export const OPENSTAY_LIGHT_PALETTE = {
  forest: '#3d580d',
  forestDark: '#233004',
  leaf: '#68851d',
  lime: '#b7d97a',
  accent: '#91c10b',
  accentHover: '#7ea809',
  inkOnAccent: '#1d2807',
  sage: '#e3f2ca',
  cream: '#f4f8eb',
  warmWhite: '#fcfdf8',
  charcoal: '#1d2807',
  muted: '#4b5a2f',
  surface: '#ffffff',
  textAccent: '#3d580d',
} as const;

export const OPENSTAY_DARK_PALETTE = {
  forest: '#4d6f12',
  forestDark: '#3d580d',
  leaf: '#86ad2c',
  lime: '#c4e672',
  accent: '#a5d618',
  accentHover: '#91c10b',
  inkOnAccent: '#172103',
  sage: '#25330c',
  cream: '#151d08',
  warmWhite: '#0e1405',
  charcoal: '#eff4e4',
  muted: '#a9b88c',
  surface: '#18210a',
  textAccent: '#b7d97a',
} as const;

function srgbChannelLuminance(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const normalized = hex.replace('#', '').trim();
  if (!/^[0-9a-f]{6}$/i.test(normalized)) {
    throw new Error(`Invalid 6-digit hex color: ${hex}`);
  }
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  return (
    0.2126 * srgbChannelLuminance(r) +
    0.7152 * srgbChannelLuminance(g) +
    0.0722 * srgbChannelLuminance(b)
  );
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
