import { REGIONS, VIBES, type Daypart, type Region, type Vibe } from "./types";

export type DiscoverSort = "top" | "new";
export type DiscoverFilters = { area: Region[]; vibe: Vibe[]; budget: 20 | null; time: Exclude<Daypart, "other"> | null };
export type DiscoverMetadata = { regions: Region[]; vibes: Vibe[]; budget_max: number | null; daypart: Daypart };

const times = ["daytime", "evening"] as const;
export const noFilters: DiscoverFilters = { area: [], vibe: [], budget: null, time: null };

function selections<T extends string>(value: string | string[] | undefined, options: readonly T[]) {
  const values = (Array.isArray(value) ? value : [value ?? ""]).flatMap(part => part.split(","));
  return options.filter(option => values.includes(option));
}

export function readDiscoverFilters(params: Record<string, string | string[] | undefined>): DiscoverFilters {
  return {
    area: selections(params.area, REGIONS),
    vibe: selections(params.vibe, VIBES),
    budget: params.budget === "20" ? 20 : null,
    time: times.find(time => time === params.time) ?? null,
  };
}

export function activeFilterCount(filters: DiscoverFilters) {
  return filters.area.length + filters.vibe.length + Number(filters.budget !== null) + Number(filters.time !== null);
}

export function discoverHref(sort: DiscoverSort, filters: DiscoverFilters = noFilters) {
  const params = new URLSearchParams();
  if (filters.area.length) params.set("area", filters.area.join(","));
  if (filters.vibe.length) params.set("vibe", filters.vibe.join(","));
  if (filters.budget) params.set("budget", String(filters.budget));
  if (filters.time) params.set("time", filters.time);
  params.set("sort", sort);
  return `/?${params}#discover`;
}

export function filterDiscoverJourneys<T extends DiscoverMetadata>(journeys: T[], filters: DiscoverFilters) {
  const facets = {
    area: Object.fromEntries(REGIONS.map(value => [value, 0])) as Record<Region, number>,
    vibe: Object.fromEntries(VIBES.map(value => [value, 0])) as Record<Vibe, number>,
    budget: { any: 0, under20: 0 },
    time: { any: 0, daytime: 0, evening: 0 },
  };
  const matching: T[] = [];
  for (const journey of journeys) {
    const regions = new Set(journey.regions);
    const vibes = new Set(journey.vibes);
    // "Under $20" is stored as the stated ceiling, 20.
    const under20 = journey.budget_max != null && journey.budget_max <= 20;
    const area = !filters.area.length || filters.area.some(value => regions.has(value));
    const vibe = !filters.vibe.length || filters.vibe.some(value => vibes.has(value));
    const budget = !filters.budget || under20;
    const time = !filters.time || filters.time === journey.daypart;

    if (vibe && budget && time) for (const value of regions) facets.area[value]++;
    if (area && budget && time) for (const value of vibes) facets.vibe[value]++;
    if (area && vibe && time) {
      facets.budget.any++;
      if (under20) facets.budget.under20++;
    }
    if (area && vibe && budget) {
      facets.time.any++;
      if (journey.daypart === "daytime" || journey.daypart === "evening") facets.time[journey.daypart]++;
    }
    if (area && vibe && budget && time) matching.push(journey);
  }
  return { matching, facets };
}

export type DiscoverFacets = ReturnType<typeof filterDiscoverJourneys>["facets"];
