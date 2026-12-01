// Node 24+: node --conditions=react-server --env-file=.env.local scripts/backfill-discover-filters.mjs --dry-run /tmp/discover-plan.json
// Review the printed table before using --apply with the same plan file.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { createClient } from "@supabase/supabase-js";

// Match the app's bundler resolution for the shared TypeScript modules.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context); }
    catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error;
      return nextResolve(`${specifier}.ts`, context);
    }
  },
});
const { deriveDiscoverMetadata } = await import("../utils/journeys/discover-metadata.ts");
const { resolveDiscoverVibes } = await import("../utils/journeys/discover-vibes.ts");
const { VIBES } = await import("../utils/journeys/types.ts");

async function readJourneys(db) {
  const journeys = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db.from("journeys")
      .select("id,title,kicker,hook,premise,area,budget_label,status,generation_run_id,journey_stops(position,title,time_label),generation_runs!journeys_generation_run_id_fkey(input)")
      .order("id").range(offset, offset + 99);
    if (error) throw new Error(`Unable to read journeys: ${error.message}`);
    for (const { journey_stops, generation_runs, ...journey } of data) {
      journeys.push({
        ...journey,
        stops: journey_stops.sort((a, b) => a.position - b.position),
        inputVibes: generation_runs?.input?.vibes ?? [],
      });
    }
    if (data.length < 100) return journeys;
  }
}

function sourceHash(journey) {
  const { status, ...source } = journey;
  void status;
  return createHash("sha256").update(JSON.stringify(source)).digest("hex");
}

async function describe(journey) {
  const { fields, unmatched } = deriveDiscoverMetadata(journey);
  const { vibes, source, failed } = await resolveDiscoverVibes(journey, journey.inputVibes);
  return { id: journey.id, title: journey.title, status: journey.status, ...fields, vibes,
    source, failed, unmatched, hash: sourceHash(journey) };
}

function printReport(rows) {
  console.table(rows.map(({ title, status, regions, budget_max, daypart, vibes, source, failed, unmatched }) => ({
    title, status, regions: regions.join(", "), budget_max, daypart, vibes: vibes.join(", "),
    source, failed, unmatched: unmatched.join(" | "),
  })));
}

async function main() {
  const [mode, path, ...extra] = process.argv.slice(2);
  if (!["--dry-run", "--apply"].includes(mode) || !path || extra.length) {
    throw new Error("Usage: backfill-discover-filters.mjs (--dry-run | --apply) <plan.json>");
  }
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret } = process.env;
  if (!url || !secret) throw new Error("Missing Supabase configuration.");
  if (mode === "--dry-run" && !process.env.GEMINI_API_KEY) throw new Error("Missing Gemini configuration.");
  const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const journeys = await readJourneys(db);

  if (mode === "--dry-run") {
    const rows = [];
    for (let offset = 0; offset < journeys.length; offset += 4) {
      rows.push(...await Promise.all(journeys.slice(offset, offset + 4).map(describe)));
    }
    printReport(rows);
    await writeFile(path, JSON.stringify({ url, rows }, null, 2), { flag: "wx", mode: 0o600 });
    return;
  }

  const plan = JSON.parse(await readFile(path, "utf8"));
  if (plan.url !== url || !Array.isArray(plan.rows) || plan.rows.length !== journeys.length) {
    throw new Error("The project or journey set changed. Run a fresh dry run.");
  }
  const rows = new Map(plan.rows.map(row => [row.id, row]));
  for (const journey of journeys) {
    const row = rows.get(journey.id);
    const { fields } = deriveDiscoverMetadata(journey);
    if (row?.hash !== sourceHash(journey) || row.budget_max !== fields.budget_max
      || row.daypart !== fields.daypart || JSON.stringify(row.regions) !== JSON.stringify(fields.regions)
      || !Array.isArray(row.vibes) || !row.vibes.every(value => VIBES.includes(value))
      || (journey.inputVibes.length && JSON.stringify(row.vibes) !== JSON.stringify([...new Set(journey.inputVibes)]))
      || (!journey.inputVibes.length && row.vibes.length > 3)) {
      throw new Error(`Invalid or stale dry-run row for ${journey.title}. Run a fresh dry run.`);
    }
  }

  for (const { id, title, area, budget_label } of journeys) {
    const { regions, budget_max, daypart, vibes } = rows.get(id);
    const { error, data } = await db.from("journeys").update({ regions, budget_max, daypart, vibes })
      .eq("id", id).eq("title", title).eq("area", area).eq("budget_label", budget_label).select("id");
    if (error || data?.length !== 1) {
      throw new Error(`Unable to update ${title}: ${error?.message ?? "source changed"}. Earlier updates can be safely reapplied.`);
    }
  }
  console.info(`Updated ${journeys.length} journeys using the reviewed plan.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
