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

test("Gemini labels must be a JSON array with 1–3 distinct known interests", () => {
  assert.deepEqual(plain(metadata.parseVibeLabels('["history","food","solo"]')), ["history", "food", "solo"]);
  for (const raw of ['[]', '["art","adventure"]', '["food","food"]', '["art","food","quiet","night"]', '["Art"]', '[null]', '{}', 'food']) {
    assert.equal(metadata.parseVibeLabels(raw), null, raw);
  }
});

test("classification prefers user input, retries once, and leaves invalid or unavailable labels empty", async () => {
  const inputs = [];
  const results = ['["invalid"]', '["quiet","art"]', Error("offline"), '[]'];
  const { resolveDiscoverVibes } = await moduleLoader("utils/journeys/discover-vibes.ts", {
    "../ai/gemini": {
      configuredModel: () => "configured",
      configuredFallbackModel: () => "fallback",
      generateJourneyText: async (_system, prompt, model, _signal, _callbacks, output) => {
        assert.equal(model, inputs.length === 3 ? "fallback" : "configured");
        assert.equal(output.schema.maxItems, 3);
        inputs.push(prompt);
        const result = results.shift();
        if (result instanceof Error) throw result;
        return result;
      },
    },
  });
  const journey = { title: "A quiet gallery", kicker: "Kicker", hook: "Hook", premise: "Premise", stops: [{ title: "A gallery" }] };
  assert.deepEqual(plain(await resolveDiscoverVibes(journey, ["food"])), { vibes: ["food"], source: "user input", failed: false });
  assert.equal(inputs.length, 0);
  assert.deepEqual(plain(await resolveDiscoverVibes(journey, [])), { vibes: ["quiet", "art"], source: "Gemini", failed: false });
  assert.match(inputs[0], /A gallery/);
  assert.match(inputs[1], /valid JSON array/);
  assert.deepEqual(plain(await resolveDiscoverVibes(journey)), { vibes: [], source: "Gemini", failed: true });
  assert.equal(inputs.length, 4);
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
