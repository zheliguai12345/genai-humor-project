import type { Journey } from "./types";

// Verified map anchors only; Journey copy and stored places remain unchanged.
const routeAnchors: Record<string, Record<number, string>> = {
  "e15e0000-0000-4000-8000-000000000001": {
    1: "Greene Street & Canal Street", 2: "Greene Street & Grand Street",
    4: "Nom Wah Tea Parlor, 13 Doyers Street",
  },
  "e15e0000-0000-4000-8000-000000000004": { 2: "Fifth Avenue & East 82nd Street" },
  "6403573b-eb79-4d9b-915a-fc188ca15133": {
    1: "Queens Blvd & 46th St, Queens", 3: "49th Ave & 21st St, Queens",
  },
  "79dd987d-7d6e-42b1-b389-017475ce3275": { 4: "31st St & 23rd Ave" },
};
export function specificMapPlace(place: string): boolean {
  if (!place.trim() || /\b(any|anywhere|somewhere|successor|or)\b|on your way|look up|[\/|]/i.test(place)
    || /^(a |an |the nearest |your |new york(?: city)?$|manhattan$|brooklyn$|queens$|downtown$|uptown$)/i.test(place)) return false;
  return /\b(street|st|avenue|ave|road|rd|broadway|plaza|park|garden|bridge|tavern|museum|shop|store|grocery|cafe|café|library|station|terminal|hall|market)\b|\d/i.test(place)
    || /^[A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+)*$/u.test(place);
}
export function mapQuery(place: string, options: { preferAddress?: boolean; area?: string } = {}): string {
  const input = place.trim();
  const categoryStop = /^(Any|A)\s+/i.test(input);
  // Strip the entire generic venue prefix before splitting address segments.
  const onLocation = categoryStop ? input.match(/\s+on\s+(.+)$/i)?.[1].trim() : undefined;
  const parts = (onLocation ?? input).split(/[·,]/).map(part => part.trim()).filter(Boolean);
  const descriptive = /\b(looking|toward|towards|corner|stop|block)\b/i;
  const address = /\d|\b(street|st|avenue|ave|broadway|pl|place|plaza|park|road|rd|blvd|boulevard|way|drive|dr|lane|ln)\b|&/i;
  const neighborhood = /^[A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+)*$/u;
  const borough = /^(Manhattan|Brooklyn|Queens|Bronx|The Bronx|Staten Island)$/i;
  const street = /\b(street|st|avenue|ave|road|rd|boulevard|blvd|place|pl|lane|ln|drive|dr|broadway|way)\b/i;
  const landmark = /\b(park|plaza|square|garden|bridge|promenade|arch|walkway|tramway)\b/i;
  const area = options.area?.trim();
  const areaNames = area?.split(",").map(name => name.trim().toLowerCase()).filter(Boolean) ?? [];
  const isDistrict = (part: string) => neighborhood.test(part) && !street.test(part) && !descriptive.test(part);
  const withArea = (query: string) => {
    if (!area) return query;
    const words = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
    const queryWords = words(query);
    const includesArea = areaNames.some(name => queryWords.includes(words(name)));
    const streetTail = query.split(street).at(-1)?.trim() ?? "";
    const namedTail = neighborhood.test(streetTail) && !/^(N|S|E|W|North|South|East|West)$/i.test(streetTail);
    return includesArea || namedTail ? query : `${query}, ${area}`;
  };
  if (!categoryStop && options.preferAddress !== false) {
    const preciseAddress = parts.find(part => !descriptive.test(part) && !/^[a-z]/.test(part) && street.test(part) && (
      /^\d+(?:-\d+)?[A-Z]?\s+/i.test(part) || /\s+(?:&|and)\s+/i.test(part) ||
      (/\d/.test(part) && /\b(street|st|avenue|ave|road|rd|boulevard|blvd|place|pl|lane|ln|drive|dr|way)\.?$/i.test(part))
    ));
    if (preciseAddress) {
      const districts = parts.filter((part, index) => part !== preciseAddress &&
        (index > 0 || borough.test(part) || areaNames.includes(part.toLowerCase())) &&
        isDistrict(part));
      if (districts.length) return `${[preciseAddress, ...districts].join(", ")}, New York City`;
      const localLandmark = area && parts.find(part => part !== preciseAddress &&
        !/^[a-z]/.test(part) && landmark.test(part) && !descriptive.test(part));
      const query = localLandmark ? `${localLandmark}, ${preciseAddress}` : withArea(preciseAddress);
      return `${query}, New York City`;
    }
  }
  const locations = parts.flatMap((part, index) => {
    if (categoryStop) {
      // Generic venues map to their street/neighborhood, never to a guessed business.
      const location = index === 0 && !onLocation ? part.match(/\b(?:on|at|along|near|in)\s+(.+)$/i)?.[1].trim() ?? "" : part;
      return location && !/^[a-z]/.test(location) && !descriptive.test(location) &&
        (address.test(location) || neighborhood.test(location)) ? [location] : [];
    }
    if (index === 0) {
      // Keep the venue identity, dropping an appended narrative qualifier such as "block".
      const name = part.replace(/\s+\b(block|stop|corner|looking|toward|towards)\b.*$/i, "").trim();
      return name && !/^[a-z]/.test(name) ? [name] : [];
    }
    return !/^[a-z]/.test(part) && !descriptive.test(part) && address.test(part) ? [part] : [];
  });
  const [first] = locations;
  const addressOnly = locations.length === 1 && (/^\d+(?:-\d+)?[A-Z]?$/i.test(first) || (street.test(first) && !landmark.test(first)));
  const districts = area && addressOnly && !categoryStop ? parts.slice(1).filter(isDistrict) : [];
  const query = addressOnly && !districts.length ? withArea(first) : [...locations, ...districts].join(", ");
  return `${query}, New York City`;
}
type MapJourney = Pick<Journey, "id" | "stops"> & Partial<Pick<Journey, "area">>;

export function journeyMapQueries(journey: MapJourney) {
  const stops = [...journey.stops].sort((a, b) => a.position - b.position);
  const areas = journey.area?.split("→").map(area => area.trim()).filter(Boolean) ?? [];
  const anchors = routeAnchors[journey.id];
  return stops.map((stop, index) => {
    // Keep the complete route for journeys with manually verified anchors.
    const area = index > 0 && index === stops.length - 1 ? areas.at(-1) : areas[0];
    return { position: stop.position, query: mapQuery(anchors?.[stop.position] ?? stop.place, { area: anchors ? undefined : area }) };
  }).filter(({ query }) => specificMapPlace(query.replace(/, New York City$/, "")));
}

export function journeyRoute(journey: MapJourney) {
  const places = journeyMapQueries(journey).map(({ query }) => query);
  const parameters = new URLSearchParams({ api: "1", travelmode: "walking" });
  if (places.length) {
    parameters.set("origin", places[0]); parameters.set("destination", places[places.length - 1]);
    if (places.length > 2) parameters.set("waypoints", places.slice(1, -1).join("|"));
  }
  return { places, fullUrl: `https://www.google.com/maps/dir/?${parameters}` };
}
export function routeEmbedUrl(places: string[], key: string | undefined) {
  if (!key || places.length < 2) return null;
  const parameters = new URLSearchParams({ key, origin: places[0], destination: places[places.length - 1], mode: "walking" });
  if (places.length > 2) parameters.set("waypoints", places.slice(1, -1).join("|"));
  return `https://www.google.com/maps/embed/v1/directions?${parameters}`;
}
