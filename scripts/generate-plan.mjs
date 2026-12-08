/**
 * Erzeugt den Wochenplan und schreibt ihn in die D1-Datenbank.
 *
 * Umgebungsvariablen:
 *   WEEK_START  Montag der Zielwoche (YYYY-MM-DD); Standard: automatisch (Fr–So → nächste Woche)
 *   FORCE=1     vorhandenen Plan der Woche überschreiben (sonst: überspringen)
 *   SEED        feste Zufallszahl (Standard: neu gewürfelt)
 *   NTFY_TOPIC  optional: Push-Benachrichtigung über ntfy.sh
 */
import { readFile, writeFile } from 'node:fs/promises';
import { d1, d1Batch } from './d1.mjs';
import { generatePlan, normalizeParams } from '../src/lib/generator.js';
import { buildGroups, buildPools, planMessages, parsePicks, applyPicks } from '../src/lib/gemini-plan.js';
import { askGemini } from '../src/lib/gemini.js';
import { replaceGroup } from '../src/lib/gemini-plan.js';
import { writeMessages, parseWritten, recordFromWritten, pseudoUrl } from '../src/lib/gemini-write.js';
import { compileBlocklist } from '../src/lib/blocklist.js';
import { selectKept, mergeKept } from '../src/lib/keep.js';
import { berlinToday, planningWeek, addDays, isValidISO, mondayOf, isoWeekNumber, formatShort } from '../src/lib/dates.js';

const rules = JSON.parse(await readFile(new URL('../config/rules.json', import.meta.url), 'utf8'));

const week = process.env.WEEK_START ? mondayOf(process.env.WEEK_START) : planningWeek();
if (!isValidISO(week)) {
  console.error(`Ungültiges Datum: ${process.env.WEEK_START}`);
  process.exit(1);
}
console.log(`Zielwoche: ${week} (KW ${isoWeekNumber(week)})`);

const existing = await d1('SELECT week_start FROM plans WHERE week_start = ?', [week]);
if (existing.length && process.env.FORCE !== '1') {
  console.log('Für diese Woche existiert bereits ein Plan – übersprungen (FORCE=1 zum Überschreiben).');
  process.exit(0);
}

// Parameter: Wochen-Override → Standard aus der App → Standard aus config/rules.json
const settingsRows = await d1('SELECT key, value FROM settings WHERE key IN (?, ?)', [`params:${week}`, 'defaults']);
const settings = Object.fromEntries(settingsRows.map((r) => [r.key, JSON.parse(r.value)]));
const defaults = normalizeParams(settings.defaults, rules.defaults);
const params = normalizeParams(settings[`params:${week}`], defaults);

// Rezepte ohne Zutatenlisten laden
const recipes = [];
for (let offset = 0; ; offset += 2000) {
  const rows = await d1(
    `SELECT id, title, source, minutes, effort, s_breakfast, s_lunch, s_snack, s_dinner, cold_ok, micro_ok,
            shelf_days, batch_ok, sweet, oats, fructose, cost, protein, dtype, leftover_ok, s_firma, rating, blocked
       FROM recipes WHERE blocked = 0 AND rating >= 0 ORDER BY id LIMIT 2000 OFFSET ?`,
    [offset],
  );
  recipes.push(...rows);
  if (rows.length < 2000) break;
}
console.log(`${recipes.length} nutzbare Rezepte geladen.`);
if (recipes.length < 40) {
  console.error('Zu wenige Rezepte – bitte zuerst den Import ausführen (mehrfach, bis mindestens ~300 Rezepte vorhanden sind).');
  process.exit(1);
}

const since = addDays(week, -7 * rules.no_repeat_weeks);
const recentRows = await d1('SELECT DISTINCT recipe_id FROM plan_items WHERE recipe_id IS NOT NULL AND week_start >= ? AND week_start < ?', [since, week]);
const recentIds = recentRows.map((r) => r.recipe_id);

