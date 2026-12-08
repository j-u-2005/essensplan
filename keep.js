import { addDays } from './dates.js';

const KEEP_SLOTS = ['breakfast', 'lunch', 'firma'];

/**
 * Welche bestehenden Einträge bleiben beim Neuerzeugen erhalten?
 * Frühstück, Mittag und Firmenessen aller Tage bis einschließlich "übermorgen" (heute + daysAhead).
 * Ist ein Mittag ein Rest vom Vortags-Abendessen, bleibt auch dieses Abendessen.
 */
export function selectKept(rows, week, today, daysAhead = 2) {
  const until = addDays(today, daysAhead);
  const kept = rows.filter((r) => KEEP_SLOTS.includes(r.slot) && addDays(week, r.day) <= until);
  for (const k of [...kept]) {
    if (!k.leftover || !k.recipe_id) continue;
    const src = rows.find((r) => r.slot === 'dinner' && r.recipe_id === k.recipe_id && !r.leftover && r.day <= k.day);
    if (src && !kept.includes(src)) kept.push(src);
  }
  return kept;
}

/** Neu erzeugte Einträge ohne die Plätze der behaltenen, plus die behaltenen. */
export function mergeKept(generated, kept) {
  const taken = new Set(kept.map((k) => `${k.day}:${k.slot}`));
  return [...kept.map((k) => ({ ...k })), ...generated.filter((i) => !taken.has(`${i.day}:${i.slot}`))];
}
