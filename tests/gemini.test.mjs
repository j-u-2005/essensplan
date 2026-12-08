import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { toGeminiRequest, geminiText, askGemini } from '../src/lib/gemini.js';
import { buildGroups, buildPools, planMessages, parsePicks, applyPicks } from '../src/lib/gemini-plan.js';
import { compileBlocklist, checkRecipe } from '../src/lib/blocklist.js';

const ok = (text) => async () => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });
const err = (status, message) => async () => ({ ok: false, status, json: async () => ({ error: { message } }) });
const noSleep = async () => {};

test('Request: System getrennt, JSON-Modus', () => {
  const r = toGeminiRequest([{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }]);
  assert.equal(r.systemInstruction.parts[0].text, 'S');
  assert.equal(r.contents.length, 1);
  assert.equal(r.generationConfig.responseMimeType, 'application/json');
  assert.equal(geminiText({ candidates: [{ content: { parts: [{ text: 'a' }, { text: 'b' }] } }] }), 'ab');
});

test('askGemini: Erfolg, Modellwechsel bei 404, Kontingentfehler bei 429', async () => {
  assert.equal(await askGemini([], { apiKey: 'k', fetchImpl: ok('{"x":1}'), sleep: noSleep }), '{"x":1}');
  const seen = [];
  const f = async (url) => { seen.push(url); return seen.length === 1 ? err(404, 'weg')() : ok('ja')(); };
  assert.equal(await askGemini([], { apiKey: 'k', fetchImpl: f, sleep: noSleep }), 'ja');
  assert.notEqual(seen[0], seen[1]);
  await assert.rejects(() => askGemini([], { apiKey: 'k', model: 'm', fetchImpl: err(429, 'quota'), sleep: noSleep }), (e) => e.quota === true);
  await assert.rejects(() => askGemini([], { apiKey: 'k', model: 'm', fetchImpl: err(403, 'key'), sleep: noSleep }), (e) => e.status === 403);
  await assert.rejects(() => askGemini([], { fetchImpl: ok('x') }), /GEMINI_API_KEY/u);
});

const recipes = [1, 2, 3, 4, 5, 6].map((id) => ({ id, title: `R${id}`, minutes: 30, s_dinner: 1, s_lunch: 1, s_breakfast: 1, s_firma: 1, blocked: 0, rating: id === 6 ? 1 : 0 }));
const items = [
  { day: 3, slot: 'dinner', kind: 'recipe', recipe_id: 1, servings: 4, leftover: 0 },
  { day: 4, slot: 'lunch', kind: 'recipe', recipe_id: 1, servings: 1, leftover: 1 },
  { day: 4, slot: 'dinner', kind: 'recipe', recipe_id: 2, servings: 4, leftover: 0 },
  { day: 0, slot: 'lunch', kind: 'recipe', recipe_id: 3, servings: 1, leftover: 0 },
  { day: 1, slot: 'lunch', kind: 'recipe', recipe_id: 3, servings: 1, leftover: 0 },
];

test('Gruppen: gleiche Rezepte zusammen, Reste nicht eigene Gruppe', () => {
  const g = buildGroups(items);
  assert.equal(g.length, 3);
  assert.deepEqual(g.find((x) => x.recipe_id === 3).days, [0, 1]);
});

test('Pools enthalten aktuelle Wahl, keine kürzlich genutzten', () => {
  const g = buildGroups(items);
  const pools = buildPools(recipes, g, [5], 42);
  assert.ok(pools.dinner.some((r) => r.id === 1));
  assert.ok(!pools.dinner.some((r) => r.id === 5));
});

test('parsePicks und applyPicks: nur Kandidaten, keine Dopplung, Rest zieht mit', () => {
  const g = buildGroups(items);
  const pools = buildPools(recipes, g, [], 1);
  const picks = parsePicks('```json\n{"picks":[{"g":"g1","id":6,"why":"neu"},{"g":"g2","id":2},{"g":"g3","id":999},{"g":"g9","id":4}]}\n```');
  assert.equal(picks.length, 4);
  const res = applyPicks(items, g, pools, picks);
  assert.equal(res.changes.length, 1);
  assert.equal(res.items[0].recipe_id, 6);
  assert.equal(res.items[1].recipe_id, 6); // Rest vom Abendessen folgt
  assert.equal(res.items[3].recipe_id, 3); // ungültige ID verworfen
  assert.equal(items[0].recipe_id, 1); // Original unverändert
  assert.equal(parsePicks('kein json'), null);
});

test('planMessages: Regeln im System, Plätze im User', async () => {
  const g = buildGroups(items);
  const rulesText = await readFile(new URL('../config/gemini-rules.md', import.meta.url), 'utf8');
  const m = planMessages({ rulesText, groups: g, pools: buildPools(recipes, g, [], 1), history: ['Alt'], favorites: [], titleOf: (id) => `R${id}` });
  assert.match(m[0].content, /Linsen/u);
  assert.match(m[1].content, /"historie_letzte_wochen":\["Alt"\]/u);
});

test('Sperrliste: Linsen und Polenta', async () => {
  const bl = compileBlocklist(JSON.parse(await readFile(new URL('../config/blocklist.json', import.meta.url), 'utf8')));
  assert.equal(checkRecipe({ title: 'Linsen-Dal', ingredients: ['200 g rote Linsen'] }, bl).blocked, true);
  assert.equal(checkRecipe({ title: 'Cremige Polenta', ingredients: ['150 g Polenta'] }, bl).blocked, true);
  assert.equal(checkRecipe({ title: 'Nudeln mit Hack', ingredients: ['300 g Nudeln', '300 g Hack'] }, bl).blocked, false);
});
