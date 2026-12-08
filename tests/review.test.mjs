import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReview, reviewFlags, applyReview, reviewMessages } from '../src/lib/review.js';
import { askAi } from '../scripts/ai-review.mjs';

const good = '{"dish":true,"quality":4,"exotic":2,"warm_dinner":true,"mealprep_lunch":false,"sweet_breakfast":false,"reason":"Ofengericht"}';

test('parseReview liest JSON auch mit Text drumherum', () => {
  const r = parseReview('Hier: ```json\n' + good + '\n```');
  assert.equal(r.dish, true);
  assert.equal(r.quality, 4);
  assert.equal(parseReview('kein json'), null);
  assert.equal(parseReview('{"x":1}'), null);
});

test('reviewFlags: Qualität < 3 oder kein Gericht streicht alles', () => {
  assert.deepEqual(reviewFlags(parseReview(good)), { s_breakfast: 0, s_lunch: 0, s_dinner: 1, s_firma: 0 });
  assert.equal(reviewFlags({ ...parseReview(good), quality: 2 }).s_dinner, 0);
  assert.equal(reviewFlags({ ...parseReview(good), dish: false }).s_dinner, 0);
  assert.equal(reviewFlags({ ...parseReview(good), exotic: 4 }).s_dinner, 0);
});

test('applyReview erweitert nie', () => {
  const rev = { dish: true, quality: 5, exotic: 1, warm_dinner: true, mealprep_lunch: true, sweet_breakfast: true, reason: '' };
  const out = applyReview({ s_breakfast: 0, s_lunch: 1, s_dinner: 0, s_firma: 0, s_snack: 1 }, rev);
  assert.deepEqual(out, { s_breakfast: 0, s_lunch: 1, s_dinner: 0, s_firma: 0, s_snack: 1 });
  assert.equal(applyReview({ s_lunch: 1 }, null).s_lunch, 1);
});

test('reviewMessages enthält Titel und Zutaten', () => {
  const m = reviewMessages({ title: 'Lasagne', minutes: 60, ingredients: ['500 g Hack'] });
  assert.match(m[1].content, /Lasagne/u);
  assert.match(m[1].content, /Hack/u);
});

test('askAi: Antwort und Kontingentfehler', async () => {
  process.env.CF_ACCOUNT_ID = 'a'; process.env.CF_API_TOKEN = 't';
  const ok = async () => ({ ok: true, status: 200, json: async () => ({ success: true, result: { response: good } }) });
  assert.equal(await askAi([], ok), good);
  const quota = async () => ({ ok: false, status: 429, json: async () => ({ success: false, errors: [{ message: 'daily neurons limit' }] }) });
  await assert.rejects(() => askAi([], quota), (e) => e.quota === true);
});

import { slugOf, parseScout, scoutMessages } from '../src/lib/scout.js';
test('scout: Slug, Parsing, ungültige Nummern ignoriert', () => {
  const urls = ['https://x.de/rezepte/linsen-curry-12345678.html', 'https://x.de/rezepte/mojito'];
  assert.equal(slugOf(urls[0]), 'linsen curry');
  assert.match(scoutMessages(urls)[1].content, /1\. linsen curry/u);
  assert.deepEqual(parseScout('{"keep":[1,7,"2",1]}', urls), urls);
  assert.equal(parseScout('nix', urls), null);
});
