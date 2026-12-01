// Node 24+: node --conditions=react-server --env-file=.env.local scripts/backfill-discover-filters.mjs --dry-run /tmp/discover-plan.json [--vibes-only]
// Review the printed table before using --apply with the same plan file and options.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { createClient } from "@supabase/supabase-js";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
const { deriveDiscoverMetadata, parseVibeLabels } = await import("../utils/journeys/discover-metadata.ts");
const { resolveDiscoverVibes } = await import("../utils/journeys/discover-vibes.ts");
const { VIBES } = await import("../utils/journeys/types.ts");
const identical = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function readJourneys(db) {
  const journeys = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db.from("journeys")
      .select("id,title,kicker,hook,premise,area,budget_label,status,generation_run_id,vibes,regions,budget_max,daypart,journey_stops(position,title,place,body,time_label),generation_runs!journeys_generation_run_id_fkey(input->vibes)")
      .order("id").range(offset, offset + 99);
    if (error) throw new Error(`Unable to read journeys: ${error.message}`);
    for (const { journey_stops, generation_runs, ...journey } of data) {
      journeys.push({
        ...journey,
        stops: journey_stops.sort((a, b) => a.position - b.position),
        inputVibes: generation_runs?.vibes ?? [],
      });
    }
    if (data.length < 100) return journeys;
  }
}

function fieldsFor(journey, vibesOnly) {
  if (!vibesOnly) return deriveDiscoverMetadata(journey);
  const { regions, budget_max, daypart } = journey;
  return { fields: { regions, budget_max, daypart }, unmatched: [] };
}

function sourceHash(journey) {
  const source = { ...journey, vibes: undefined, regions: undefined, budget_max: undefined, daypart: undefined };
  return createHash("sha256").update(JSON.stringify(source)).digest("hex");
}

async function describe(journey, vibesOnly) {
  const { fields, unmatched } = fieldsFor(journey, vibesOnly);
  const classification = await resolveDiscoverVibes({ ...journey, daypart: fields.daypart }, journey.inputVibes);
  return { id: journey.id, title: journey.title, status: journey.status, ...fields,
    old_vibes: journey.vibes, ...classification, unmatched, hash: sourceHash(journey) };
}

function distribution(rows, key) {
  const published = rows.filter(row => row.status === "published");
  const counts = Object.fromEntries(VIBES.map(vibe => [vibe, published.filter(row => row[key].includes(vibe)).length]));
  return { published: published.length, counts };
}

function printReport(rows, vibesOnly) {
  console.table(rows.map(row => {
    const { title, status, regions, budget_max, daypart, old_vibes, vibes, source, reason, failed, unmatched } = row;
    const details = vibesOnly ? {} : { regions: regions.join(", "), budget_max, daypart, unmatched: unmatched.join(" | ") };
    return { title, status, ...details, old_vibes: old_vibes.join(", "), vibes: vibes.join(", "), source, reason, failed };
  }));
  const before = distribution(rows, "old_vibes");
  const after = distribution(rows, "vibes");
  console.info(JSON.stringify({ published: after.published, before: before.counts, after: after.counts }));
}

function verifyRow(journey, row, vibesOnly) {
  const { fields } = fieldsFor(journey, vibesOnly);
  const noMatchingInterest = row?.source === "Gemini" && !row.failed && !!row.reason && identical(row.vibes, []);
  const validVibes = journey.inputVibes.length ? identical(row?.vibes, journey.inputVibes)
    : noMatchingInterest || (!!parseVibeLabels(row?.vibes) && (fields.daypart !== "daytime" || !row.vibes.includes("night")));
  const allowedFailure = !vibesOnly && !journey.inputVibes.length && row?.failed && identical(row.vibes, []);
  if (row?.hash !== sourceHash(journey) || row.status !== journey.status || row.budget_max !== fields.budget_max
    || row.daypart !== fields.daypart || !identical(row.regions, fields.regions)
    || !(validVibes || allowedFailure)
    || !(identical(journey.vibes, row.old_vibes) || identical(journey.vibes, row.vibes))) {
    throw new Error(`Invalid or stale dry-run row for ${journey.title}. Run a fresh dry run.`);
  }
}

async function main() {
  const [mode, path, option, ...extra] = process.argv.slice(2);
  const vibesOnly = option === "--vibes-only";
  if (!["--dry-run", "--apply"].includes(mode) || !path || (option && !vibesOnly) || extra.length) {
    throw new Error("Usage: backfill-discover-filters.mjs (--dry-run | --apply) <plan.json> [--vibes-only]");
  }
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret } = process.env;
  if (!url || !secret) throw new Error("Missing Supabase configuration.");
  if (mode === "--dry-run" && !process.env.GEMINI_API_KEY) throw new Error("Missing Gemini configuration.");
  const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const journeys = await readJourneys(db);

  if (mode === "--dry-run") {
    const rows = [];
    for (let offset = 0; offset < journeys.length; offset += 4) {
      rows.push(...await Promise.all(journeys.slice(offset, offset + 4).map(journey => describe(journey, vibesOnly))));
    }
    printReport(rows, vibesOnly);
    await writeFile(path, JSON.stringify({ url, vibesOnly, rows }, null, 2), { flag: "wx", mode: 0o600 });
    return;
  }

  const plan = JSON.parse(await readFile(path, "utf8"));
  if (plan.url !== url || plan.vibesOnly !== vibesOnly || !Array.isArray(plan.rows) || plan.rows.length !== journeys.length) {
    throw new Error("The project, mode, or journey set changed. Run a fresh dry run.");
  }
  const rows = new Map(plan.rows.map(row => [row.id, row]));
  for (const journey of journeys) verifyRow(journey, rows.get(journey.id), vibesOnly);
  if (vibesOnly) {
    const { published, counts } = distribution(plan.rows, "vibes");
    if (Object.values(counts).some(count => count > published * 0.4)) {
      throw new Error("A label exceeds 40% of published journeys. Review the prompt and dry run again.");
    }
  }

  let written = 0;
  for (const journey of journeys) {
    const { id, title, status, area, budget_label } = journey;
    const { regions, budget_max, daypart, vibes } = rows.get(id);
    if (vibesOnly && identical(vibes, journey.vibes)) continue;
    const updates = vibesOnly ? { vibes } : { regions, budget_max, daypart, vibes };
    const query = db.from("journeys").update(updates)
      .eq("id", id).eq("title", title).eq("status", status).eq("area", area).eq("budget_label", budget_label)
      .eq("vibes", `{${journey.vibes.join(",")}}`);
    if (vibesOnly) query.eq("daypart", daypart);
    const { error, data } = await query.select("id");
    if (error || data?.length !== 1) {
      throw new Error(`Unable to update ${title}: ${error?.message ?? "source changed"}. Earlier updates can be safely reapplied.`);
    }
    written++;
  }
  const saved = await readJourneys(db);
  if (saved.length !== journeys.length) throw new Error("The journey set changed during apply.");
  for (const journey of saved) {
    const expected = rows.get(journey.id);
    if (expected?.hash !== sourceHash(journey)
      || !["regions", "budget_max", "daypart", "vibes"].every(key => identical(journey[key], expected[key]))) {
      throw new Error(`Readback differs from the reviewed plan for ${journey.title}.`);
    }
  }
  console.info(`Updated ${written} journeys. Verified all ${saved.length} against the reviewed plan.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
