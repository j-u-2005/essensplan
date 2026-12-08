/** KI-Vorauswahl: aus URL-Slugs der Sitemaps die vielversprechenden Alltagsgerichte wählen. */
export const SCOUT_PROMPT = `Du wählst aus einer Liste von Rezept-URL-Namen die aus, die zu einem Wochenplan einer Einzelperson in Deutschland passen:
- warme, nicht zu exotische Abendessen (Pasta, Ofengerichte, Aufläufe, Pfannen, Suppen, Currys, Bowls)
- meal-prep-taugliche Mittagessen (halten 3-4 Tage, kalt oder aus der Mikrowelle)
- süße, vorbereitbare Frühstücke (Overnight Oats, Porridge, Chia, Joghurt, Pancakes, Müsli)
Nicht wählen: Getränke, Cocktails, Dips, Saucen, Teige, Gebäck, Torten, Menüs, Fisch, Meeresfrüchte, Pilze, Exotisches, Sammlungen ("die besten ...", "10 Ideen").
Antworte NUR mit JSON: {"keep":[Nummern]}`;

export const slugOf = (u) => {
  try {
    const p = new URL(u).pathname.split('/').filter(Boolean).pop() || u;
    return decodeURIComponent(p).replace(/\.(html?|php)$/u, '').replace(/[-_]+/gu, ' ').replace(/\b\d{5,}\b/gu, '').trim().slice(0, 80);
  } catch { return String(u).slice(0, 80); }
};

export function scoutMessages(urls) {
  const list = urls.map((u, i) => `${i + 1}. ${slugOf(u)}`).join('\n');
  return [{ role: 'system', content: SCOUT_PROMPT }, { role: 'user', content: list }];
}

/** Antworttext -> Array der gewählten URLs (nur gültige Nummern) */
export function parseScout(text, urls) {
  if (text && typeof text === 'object') text = JSON.stringify(text);
  const m = String(text ?? '').match(/\{[\s\S]*\}/u);
  if (!m) return null;
  try {
    const keep = JSON.parse(m[0]).keep;
    if (!Array.isArray(keep)) return null;
    return [...new Set(keep.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= urls.length))].map((n) => urls[n - 1]);
  } catch { return null; }
}
