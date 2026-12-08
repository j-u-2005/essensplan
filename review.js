/**
 * KI-Prüfung importierter Rezepte (nur Einschränken, nie Erweitern).
 * Reine Funktionen, damit sie ohne Netzwerk testbar sind.
 */
export const REVIEW_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';

export const REVIEW_PROMPT = `Du prüfst ein Rezept für einen Wochenplan einer Einzelperson in Deutschland.
Erfinde nichts, bewerte nur, was im Rezept steht. Antworte AUSSCHLIESSLICH mit JSON:
{"dish":bool,"quality":1-5,"exotic":1-5,"warm_dinner":bool,"mealprep_lunch":bool,"sweet_breakfast":bool,"reason":"max 12 Wörter"}
Regeln:
- dish: true nur bei einem echten, vollständigen Gericht (nicht Dip, Sauce, Getränk, Teig, Beilage allein, Gebäck-Grundrezept, Deko, Snack).
- quality: 5 = alltagstauglich, klar, gut nachkochbar; 1 = unbrauchbar, absurd, kaum Zutaten, Werbung oder Kuriosität.
- exotic: 1 = deutsche Hausmannskost/Pasta/Ofengericht; 5 = sehr ausgefallene oder schwer beschaffbare Zutaten.
- warm_dinner: warmes Abendessen, das man abends kocht.
- mealprep_lunch: lässt sich gut vorkochen, 3-4 Tage im Kühlschrank halten und kalt oder in der Mikrowelle essen.
- sweet_breakfast: süßes Frühstück (Porridge, Overnight Oats, Joghurt, Pancakes, Müsli), das sich vorbereiten lässt.`;

const bool = (v) => v === true || v === 'true' || v === 1;
const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(5, Math.max(1, Math.round(n))) : d;
};

/** Antworttext der KI -> Bewertung oder null */
export function parseReview(text) {
  if (text && typeof text === 'object') text = JSON.stringify(text);
  const m = String(text ?? '').match(/\{[\s\S]*\}/u);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[0]); } catch { return null; }
  if (typeof j !== 'object' || j === null || !('dish' in j)) return null;
  return {
    dish: bool(j.dish),
    quality: num(j.quality, 1),
    exotic: num(j.exotic, 5),
    warm_dinner: bool(j.warm_dinner),
    mealprep_lunch: bool(j.mealprep_lunch),
    sweet_breakfast: bool(j.sweet_breakfast),
    reason: String(j.reason ?? '').slice(0, 160),
  };
}

export function reviewMessages(r) {
  const ing = (r.ingredients || []).slice(0, 30).join(', ');
  const user = `Titel: ${r.title}\nZeit: ${r.minutes ?? '?'} min\nZutaten: ${ing}`;
  return [{ role: 'system', content: REVIEW_PROMPT }, { role: 'user', content: user }];
}

/** Die KI darf Zuordnungen nur streichen. Gibt 0/1-Flags zurück. */
export function reviewFlags(review) {
  const ok = review.dish && review.quality >= 3;
  return {
    s_breakfast: ok && review.sweet_breakfast ? 1 : 0,
    s_lunch: ok && review.mealprep_lunch ? 1 : 0,
    s_dinner: ok && review.warm_dinner && review.exotic <= 3 ? 1 : 0,
    s_firma: ok && review.mealprep_lunch ? 1 : 0,
  };
}

/** Bestehende Flags mit KI-Flags verknüpfen (UND) */
export function applyReview(flags, review) {
  if (!review) return flags;
  const f = reviewFlags(review);
  return {
    ...flags,
    s_breakfast: flags.s_breakfast && f.s_breakfast ? 1 : 0,
    s_lunch: flags.s_lunch && f.s_lunch ? 1 : 0,
    s_dinner: flags.s_dinner && f.s_dinner ? 1 : 0,
    s_firma: flags.s_firma && f.s_firma ? 1 : 0,
  };
}
