/**
 * Gemini schreibt vollständige Rezepte für die Plätze der Woche (wie früher ChatGPT im Make-Prompt).
 * Jedes Rezept wird gegen die Sperrliste geprüft, klassifiziert und als Datenbank-Zeile aufbereitet.
 */
import { parseIngredient } from './ingredients.js';
import { classifyRecipe, rawContext } from './classify.js';
import { checkRecipe } from './blocklist.js';

const DAY = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const SLOT_CODE = { breakfast: 'B', lunch: 'L', dinner: 'D', firma: 'F' };

const WRITE_RULES = `AUFGABE: Schreibe für jeden Platz ein vollständiges, echtes Rezept.
- Ein richtiges, bekanntes Gericht mit appetitlichem Namen (kein Fantasiename, keine Experimente), komplett mit Hauptkomponente UND Beilage. Niemals nur Dip, Sauce, Teig, Beilage, Getränk, Dessert oder Gebäck-Grundrezept.
- Handelsübliche Zutaten, Mengen für "portionen" Portionen. Jede Zutat mit Menge und metrischer Einheit (g, ml, EL, TL, Stück, Prise), auch Öl, Salz, Pfeffer, Gewürze, Brühe.
- Höchstens 6 kurze Schritte mit Temperatur und Zeit. Halte die Aktivzeit klein, Vorbereitbares nach vorn.
- Berücksichtige "tage" (an diesen Wochentagen wird gegessen) und "max_minuten".
- Alle Gerichte der Woche müssen sich in Küche, Eiweißquelle, Beilage und Soße unterscheiden. Nichts aus bereits_gewaehlt oder historie wiederholen.
Antworte NUR mit JSON:
{"recipes":[{"g":"g1","title":"...","kueche":"...","minuten":35,"portionen":4,"haltbar_tage":3,"zutaten":["500 g Hähnchenbrustfilet","..."],"schritte":["..."]}]}`;

export function writeMessages({ rulesText, slot, groups, avoid, history, favorites, rejected = [] }) {
  const user = {
    slot,
    plaetze: groups.map((g) => ({
      g: g.g,
      tage: g.days.map((d) => DAY[d]).join('+'),
      personen: g.persons,
      portionen: 4,
      max_minuten: g.maxMinutes,
    })),
    bereits_gewaehlt: avoid,
    historie: history,
    favoriten: favorites,
    ...(rejected.length ? { abgelehnt_schreibe_neu: rejected } : {}),
  };
  return [
    { role: 'system', content: `${rulesText}\n\n${WRITE_RULES}` },
    { role: 'user', content: JSON.stringify(user) },
  ];
}

const lineOf = (x) => String(x ?? '').replace(/\s+/gu, ' ').trim();

export function parseWritten(text) {
  if (text && typeof text === 'object') text = JSON.stringify(text);
  const m = String(text ?? '').match(/\{[\s\S]*\}/u);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch { return null; }
  if (!Array.isArray(j.recipes)) return null;
  const out = [];
  for (const r of j.recipes) {
    const title = lineOf(r?.title).slice(0, 120);
    const ingredients = (Array.isArray(r?.zutaten) ? r.zutaten : []).map(lineOf).filter(Boolean).slice(0, 40);
    const steps = (Array.isArray(r?.schritte) ? r.schritte : []).map(lineOf).filter(Boolean).slice(0, 12);
    if (typeof r?.g !== 'string' || title.length < 3 || ingredients.length < 4 || steps.length < 2) continue;
    out.push({
      g: r.g,
      title,
      cuisine: lineOf(r.kueche).slice(0, 40),
      minutes: Math.min(240, Math.max(5, Math.round(Number(r.minuten)) || 30)),
      servings: Math.min(12, Math.max(1, Math.round(Number(r.portionen)) || 4)),
      keeps: Math.min(7, Math.max(1, Math.round(Number(r.haltbar_tage)) || 0)) || null,
      ingredients,
      steps,
    });
  }
  return out;
}

/** Prüft und klassifiziert; liefert {ok:true,row,steps} oder {ok:false,reason}. */
export function recordFromWritten(w, slot, compiledBlocklist) {
  const rc = rawContext(w.title, []);
  const verdict = checkRecipe({ title: w.title, ingredients: w.ingredients, rawContext: rc }, compiledBlocklist);
  if (verdict.blocked) return { ok: false, reason: verdict.reasons.join(', ') };
  const cls = classifyRecipe({ title: w.title, ingredients: w.ingredients, minutes: w.minutes, categories: [], keywords: [] });
  const code = SLOT_CODE[slot];
  const has = (c) => (code === c ? 1 : 0);
  return {
    ok: true,
    steps: w.steps,
    row: {
      title: w.title,
      servings: w.servings,
      minutes: w.minutes,
      effort: cls.effort,
      ingredients: w.ingredients.map(parseIngredient),
      s_breakfast: has('B'), s_lunch: has('L'), s_snack: 0, s_dinner: has('D'), s_firma: has('F'),
      cold_ok: cls.cold_ok, micro_ok: cls.micro_ok,
      shelf_days: w.keeps ?? cls.shelf_days,
      batch_ok: cls.batch_ok, sweet: cls.sweet, oats: cls.oats, fructose: cls.fructose,
      cost: cls.cost, protein: cls.protein, dtype: cls.dtype, leftover_ok: cls.leftover_ok,
      raw_ctx: rc ? 1 : 0,
    },
  };
}

/** Stabile Pseudo-URL je Titel, damit gleiche Gerichte nicht doppelt gespeichert werden. */
export function pseudoUrl(title) {
  const slug = title.toLowerCase().replace(/ä/gu, 'ae').replace(/ö/gu, 'oe').replace(/ü/gu, 'ue').replace(/ß/gu, 'ss').replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '').slice(0, 60);
  return `gemini:${slug}`;
}
