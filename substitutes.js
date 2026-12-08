/**
 * Ersatzvorschläge für Zutaten, die auf der Sperrliste stehen (Schlüssel = id aus config/blocklist.json).
 * Die Auswahl ist bewusst alltagstauglich: Textur/Funktion der Zutat bleibt ähnlich, nichts Ausgefallenes.
 */
import { checkRecipe } from './blocklist.js';
import { parseIngredient } from './ingredients.js';

export const SUBSTITUTES = {
  fisch: ['Hähnchenbrust', 'Tofu'],
  meeresfruechte: ['Hähnchenbrust', 'Tofu'],
  huettenkaese: ['Frischkäse', 'Quark'],
  ziegenkaese: ['Mozzarella', 'Frischkäse'],
  feta: ['Mozzarella', 'Frischkäse'],
  pilze: ['Zucchini', 'Aubergine', 'Räuchertofu'],
  'kraeftiger-kaese': ['milder Gouda', 'Mozzarella'],
  senf: ['Zitronensaft'],
  oliven: ['Gewürzgurke'],
  artischocke: ['grüne Bohnen', 'Zucchini'],
  kichererbsen: ['Kartoffeln', 'Mais', 'Räuchertofu'],
  'rote-bohnen': ['Mais', 'Kartoffeln'],
  'weisse-bohnen': ['Kartoffeln', 'Reis'],
  mango: ['Ananas', 'Pfirsich'],
  rosenkohl: ['Brokkoli', 'Blumenkohl'],
  'rohe-tomaten': ['Gurke', 'Karotte'],
  'rohe-zwiebeln': ['Schnittlauch'],
  'paprika-gross': ['Karotte', 'Zucchini'],
  'roher-apfelsaft': ['Wasser'],
  spargel: ['Brokkoli', 'grüne Bohnen', 'Zucchini'],
};

const fmt = (n) => String(Math.round(n * 100) / 100).replace('.', ',');

/** Zeile mit gleicher Menge, aber anderer Zutat: "300 g Champignons" + "Zucchini" → "300 g Zucchini" */
export function replaceIngredient(line, name) {
  const p = parseIngredient(line);
  return [p.a !== null && p.a !== undefined ? fmt(p.a) : null, p.u, name].filter(Boolean).join(' ');
}

/**
 * Prüft jede Zutatenzeile einzeln gegen die Sperrliste.
 * → [{ line, labels: string[], options: [{ label, line }] }]  (options enthält immer „weglassen“ mit line: '')
 */
export function flagLines(lines, rawCtx, compiled) {
  const out = [];
  for (const line of lines) {
    const res = checkRecipe({ title: '', ingredients: [line], rawContext: rawCtx }, compiled);
    if (!res.blocked) continue;
    const ids = compiled.filter((e) => res.reasons.includes(e.label)).map((e) => e.id);
    const names = [...new Set(ids.flatMap((id) => SUBSTITUTES[id] || []))];
    out.push({
      line,
      labels: res.reasons,
      options: [...names.map((n) => ({ label: n, line: replaceIngredient(line, n) })), { label: 'weglassen', line: '' }],
    });
  }
  return out;
}