// Beim Überschreiben: Frühstück/Mittag (und Firma) bis übermorgen bleiben wie sie sind
let kept = [];
if (existing.length && process.env.KEEP_DAYS !== '0') {
  const rows = await d1('SELECT day, slot, kind, recipe_id, title, servings, note, leftover FROM plan_items WHERE week_start = ?', [week]);
  kept = selectKept(rows, week, berlinToday(), Number(process.env.KEEP_DAYS) || 2);
  if (kept.length) console.log(`${kept.length} bestehende Einträge bis übermorgen bleiben erhalten.`);
}
const keptIds = kept.map((k) => k.recipe_id).filter(Boolean);
const avoidIds = [...recentIds, ...keptIds];

const seed = process.env.SEED ? Number(process.env.SEED) : Math.floor(Math.random() * 2 ** 31);
let { items, warnings, stats } = generatePlan({ recipes, params, rules, seed, recentIds: avoidIds });
items = mergeKept(items, kept);

// Gemini schreibt die Rezepte (Standard) oder wählt aus der Datenbank (GEMINI_PLAN_MODE=choose). Bei Fehlern bleibt der Plan unverändert.
async function saveWritten(rec, slotLabel) {
  const r = rec.row;
  const url = pseudoUrl(r.title);
  const now = new Date().toISOString();
  await d1(
    `INSERT OR IGNORE INTO recipes (url, source, title, image, servings, minutes, effort, ingredients,
      s_breakfast, s_lunch, s_snack, s_dinner, cold_ok, micro_ok, shelf_days, batch_ok, sweet, oats, fructose,
      cost, protein, dtype, leftover_ok, s_firma, raw_ctx, blocked, rating, imported_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [url, 'gemini', r.title, null, r.servings, r.minutes, r.effort, JSON.stringify(r.ingredients),
      r.s_breakfast, r.s_lunch, 0, r.s_dinner, r.cold_ok, r.micro_ok, r.shelf_days, r.batch_ok, r.sweet, r.oats, r.fructose,
      r.cost, r.protein, r.dtype, r.leftover_ok, r.s_firma, r.raw_ctx, 0, 0, now],
  );
  const row = (await d1('SELECT id, rating, blocked FROM recipes WHERE url = ?', [url]))[0];
  if (!row || row.blocked || row.rating < 0) return null; // früher gesperrt ("nie wieder")
  // Dasselbe Gericht kann in einem anderen Platz wiederverwendet werden: Platz-Flag ergänzen
  const col = { breakfast: 's_breakfast', lunch: 's_lunch', dinner: 's_dinner', firma: 's_firma' }[slotLabel];
  await d1(`UPDATE recipes SET ${col} = 1 WHERE id = ?`, [row.id]);
  try {
    await d1('CREATE TABLE IF NOT EXISTS recipe_steps (recipe_id INTEGER PRIMARY KEY, steps TEXT NOT NULL DEFAULT \'[]\')');
    await d1('INSERT OR REPLACE INTO recipe_steps (recipe_id, steps) VALUES (?, ?)', [row.id, JSON.stringify(rec.steps)]);
  } catch (e) {
    console.warn('Schritte nicht gespeichert: ' + e.message);
  }
  return row.id;
}

if (process.env.GEMINI_API_KEY && process.env.GEMINI_PLAN !== '0') {
  try {
    const titles = new Map(recipes.map((r) => [r.id, r.title]));
    const groups = buildGroups(items).filter((g) => !keptIds.includes(g.recipe_id));
    const histRows = await d1(
      `SELECT DISTINCT r.title FROM plan_items i JOIN recipes r ON r.id = i.recipe_id WHERE i.week_start >= ? AND i.week_start < ? AND i.leftover = 0 LIMIT 120`,
      [addDays(week, -35), week],
    );
    const history = histRows.map((r) => r.title);
    const favorites = recipes.filter((r) => r.rating > 0).slice(0, 30).map((r) => r.title);
    const rulesText = await readFile(new URL('../config/gemini-rules.md', import.meta.url), 'utf8');
    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || undefined;

    if (process.env.GEMINI_PLAN_MODE === 'choose') {
      const pools = buildPools(recipes, groups, avoidIds, seed);
      const text = await askGemini(planMessages({ rulesText, groups, pools, history, favorites, titleOf: (id) => titles.get(id) }), { apiKey, model, temperature: 0.7, timeoutMs: 90000 });
      const picks = parsePicks(text);
      if (!picks) throw new Error('Antwort nicht lesbar');
      const res = applyPicks(items, groups, pools, picks);
      items = res.items;
      console.log(`Gemini hat ${res.changes.length} Gericht(e) neu gewählt.`);
    } else {
      const compiled = compileBlocklist(JSON.parse(await readFile(new URL('../config/blocklist.json', import.meta.url), 'utf8')));
      const avoid = [];
      for (const slot of ['dinner', 'firma', 'lunch', 'breakfast']) {
        const gs = groups
          .filter((g) => g.slot === slot)
          .map((g) => ({ ...g, maxMinutes: slot === 'dinner' ? (g.days.some((d) => d <= 2) ? rules.weekday_dinner_max_minutes || 30 : rules.dinner_max_minutes) : 60 }));
        if (!gs.length) continue;
        let todo = gs;
        let rejected = [];
        for (let round = 0; round < 2 && todo.length; round++) {
          const text = await askGemini(writeMessages({ rulesText, slot, groups: todo, avoid, history, favorites, rejected }), { apiKey, model, temperature: 0.8, timeoutMs: 150000 });
          const written = parseWritten(text) || [];
          rejected = [];
          const done = new Set();
          for (const w of written) {
            const g = todo.find((x) => x.g === w.g);
            if (!g) continue;
            const rec = recordFromWritten(w, slot, compiled);
            if (!rec.ok) { rejected.push(`${w.title}: ${rec.reason}`); continue; }
            const id = await saveWritten(rec, slot);
            if (!id) continue;
            replaceGroup(items, g, id);
            g.recipe_id = id;
            avoid.push(w.title);
            done.add(g.g);
            console.log(`  ${slot} (${g.days.map((d) => ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'][d]).join('+')}): ${w.title}`);
          }
          todo = todo.filter((g) => !done.has(g.g));
        }
        if (todo.length) console.warn(`  ${todo.length} ${slot}-Platz/Plätze ohne gültiges Rezept – bisheriges Rezept bleibt.`);
      }
    }
  } catch (e) {
    console.warn(`Gemini-Auswahl übersprungen: ${e.message}`);
  }
}

