import assert from 'node:assert/strict';
import test from 'node:test';
import { moduleLoader } from './helpers/module-loader.mjs';

async function loadThemeService(client, warnings) {
  return moduleLoader('utils/supabase/journeys.ts', {
    console: { warn: message => warnings.push(message) },
    './server': { createClient() {} },
    '@supabase/supabase-js': { createClient: () => client },
    '../ai/gemini': { configuredModel() {}, configuredFallbackModel() {}, generateJourneyText() {} },
    '../ai/unsplash': { searchJourneyImages() {}, trackPublishedPhoto() {} },
  });
}

test('Create reads active database themes in sort order with title as a tiebreaker', async () => {
  const rows = [
    { kind: 'theme', is_active: true, sort_order: 4, term: 'Zebra', description: null },
    { kind: 'theme', is_active: true, sort_order: 4, term: 'Astoria', description: 'Go north.' },
    { kind: 'theme', is_active: true, sort_order: 2, term: 'Queens', description: 'Start here.' },
    { kind: 'theme', is_active: false, sort_order: 1, term: 'Hidden' },
    { kind: 'vibe', is_active: true, sort_order: 0, term: 'History' },
  ];
  const filters = [];
  const sorts = [];
  const warnings = [];
  const query = {
    select(fields) { assert.equal(fields, 'term,description'); return query; },
    eq(field, value) { filters.push([field, value]); return query; },
    order(field) { sorts.push(field); return query; },
    then(resolve) {
      const data = rows.filter(row => filters.every(([field, value]) => row[field] === value)).sort((a, b) => {
        for (const key of sorts) {
          if (a[key] < b[key]) return -1;
          if (a[key] > b[key]) return 1;
        }
        return 0;
      });
      resolve({ data, error: null });
    },
  };
  const service = await loadThemeService({ from(table) { assert.equal(table, 'terms'); return query; } }, warnings);
  assert.deepEqual(Array.from(await service.getCreateThemes(), theme => [theme.title, theme.line]), [
    ['Queens', 'Start here.'], ['Astoria', 'Go north.'], ['Zebra', ''],
  ]);
  assert.deepEqual(sorts, ['sort_order', 'term']);
  assert.deepEqual(warnings, []);
});

test('an empty result or read failure logs once and uses the seven fallback themes', async () => {
  const fallback = (await moduleLoader('utils/journeys/themes.ts')).THEMES;
  for (const response of [{ data: [], error: null }, { data: null, error: { code: 'failure' } }, new Error('offline')]) {
    const warnings = [];
    const query = { select: () => query, eq: () => query, order: () => query,
      then(resolve, reject) { if (response instanceof Error) reject(response); else resolve(response); } };
    const service = await loadThemeService({ from: () => query }, warnings);
    assert.equal(JSON.stringify(await service.getCreateThemes()), JSON.stringify(fallback));
    assert.equal(warnings.length, 1);
  }
});

test('selected and typed ideas share a 200 code-point limit', async () => {
  const { themeIdea, truncateWildIdea } = await moduleLoader('utils/journeys/themes.ts');
  assert.equal(themeIdea({ title: 'Explore', line: '' }), 'Explore');
  assert.equal(themeIdea({ title: 'Explore', line: 'Take the train.' }), 'Explore — Take the train.');
  const long = '🌆'.repeat(300);
  assert.equal(themeIdea({ title: 'Explore', line: long }), truncateWildIdea(`Explore — ${long}`));
  assert.equal(Array.from(themeIdea({ title: 'Explore', line: long })).length, 200);
  assert.ok(themeIdea({ title: 'Explore', line: long }).endsWith('🌆'));
});
