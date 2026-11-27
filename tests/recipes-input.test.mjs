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

import { titleFromText, instagramEmbedUrl, instagramCaption, htmlToText } from '../src/lib/extract.js';

test('Titel wird automatisch aus eingefügtem Text gebildet', () => {
  const caption = '🍛 Cremiges Linsen-Curry in 20 Minuten! #mealprep #rezept\n\nZutaten:\n• 200g rote Linsen\n• 1 Dose Kokosmilch';
  assert.equal(titleFromText(caption, ingredientsFromText(caption)), 'Cremiges Linsen-Curry in 20 Minuten');
  assert.equal(titleFromText('Zutaten:\n200 g Hack\n1 Dose Tomaten', ['200 g Hack', '1 Dose Tomaten']), 'Rezept mit Hack');
  assert.equal(titleFromText('', []), 'Neues Rezept');
});

test('Instagram: Embed-Link und Beschreibung', () => {
  assert.equal(instagramEmbedUrl('https://www.instagram.com/reel/CxYz123/?igsh=abc'), 'https://www.instagram.com/reel/CxYz123/embed/captioned/');
  assert.equal(instagramEmbedUrl('https://www.instagram.com/someuser/p/AbC_9/'), 'https://www.instagram.com/p/AbC_9/embed/captioned/');
  assert.equal(instagramEmbedUrl('https://example.com/p/abc'), null);
  const html = `<div class="Caption"><a class="CaptionUsername">chefuser</a><br>Nudelauflauf für die Woche 🍝<br>Zutaten:<br>300 g Nudeln<br>200 g Schinken<br>Zubereitung:<br>Backen<div class="CaptionComments">View all 12 comments</div></div>`;
  const r = extractFromHtml(html, 'https://www.instagram.com/p/x/');
  assert.equal(r.title, 'Nudelauflauf für die Woche');
  assert.deepEqual(r.ingredients, ['300 g Nudeln', '200 g Schinken']);
});

test('Instagram og:description mit Beschreibung in Anführungszeichen', () => {
  const html = '<meta property="og:description" content="120 likes, 4 comments - chef on Nov 1: &quot;Hähnchen-Reis-Pfanne\n\nZutaten:\n500 g Hähnchen\n300 g Reis&quot;.">';
  assert.equal(instagramCaption(html).includes('300 g Reis'), true);
});

test('Seite ohne JSON-LD: Microdata und Seitentext', () => {
  const micro = '<h1>Kürbissuppe</h1><li itemprop="recipeIngredient">500 g Kürbis</li><li itemprop="recipeIngredient">1 l Brühe</li>';
  const r1 = extractFromHtml(micro);
  assert.equal(r1.title, 'Kürbissuppe');
  assert.equal(r1.ingredients.length, 2);
  const plain = '<title>Omas Gulasch | Blog</title><h2>Zutaten</h2><ul><li>500 g Rindfleisch</li><li>2 Paprika</li></ul><h2>Zubereitung</h2><p>Kochen</p>';
  const r2 = extractFromHtml(plain);
  assert.deepEqual(r2.ingredients, ['500 g Rindfleisch', '2 Paprika']);
  assert.equal(htmlToText('<p>a</p><p>b</p>'), 'a\nb');
});
