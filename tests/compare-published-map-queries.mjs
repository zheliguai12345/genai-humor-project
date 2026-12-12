// Run with: node --env-file=.env.local tests/compare-published-map-queries.mjs
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { journeyMapQueries } from '../utils/journeys/maps.ts';

const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret } = process.env;
if (!url || !secret || new URL(url).hostname !== 'jvlucchbkelupqgghiau.supabase.co') {
  throw new Error('Use the Supabase configuration for the Elsewhere Production deployment.');
}
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
const baseline = execFileSync('git', ['show', 'f8355828333defcec93329e949c5f120c72f3eb2:utils/journeys/maps.ts'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8',
});
const source = Buffer.from(stripTypeScriptTypes(baseline)).toString('base64');
const { journeyRoute: previousRoute } = await import(`data:text/javascript;base64,${source}`);

const changes = [];
let journeyCount = 0;
let stopCount = 0;
const pageSize = 100;
for (let offset = 0; ; offset += pageSize) {
  const { data, error } = await db.from('journeys').select('id,title,area,journey_stops(position,place)')
    .eq('status', 'published').order('id').range(offset, offset + pageSize - 1);
  if (error) throw new Error(`Unable to read published journeys: ${error.message}`);

  for (const { journey_stops: stops, ...journey } of data) {
    journeyCount++;
    stopCount += stops.length;
    const currentQueries = new Map(journeyMapQueries({ ...journey, stops }).map(({ position, query }) => [position, query]));
    for (const stop of stops) {
      // The old query uses the stored stop position for anchors and has no route-wide context.
      const [before] = previousRoute({ id: journey.id, stops: [stop] }).places;
      const after = currentQueries.get(stop.position);
      if (before !== after) changes.push({ title: journey.title, position: stop.position, before, after });
    }
  }
  if (data.length < pageSize) break;
}

const cell = value => String(value ?? '—').replaceAll('|', '\\|').replaceAll('\n', ' ');
console.log(`${journeyCount} published journeys, ${stopCount} stops, ${changes.length} changed queries.`);
console.log('| Journey | Stop | Old query | New query |');
console.log('| --- | ---: | --- | --- |');
for (const { title, position, before, after } of changes.sort((a, b) => a.title.localeCompare(b.title) || a.position - b.position)) {
  console.log(`| ${[title, position, before, after].map(cell).join(' | ')} |`);
}
