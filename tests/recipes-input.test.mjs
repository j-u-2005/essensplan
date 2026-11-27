import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileBlocklist } from '../src/lib/blocklist.js';
import { flagLines, replaceIngredient } from '../src/lib/substitutes.js';
import { extractFromHtml, ingredientsFromText } from '../src/lib/extract.js';

const compiled = compileBlocklist(JSON.parse(readFileSync(new URL('../config/blocklist.json', import.meta.url), 'utf8')));

test('Ersatz behält die Menge', () => {
  assert.equal(replaceIngredient('300 g Champignons', 'Zucchini'), '300 g Zucchini');
  assert.equal(replaceIngredient('1 Dose Kichererbsen', 'Linsen'), '1 Dose Linsen');
  assert.equal(replaceIngredient('Feta', 'Mozzarella'), 'Mozzarella');
});

test('gesperrte Zutaten bekommen Ersatzvorschläge', () => {
  const f = flagLines(['300 g Champignons', '200 g Reis', '100 g Feta'], false, compiled);
  assert.equal(f.length, 2);
  assert.deepEqual(f[0].options.map((o) => o.label), ['Zucchini', 'Aubergine', 'Räuchertofu', 'weglassen']);
  assert.equal(f[0].options[0].line, '300 g Zucchini');
  assert.equal(f[1].options[0].line, '100 g Mozzarella');
  assert.equal(f[0].options.at(-1).line, '');
});

test('Zutaten aus Instagram-/YouTube-Text', () => {
  const caption = `Mein Lieblings-Curry 🍛\n\nZutaten:\n• 200g rote Linsen\n• 1 Dose Kokosmilch\n• Salz, Pfeffer\n\nZubereitung:\nAlles kochen.`;
  assert.deepEqual(ingredientsFromText(caption), ['200g rote Linsen', '1 Dose Kokosmilch', 'Salz, Pfeffer']);
  assert.deepEqual(ingredientsFromText('Lecker!\n500 g Hack\n2 Zwiebeln\nViel Spaß'), ['500 g Hack', '2 Zwiebeln']);
});

test('JSON-LD-Rezeptseite wird gelesen', () => {
  const html = `<html><head><script type="application/ld+json">{"@type":"Recipe","name":"Linsen-Dal","recipeYield":"4","totalTime":"PT30M","recipeIngredient":["200 g Linsen","1 Dose Kokosmilch"]}</script></head></html>`;
  const r = extractFromHtml(html);
  assert.equal(r.title, 'Linsen-Dal');
  assert.equal(r.servings, 4);
  assert.equal(r.minutes, 30);
  assert.equal(r.ingredients.length, 2);
});

test('YouTube-Beschreibung als Quelle', () => {
  const desc = 'Zutaten:\\n200 g Nudeln\\n1 Glas Pesto\\n\\nZubereitung:\\nKochen';
  const html = `<title>Nudeln schnell - YouTube</title><script>var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":"${desc}"}};</script>`;
  const r = extractFromHtml(html);
  assert.equal(r.title, 'Nudeln schnell');
  assert.deepEqual(r.ingredients, ['200 g Nudeln', '1 Glas Pesto']);
});
