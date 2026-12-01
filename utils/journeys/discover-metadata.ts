import { REGIONS, VIBES, type Daypart, type Region, type Vibe } from "./types";

const neighborhoods: Record<Region, string[]> = {
  downtown: [
    "Downtown", "Downtown Manhattan", "Lower Manhattan", "14th Street", "14th St", "14th St.", "Greenwich Village", "The Village",
    "West Village", "East Village", "Village", "NoHo", "SoHo", "Nolita", "Bowery", "Chinatown",
    "Little Italy", "Lower East Side", "LES", "Alphabet City", "Two Bridges", "Tribeca",
    "Financial District", "FiDi", "Civic Center", "City Hall", "Wall Street",
    "South Street Seaport", "Seaport", "Battery Park City", "Battery Park", "Meatpacking District",
  ],
  uptown: [
    "Uptown", "Uptown Manhattan", "Upper Manhattan", "Midtown", "Midtown Manhattan", "Midtown East",
    "Midtown West", "Theater District", "Theatre District", "Times Square", "Hell's Kitchen",
    "Clinton", "Hudson Yards", "Garment District", "Koreatown", "NoMad", "Chelsea", "Flatiron",
    "Flatiron District", "Union Square", "Gramercy", "Gramercy Park", "Murray Hill", "Kips Bay",
    "Turtle Bay", "Sutton Place", "Lincoln Square", "Columbus Circle", "Upper West Side", "UWS",
    "Upper East Side", "UES", "Yorkville", "Lenox Hill", "Carnegie Hill", "Central Park",
    "Roosevelt Island", "Harlem", "East Harlem", "Spanish Harlem", "West Harlem", "Hamilton Heights",
    "Manhattanville", "Morningside Heights", "Washington Heights", "Inwood", "Fort George",
  ],
  brooklyn: [
    "Brooklyn", "Downtown Brooklyn", "Brooklyn Heights", "DUMBO", "Vinegar Hill", "Fulton Ferry",
    "Boerum Hill", "Cobble Hill", "Carroll Gardens", "Red Hook", "Gowanus", "Park Slope",
    "Prospect Heights", "Prospect Park", "Windsor Terrace", "Fort Greene", "Clinton Hill",
    "Bedford-Stuyvesant", "Bed-Stuy", "Crown Heights", "Prospect Lefferts Gardens", "Flatbush",
    "Ditmas Park", "Greenpoint", "Williamsburg", "East Williamsburg", "Bushwick", "Sunset Park",
    "Bay Ridge", "Bensonhurst", "Borough Park", "Dyker Heights", "Coney Island", "Brighton Beach",
    "Sheepshead Bay", "Midwood", "Brownsville", "East New York", "Canarsie",
  ],
  queens: [
    "Queens", "Long Island City", "LIC", "Hunters Point", "Astoria", "Sunnyside",
    "Sunnyside Gardens", "Woodside", "Jackson Heights", "Elmhurst", "East Elmhurst", "Corona",
    "Flushing", "Flushing Meadows", "Maspeth", "Ridgewood", "Glendale", "Middle Village",
    "Rego Park", "Forest Hills", "Kew Gardens", "Jamaica", "Bayside", "Whitestone",
    "College Point", "Fresh Meadows", "Bellerose", "Richmond Hill", "Ozone Park", "Howard Beach",
    "Rockaway", "The Rockaways", "Rockaway Beach", "Far Rockaway",
  ],
  bronx: [
    "Bronx", "The Bronx", "South Bronx", "Mott Haven", "Port Morris", "Melrose", "Morrisania",
    "Highbridge", "Concourse", "Grand Concourse", "Fordham", "Belmont", "Arthur Avenue",
    "Kingsbridge", "Riverdale", "Woodlawn", "Norwood", "Pelham Bay", "City Island", "Throgs Neck",
    "Parkchester", "Morris Park", "Soundview", "Hunts Point",
  ],
  staten_island: [
    "Staten Island", "St. George", "Saint George", "Tompkinsville", "Stapleton", "New Brighton",
    "Snug Harbor", "West Brighton", "Rosebank", "Grasmere", "South Beach", "New Dorp",
    "Great Kills", "Tottenville", "Port Richmond", "Mariners Harbor", "Westerleigh", "Todt Hill",
  ],
};

function normalizeArea(segment: string) {
  return segment.trim().toLowerCase().replaceAll("’", "'").replace(/\s+/g, " ");
}

const regionByNeighborhood = new Map(
  REGIONS.flatMap(region => neighborhoods[region].map(name => [normalizeArea(name), region] as const)),
);

export function deriveRegions(area: string) {
  const regions = new Set<Region>();
  const unmatched: string[] = [];
  for (const segment of area.split(/[→,]/).map(segment => segment.trim()).filter(Boolean)) {
    const region = regionByNeighborhood.get(normalizeArea(segment));
    if (region) regions.add(region);
    else unmatched.push(segment);
  }
  return { regions: [...regions], unmatched };
}

export function parseBudget(label: string): number | null {
  const amount = label.match(/(?<![\d.-])\b\d+(?:,\d{3})*(?:\.\d+)?\b/)?.[0];
  if (!amount) return null;
  const dollars = Math.ceil(Number(amount.replaceAll(",", "")));
  return dollars <= 2_147_483_647 ? dollars : null;
}

export function parseDaypart(label: string): Daypart {
  const clock = label.trim();
  const twelveHour = /^(0?[1-9]|1[0-2])(?::[0-5]\d)?\s*([ap])\.?m\.?$/i.exec(clock);
  if (twelveHour) {
    const hour = Number(twelveHour[1]) % 12 + (twelveHour[2].toLowerCase() === "p" ? 12 : 0);
    return hour >= 17 ? "evening" : "daytime";
  }
  const twentyFourHour = /^([01]?\d|2[0-3]):[0-5]\d$/.exec(clock);
  if (twentyFourHour) return Number(twentyFourHour[1]) >= 17 ? "evening" : "daytime";
  return "other";
}

export function parseVibeLabels(raw: string): Vibe[] | null {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(value) || value.length < 1 || value.length > 3
    || new Set(value).size !== value.length || !value.every(vibe => VIBES.includes(vibe))) return null;
  return value;
}

export function deriveDiscoverMetadata(journey: { area: string; budget_label: string; stops: { time_label: string }[] }) {
  const { regions, unmatched } = deriveRegions(journey.area);
  return {
    fields: { regions, budget_max: parseBudget(journey.budget_label), daypart: parseDaypart(journey.stops[0]?.time_label ?? "") },
    unmatched,
  };
}