const statements = [
  { sql: 'DELETE FROM plan_items WHERE week_start = ?', params: [week] },
  { sql: 'DELETE FROM plans WHERE week_start = ?', params: [week] },
  { sql: 'INSERT INTO plans (week_start, created_at, seed, params) VALUES (?,?,?,?)', params: [week, new Date().toISOString(), seed, JSON.stringify(params)] },
  ...items.map((i) => ({
    sql: 'INSERT INTO plan_items (week_start, day, slot, kind, recipe_id, title, servings, note, leftover) VALUES (?,?,?,?,?,?,?,?,?)',
    params: [week, i.day, i.slot, i.kind, i.recipe_id, i.recipe_id ? null : i.title, i.servings, i.note, i.leftover],
  })),
];
await d1Batch(statements);
await writeFile('plan-created.flag', week);

console.log(`Plan gespeichert: ${items.length} Einträge, Seed ${seed}, Haferbrei/Oats ${stats.oats}×, Vorbereitungsaufwand ca. ${stats.effort} min.`);
warnings.forEach((w) => console.warn('Warnung: ' + w));

if (process.env.NTFY_TOPIC) {
  try {
    await fetch(`https://ntfy.sh/${encodeURIComponent(process.env.NTFY_TOPIC)}`, {
      method: 'POST',
      headers: { Title: 'Essensplan fertig' },
      body: `Plan für KW ${isoWeekNumber(week)} (ab ${formatShort(week)}) ist bereit.${warnings.length ? ` ${warnings.length} Lücke(n).` : ''}`,
    });
  } catch (e) {
    console.warn('ntfy fehlgeschlagen: ' + e.message);
  }
}
