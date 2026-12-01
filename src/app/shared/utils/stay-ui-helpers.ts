export const SCENIC_NATURE_IMAGES = [
  '/assets/images/nature_alpine_valley_1796131847851.jpg',
  '/assets/images/nature_terracotta_coast_1796131849453.jpg',
  '/assets/images/nature_bamboo_forest_1796131847754.jpg',
  '/assets/images/nature_fjord_waterfall_1796131848576.jpg',
  '/assets/images/nature_coastal_cliffs_1796131847109.jpg',
  '/assets/images/hero_alpine_lake_1796131847088.jpg',
] as const;

export function getScenicImageForListing(listingId: string): string {
  const key = listingId.trim() || 'default';
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return SCENIC_NATURE_IMAGES[hash % SCENIC_NATURE_IMAGES.length];
}

function parseIsoDateUtc(value: string): Date | null {
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export function calculateStayNights(startDate: string, endDate: string): number | null {
  const start = parseIsoDateUtc(startDate);
  const end = parseIsoDateUtc(endDate);
  if (!start || !end) {
    return null;
  }
  const diffDays = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  return diffDays > 0 ? diffDays : null;
}

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

export function formatStayDateRange(startDate: string, endDate: string): string {
  const start = parseIsoDateUtc(startDate);
  const end = parseIsoDateUtc(endDate);
  const nights = calculateStayNights(startDate, endDate);
  if (!start || !end || nights === null) {
    return 'Select arrival & checkout dates';
  }
  const nightLabel = nights === 1 ? '1 night' : `${nights} nights`;
  return `${SHORT_DATE_FORMATTER.format(start)} – ${SHORT_DATE_FORMATTER.format(end)} · ${nightLabel}`;
}

const AMENITY_ICON_MAP: Record<string, string> = {
  wifi: 'wifi',
  internet: 'wifi',
  kitchen: 'restaurant',
  cooking: 'restaurant',
  parking: 'local_parking',
  free_parking: 'local_parking',
  workspace: 'laptop_mac',
  desk: 'laptop_mac',
  laundry: 'local_laundry_service',
  washer: 'local_laundry_service',
  heating: 'thermostat',
  air_conditioning: 'ac_unit',
  ac: 'ac_unit',
  pool: 'pool',
  garden: 'yard',
  patio: 'deck',
  breakfast: 'free_breakfast',
  coffee: 'coffee',
  pet_friendly: 'pets',
  pets: 'pets',
  fireplace: 'fireplace',
  bikes: 'pedal_bike',
  mountain_view: 'landscape',
  beach_access: 'beach_access',
};

export function getAmenityIcon(amenity: string): string {
  const normalized = amenity.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return AMENITY_ICON_MAP[normalized] ?? 'check_circle';
}

export function formatDisplayLabel(value: string): string {
  const cleaned = value.trim().replaceAll('_', ' ');
  if (!cleaned) {
    return '';
  }
  if (cleaned.toLowerCase() === 'wifi') {
    return 'Wi-Fi';
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export interface HomeExploreQueryInput {
  destination: string;
  accommodationType: string;
  minimumGuests: number;
}

export function buildHomeExploreQueryParams(
  input: HomeExploreQueryInput,
): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  const destination = input.destination.trim();
  if (destination) {
    params['destination'] = destination;
  }
  if (input.accommodationType) {
    params['accommodationType'] = input.accommodationType;
  }
  if (Number.isInteger(input.minimumGuests) && input.minimumGuests > 0) {
    params['minimumGuests'] = input.minimumGuests;
  }
  return params;
}

export interface RequestProgressInput {
  hasListing: boolean;
  startDate: string;
  endDate: string;
  guestCount: number;
  introductoryMessage: string;
  requestId: string;
}

export function getRequestProgressStep(input: RequestProgressInput): 1 | 2 | 3 | 4 {
  if (input.requestId.trim()) {
    return 4;
  }
  if (!input.hasListing) {
    return 1;
  }
  const hasValidDates = calculateStayNights(input.startDate, input.endDate) !== null;
  const hasValidGuests = Number.isInteger(input.guestCount) && input.guestCount >= 1;
  if (hasValidDates && hasValidGuests) {
    return 3;
  }
  return 2;
}
