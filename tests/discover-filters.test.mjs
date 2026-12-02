import assert from "node:assert/strict";
import test from "node:test";
import { moduleLoader } from "./helpers/module-loader.mjs";

const metadata = await moduleLoader("utils/journeys/discover-metadata.ts");
const discover = await moduleLoader("utils/journeys/discover-filters.ts");
const plain = value => JSON.parse(JSON.stringify(value));

test("regions recognize complete case-insensitive segments and report unmatched segments", () => {
  assert.deepEqual(plain(metadata.deriveRegions("  SoHo → DUMBO, Brooklyn → Long Island City, Fifth Avenue ")),
    { regions: ["downtown", "brooklyn", "queens"], unmatched: ["Fifth Avenue"] });
  assert.deepEqual(plain(metadata.deriveRegions("Midtown East → Roosevelt Island → Hell’s Kitchen")),
    { regions: ["uptown"], unmatched: [] });
  assert.deepEqual(plain(metadata.deriveRegions("City Hall → Mott Haven, St. George")),
    { regions: ["downtown", "bronx", "staten_island"], unmatched: [] });
  assert.deepEqual(plain(metadata.deriveRegions("unknown Chelsea → Manhattan")),
    { regions: [], unmatched: ["unknown Chelsea", "Manhattan"] });
});

test("budget tagging keeps the first amount and rounds up fractional dollars", () => {
  for (const [label, parsed] of Object.entries({
    "Under $25": 25, "About $12": 12, "$18–$30": 18, "$19.50": 20, "$1,200.50": 1201,
    "Free": null, "Flexible": null, "$0": 0, "$99999999999": null,
  })) assert.equal(metadata.parseBudget(label), parsed, label);
});

test("daypart uses the first stop and puts 5 PM in the evening", () => {
  for (const [label, parsed] of Object.entries({
    "4:59 PM": "daytime", "5:00 PM": "evening", "5 p.m.": "evening", "17:00": "evening", "16:59": "daytime",
    "12:00 AM": "daytime", "12:00 PM": "daytime", "1650s": "other", "1783": "other", "17:60": "other", "": "other",
  })) assert.equal(metadata.parseDaypart(label), parsed, label);
  assert.equal(metadata.deriveDiscoverMetadata({ area: "SoHo", budget_label: "$0",
    stops: [{ time_label: "1650s" }, { time_label: "6:00 PM" }] }).fields.daypart, "other");
});

test("Gemini labels must contain 1–2 distinct known interests in model order", () => {
  assert.deepEqual(plain(metadata.parseVibeLabels(["history", "food"])), ["history", "food"]);
  for (const invalid of [[], ["art", "adventure"], ["food", "food"], ["art", "food", "quiet"], ["Art"], [null], {}, "food"]) {
    assert.equal(metadata.parseVibeLabels(invalid), null);
  }
});

const itinerary = {
  title: "A quiet gallery", kicker: "Kicker", hook: "Hook", premise: "Premise", budget_label: "Under $20",
  daypart: "daytime", stops: [{ title: "Visiting the gallery", place: "Gallery A", body: "Look closely at the sculpture.", time_label: "1 PM" }],
};
const classificationJson = vibes => JSON.stringify({ vibes, reason: "在画廊欣赏雕塑。" });

test("absurd prompt counts a visitor's role or fictional mission across most stops", async () => {
  const roleJourney = {
    ...itinerary,
    premise: "You are taking a fictional seminar in the neighborhood.",
    stops: [
      { title: "Assigned reading", place: "Bookstore", body: "Browse for the seminar textbook.", time_label: "1 PM" },
      { title: "Field lecture", place: "Plaza", body: "Watch the plaza as the seminar's second assignment.", time_label: "2 PM" },
      { title: "Lunch break", place: "Cafe", body: "Order coffee.", time_label: "3 PM" },
    ],
  };
  const { resolveDiscoverVibes } = await moduleLoader("utils/journeys/discover-vibes.ts", {
    "../ai/gemini": {
      configuredModel: () => "configured",
      configuredFallbackModel: () => "fallback",
      generateJourneyText: async (system, prompt) => {
        const rule = system.split("\n").find(line => line.startsWith("- absurd:"));
        assert.match(rule, /character to play or a fictional mission .* frames a majority of the stops/);
        assert.match(rule, /Both narrative roleplay and explicitly assigned tasks qualify/);
        assert.match(rule, /even when the physical activity is ordinary/);
        assert.match(rule, /Do not infer a role from metaphorical stop names/);
        const input = JSON.parse(prompt);
        assert.equal(input.premise, roleJourney.premise);
        assert.deepEqual(input.stops, roleJourney.stops);
        return JSON.stringify({ vibes: ["absurd"], reason: "虚构课程的指定阅读和讲课任务覆盖三站中的两站。" });
      },
    },
  });
  assert.deepEqual(plain((await resolveDiscoverVibes(roleJourney, [])).vibes), ["absurd"]);
});

