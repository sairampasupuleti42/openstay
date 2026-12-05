export interface CuratedStayPlanner {
  readonly id: string;
  readonly category: string;
  readonly title: string;
  readonly destination: string;
  readonly durationLabel: string;
  readonly rating: string;
  readonly hostSummary: string;
  readonly imageUrl: string;
  readonly imageAlt: string;
}

export interface DestinationGalleryPhoto {
  readonly id: string;
  readonly title: string;
  readonly location: string;
  readonly credit: string;
  readonly caption: string;
  readonly imageUrl: string;
  readonly imageAlt: string;
}

export interface TravelerExperience {
  readonly id: string;
  readonly quote: string;
  readonly name: string;
  readonly role: string;
  readonly initials: string;
  readonly stayLocation: string;
  readonly rating: number;
}

export const HERO_BANNER_IMAGE = {
  url: '/assets/images/hero_alpine_lake_1796131847088.jpg',
  alt: 'Tranquil alpine lake at golden hour reflecting steep emerald forest mountains and timber lakeside cottages',
  caption: 'Aurland Fjord Sanctuary · Western Norway',
} as const;

export const DESTINATION_SUGGESTIONS: readonly string[] = [
  'Lisbon',
  'Kyoto',
  'Dolomites',
  'Azores',
];

export const CURATED_STAY_PLANNERS: readonly CuratedStayPlanner[] = [
  {
    id: 'dolomites-alpine',
    category: 'Local Host Stay',
    title: 'Dolomites Meadow Refuge',
    destination: 'Dolomites',
    durationLabel: '5 Days Stay',
    rating: '4.9',
    hostSummary: 'Mountain trails & hearth dinners with Marco',
    imageUrl: '/assets/images/nature_alpine_valley_1796131847851.jpg',
    imageAlt: 'Winding footpath through alpine wildflower meadows beneath sunlit Dolomites limestone peaks',
  },
  {
    id: 'kyoto-bamboo',
    category: 'Cultural Exchange',
    title: 'Arashiyama Moss Pavilion',
    destination: 'Kyoto',
    durationLabel: '4 Days Stay',
    rating: '5.0',
    hostSummary: 'Morning tea ceremony & bamboo walks with Haruka',
    imageUrl: '/assets/images/nature_bamboo_forest_1796131847754.jpg',
    imageAlt: 'Sunlit Kyoto bamboo forest pathway with mossy stones leading to a quiet wooden pavilion',
  },
  {
    id: 'mediterranean-coast',
    category: 'Coastal Sanctuary',
    title: 'Amalfi Olive Terrace',
    destination: 'Lisbon',
    durationLabel: '6 Days Stay',
    rating: '4.9',
    hostSummary: 'Stone stairways, olive groves & sea views',
    imageUrl: '/assets/images/nature_terracotta_coast_1796131849453.jpg',
    imageAlt: 'Terraced Mediterranean hillside village with olive trees and terracotta roofs overlooking azure ocean waves',
  },
  {
    id: 'azores-waterfall',
    category: 'Wilderness Retreat',
    title: 'Basalt Canyon Waterfall',
    destination: 'Azores',
    durationLabel: '7 Days Stay',
    rating: '4.8',
    hostSummary: 'Volcanic hot springs & fern valleys with Sofia',
    imageUrl: '/assets/images/nature_fjord_waterfall_1796131848576.jpg',
    imageAlt: 'Crystal waterfall cascading over emerald moss-covered volcanic basalt cliffs in a misty canyon',
  },
];

