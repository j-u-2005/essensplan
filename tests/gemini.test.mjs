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

import { selectKept, mergeKept } from '../src/lib/keep.js';
test('Behalten: Frühstück/Mittag bis übermorgen, Rest vom Abend zieht Abendessen mit', () => {
  const week = '2026-12-07'; // Mo
  const rows = [
    { day: 0, slot: 'breakfast', recipe_id: 1, leftover: 0 },
    { day: 2, slot: 'breakfast', recipe_id: 2, leftover: 0 }, // Mi = morgen
    { day: 3, slot: 'lunch', recipe_id: 3, leftover: 1 },     // Do = übermorgen, Rest
    { day: 2, slot: 'dinner', recipe_id: 3, leftover: 0 },    // Quelle des Rests
    { day: 3, slot: 'dinner', recipe_id: 4, leftover: 0 },    // Do Abend: neu
    { day: 4, slot: 'breakfast', recipe_id: 5, leftover: 0 }, // Fr: neu
  ];
  const kept = selectKept(rows, week, '2026-12-08');
  assert.deepEqual(kept.map((k) => `${k.day}:${k.slot}`).sort(), ['0:breakfast', '2:breakfast', '2:dinner', '3:lunch']);
  const merged = mergeKept([{ day: 2, slot: 'breakfast', recipe_id: 9 }, { day: 4, slot: 'breakfast', recipe_id: 8 }, { day: 3, slot: 'dinner', recipe_id: 7 }], kept);
  assert.equal(merged.find((i) => i.day === 2 && i.slot === 'breakfast').recipe_id, 2);
  assert.equal(merged.filter((i) => i.day === 2 && i.slot === 'breakfast').length, 1);
  assert.ok(merged.some((i) => i.recipe_id === 8));
  assert.deepEqual(selectKept(rows, '2026-12-14', '2026-12-08'), []); // Folgewoche: nichts
});

import { parseWritten, recordFromWritten, pseudoUrl, writeMessages } from '../src/lib/gemini-write.js';
import { replaceGroup } from '../src/lib/gemini-plan.js';
const bl = compileBlocklist(JSON.parse(await readFile(new URL('../config/blocklist.json', import.meta.url), 'utf8')));
const good = { g: 'g1', title: 'Cremige Hähnchen-Gemüse-Pfanne mit Reis', kueche: 'deutsch', minuten: 30, portionen: 4, haltbar_tage: 3,
  zutaten: ['500 g Hähnchenbrustfilet', '300 g Reis', '2 Karotten', '200 ml Sahne', '2 EL Öl', '1 TL Salz'], schritte: ['Reis kochen.', 'Hähnchen anbraten, Gemüse dazu, Sahne einrühren.'] };

test('parseWritten: gültig, zu kurz verworfen', () => {
  const r = parseWritten(JSON.stringify({ recipes: [good, { g: 'g2', title: 'Nur Soße', zutaten: ['1 EL Öl'], schritte: ['x'] }] }));
  assert.equal(r.length, 1);
  assert.equal(r[0].servings, 4);
  assert.equal(parseWritten('nix'), null);
});

test('recordFromWritten: Platz-Flag, Sperrliste', () => {
  const w = parseWritten(JSON.stringify({ recipes: [good] }))[0];
  const rec = recordFromWritten(w, 'dinner', bl);
  assert.equal(rec.ok, true);
  assert.equal(rec.row.s_dinner, 1);
  assert.equal(rec.row.s_lunch, 0);
  assert.equal(rec.row.shelf_days, 3);
  assert.equal(rec.row.ingredients.length, 6);
  const bad = parseWritten(JSON.stringify({ recipes: [{ ...good, zutaten: [...good.zutaten, '200 g rote Linsen'] }] }))[0];
  const r2 = recordFromWritten(bad, 'dinner', bl);
  assert.equal(r2.ok, false);
  assert.match(r2.reason, /Linsen/u);
});

test('pseudoUrl, replaceGroup, writeMessages', () => {
  assert.equal(pseudoUrl('Käse-Spätzle & Co'), 'gemini:kaese-spaetzle-co');
  const its = [{ recipe_id: 1, slot: 'dinner', leftover: 0 }, { recipe_id: 1, slot: 'lunch', leftover: 1 }, { recipe_id: 1, slot: 'lunch', leftover: 0 }];
  replaceGroup(its, { slot: 'dinner', recipe_id: 1 }, 9);
  assert.deepEqual(its.map((i) => i.recipe_id), [9, 9, 1]);
  const m = writeMessages({ rulesText: 'R', slot: 'dinner', groups: [{ g: 'g1', days: [3], persons: 4, maxMinutes: 40 }], avoid: [], history: [], favorites: [] });
  assert.match(m[0].content, /vollständiges, echtes Rezept/u);
  assert.match(m[1].content, /"tage":"Do"/u);
});