test("classification prefers user input, retries once, and leaves invalid or unavailable labels empty", async () => {
  const inputs = [];
  const results = [classificationJson(["quiet", "art", "history"]), classificationJson(["quiet", "art"]), Error("offline"), '[]'];
  const { resolveDiscoverVibes } = await moduleLoader("utils/journeys/discover-vibes.ts", {
    "../ai/gemini": {
      configuredModel: () => "configured",
      configuredFallbackModel: () => "fallback",
      generateJourneyText: async (_system, prompt, model, _signal, _callbacks, output) => {
        assert.equal(model, inputs.length === 3 ? "fallback" : "configured");
        assert.equal(output.schema.properties.vibes.maxItems, 2);
        inputs.push(prompt);
        const result = results.shift();
        if (result instanceof Error) throw result;
        return result;
      },
    },
  });
  const userVibes = ["food", "night", "history"];
  const userResult = await resolveDiscoverVibes(itinerary, userVibes);
  assert.deepEqual(plain(userResult.vibes), userVibes);
  assert.equal(userResult.source, "user input");
  assert.equal(inputs.length, 0);
  assert.deepEqual(plain(await resolveDiscoverVibes(itinerary, [])),
    { vibes: ["quiet", "art"], source: "Gemini", failed: false, reason: "在画廊欣赏雕塑。" });
  const sent = JSON.parse(inputs[0]);
  assert.deepEqual(sent.stops, itinerary.stops);
  assert.equal(sent.daypart, "daytime");
  assert.match(inputs[1], /allowed tags/);
  const unavailable = await resolveDiscoverVibes(itinerary);
  assert.deepEqual(plain(unavailable.vibes), []);
  assert.equal(unavailable.failed, true);
  assert.equal(inputs.length, 4);
});

test("AI classification excludes night from daytime schema and rejects it even if returned", async () => {
  const calls = [];
  const { resolveDiscoverVibes } = await moduleLoader("utils/journeys/discover-vibes.ts", {
    "../ai/gemini": {
      configuredModel: () => "configured",
      configuredFallbackModel: () => "fallback",
      generateJourneyText: async (_system, _prompt, _model, _signal, _callbacks, output) => {
        calls.push(output.schema.properties.vibes.items.enum.includes("night"));
        return classificationJson(["night", "art"]);
      },
    },
  });
  const daytime = await resolveDiscoverVibes(itinerary, []);
  assert.deepEqual(plain(daytime.vibes), []);
  assert.equal(daytime.failed, true);
  const evening = await resolveDiscoverVibes({ ...itinerary, daypart: "evening" }, []);
  assert.deepEqual(plain(evening.vibes), ["night", "art"]);
  assert.deepEqual(calls, [false, false, true]);
});

test("AI classification can explicitly report that none of the interests applies", async () => {
  const { resolveDiscoverVibes } = await moduleLoader("utils/journeys/discover-vibes.ts", {
    "../ai/gemini": {
      configuredModel: () => "configured",
      configuredFallbackModel: () => "fallback",
      generateJourneyText: async () => JSON.stringify({ vibes: null, reason: "路线的重点是体验城市的多种感官刺激。" }),
    },
  });
  assert.deepEqual(plain(await resolveDiscoverVibes(itinerary, [])), {
    vibes: [], reason: "路线的重点是体验城市的多种感官刺激。", source: "Gemini", failed: false,
  });
});

const journeys = [
  { id: 1, regions: ["brooklyn", "queens"], vibes: ["art", "food"], budget_max: 20, daypart: "daytime" },
  { id: 2, regions: ["queens"], vibes: ["quiet"], budget_max: 15, daypart: "evening" },
  { id: 3, regions: ["brooklyn"], vibes: ["food"], budget_max: 30, daypart: "evening" },
  { id: 4, regions: ["downtown"], vibes: ["food", "quiet"], budget_max: null, daypart: "other" },
  { id: 5, regions: ["downtown"], vibes: ["art"], budget_max: 10, daypart: "daytime" },
];

test("filters OR within a group and AND across groups; facets omit only their own group", () => {
  const filters = discover.readDiscoverFilters({ area: "brooklyn,queens", vibe: "food,quiet", budget: "20" });
  const { matching, facets } = discover.filterDiscoverJourneys(journeys, filters);
  assert.deepEqual(plain(matching.map(journey => journey.id)), [1, 2]);
  assert.deepEqual(plain(facets.area), { downtown: 0, uptown: 0, brooklyn: 1, queens: 2, bronx: 0, staten_island: 0 });
  assert.deepEqual(plain(facets.budget), { any: 3, under20: 2 });
  assert.deepEqual(plain(facets.time), { any: 2, daytime: 1, evening: 1 });
  assert.equal(facets.vibe.art, 1);
  assert.equal(facets.vibe.food, 1);
  assert.equal(facets.vibe.quiet, 1);

  const empty = discover.filterDiscoverJourneys(journeys, { ...filters, area: ["bronx"] });
  assert.equal(empty.matching.length, 0);
  assert.equal(empty.facets.area.queens, 2);
  assert.equal(empty.facets.time.any, 0);
  assert.equal(discover.filterDiscoverJourneys(journeys, discover.noFilters).facets.time.any, 5);
});

test("URL parsing drops unsupported choices, and sort and clear retain the Discover anchor", () => {
  const selected = discover.readDiscoverFilters({ area: ["queens,brooklyn", "queens,bogus"],
    vibe: "food,bogus,food", budget: "20", time: "evening" });
  const link = new URL(discover.discoverHref("new", selected), "https://example.com");
  assert.equal(link.hash, "#discover");
  assert.equal(link.searchParams.get("sort"), "new");
  assert.deepEqual(plain(discover.readDiscoverFilters(Object.fromEntries(link.searchParams))), plain(selected));
  assert.equal(discover.discoverHref("new"), "/?sort=new#discover");
  assert.deepEqual(plain(discover.readDiscoverFilters({ budget: "25", time: "other" })), plain(discover.noFilters));
});