export const DESTINATION_GALLERY_PHOTOS: readonly DestinationGalleryPhoto[] = [
  {
    id: 'gallery-coastal-cliffs',
    title: 'Golden Sunset Cliffs',
    location: 'Algarve & Jurassic Coast',
    credit: 'Shared by Host Clara M.',
    caption: 'Evening walks along limestone sea cliffs glowing in late afternoon sun.',
    imageUrl: '/assets/images/nature_coastal_cliffs_1796131847109.jpg',
    imageAlt: 'Dramatic pale limestone coastal cliffs curving into turquoise sea water at golden sunset',
  },
  {
    id: 'gallery-bamboo-sanctuary',
    title: 'Sunbeams Through Bamboo',
    location: 'Arashiyama, Kyoto',
    credit: 'Shared by Traveler Kenji T.',
    caption: 'Early morning quiet along mossy stepping stones before the city wakes.',
    imageUrl: '/assets/images/nature_bamboo_forest_1796131847754.jpg',
    imageAlt: 'Golden morning light streaming through tall green bamboo stalks beside a wooden pavilion',
  },
  {
    id: 'gallery-dolomites-trail',
    title: 'High Meadow Ridge',
    location: 'South Tyrol, Dolomites',
    credit: 'Shared by Host Elena R.',
    caption: 'Wildflower ridgelines twenty minutes behind our family timber farmhouse.',
    imageUrl: '/assets/images/nature_alpine_valley_1796131847851.jpg',
    imageAlt: 'Wildflower alpine valley trail leading toward jagged sunlit Dolomites mountain spires',
  },
  {
    id: 'gallery-fjord-cascade',
    title: 'Emerald Basalt Falls',
    location: 'Flores Island, Azores',
    credit: 'Shared by Traveler David L.',
    caption: 'Misty canyon waterfalls fed by highland springs after summer rain.',
    imageUrl: '/assets/images/nature_fjord_waterfall_1796131848576.jpg',
    imageAlt: 'Silky twin waterfalls plunging down mossy dark basalt canyon walls into turquoise stream',
  },
  {
    id: 'gallery-terracotta-steps',
    title: 'Hillside Olive Steps',
    location: 'Ravello & Lisbon Coast',
    credit: 'Shared by Host Sofia V.',
    caption: 'Stepping down weathered limestone stairs from the vineyard garden to the harbor.',
    imageUrl: '/assets/images/nature_terracotta_coast_1796131849453.jpg',
    imageAlt: 'Sun-drenched coastal stone staircase surrounded by bougainvillea and terracotta rooftops overlooking the sea',
  },
  {
    id: 'gallery-nordic-fjord',
    title: 'Mirror Fjord Morning',
    location: 'Aurland, Norway',
    credit: 'Shared by Host Henrik S.',
    caption: 'Low mist drifting over still fjord waters beside centuries-old wooden boathouses.',
    imageUrl: '/assets/images/hero_alpine_lake_1796131847088.jpg',
    imageAlt: 'Mirror reflection of forested fjord mountains and coastal village houses at dawn',
  },
];

export const TRAVELER_EXPERIENCES: readonly TravelerExperience[] = [
  {
    id: 'exp-1',
    quote:
      'Staying in the Dolomites felt nothing like booking a hotel. Before sunrise, our host Marco packed fresh focaccia and led us up a quiet wildflower ridge only locals knew.',
    name: 'Amara Okafor',
    role: 'Environmental Architect · Stayed 5 nights',
    initials: 'AO',
    stayLocation: 'Dolomites, Italy',
    rating: 5,
  },
  {
    id: 'exp-2',
    quote:
      'Haruka welcomed me into her hillside wooden home beside the bamboo grove. Sharing roasted green tea while listening to the morning rain made Kyoto unforgettable.',
    name: 'Lucas Lindqvist',
    role: 'Documentary Photographer · Stayed 4 nights',
    initials: 'LL',
    stayLocation: 'Kyoto, Japan',
    rating: 5,
  },
  {
    id: 'exp-3',
    quote:
      'We traded stories over grilled sardines on a stone terrace overlooking the Atlantic. Openstay turned a quick coastal stop into friendships we still write to monthly.',
    name: 'Priya Nair',
    role: 'Botanical Illustrator · Stayed 6 nights',
    initials: 'PN',
    stayLocation: 'Lisbon Coast, Portugal',
    rating: 5,
  },
  {
    id: 'exp-4',
    quote:
      'From mossy volcanic waterfalls to homemade bread waiting in the kitchen, hosting and staying through Openstay brought genuine calm back to how I travel.',
    name: 'Mateo Alvarez',
    role: 'Marine Biologist · Stayed 7 nights',
    initials: 'MA',
    stayLocation: 'Flores Island, Azores',
    rating: 5,
  },
];

export function wrapCarouselIndex(current: number, delta: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return ((current + delta) % total + total) % total;
}

export function getVisibleWindow<T>(items: readonly T[], startIndex: number, count: number): T[] {
  if (items.length === 0 || count <= 0) {
    return [];
  }
  const safeCount = Math.min(count, items.length);
  const result: T[] = [];
  for (let i = 0; i < safeCount; i++) {
    result.push(items[(startIndex + i) % items.length]);
  }
  return result;
}
