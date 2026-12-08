/**
 * Gemini wählt die Gerichte der Woche aus echten Rezepten der Datenbank.
 * Gemini darf nur IDs aus den vorgelegten Listen wählen; alles andere wird verworfen.
 */
const SLOTS = ['breakfast', 'lunch', 'dinner', 'firma'];
const DAY = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** Einträge zu Gruppen (gleiches Rezept im gleichen Platz) zusammenfassen. Reste gehören zur Abend-Gruppe. */
export function buildGroups(items) {
  const groups = [];
  const byKey = new Map();
  for (const it of items) {
    if (it.kind !== 'recipe' || !it.recipe_id || it.leftover || !SLOTS.includes(it.slot)) continue;
    const key = `${it.slot}:${it.recipe_id}`;
    let g = byKey.get(key);
    if (!g) {
      g = { g: `g${groups.length + 1}`, slot: it.slot, recipe_id: it.recipe_id, days: [], persons: it.servings };
      byKey.set(key, g);
      groups.push(g);
    }
    g.days.push(it.day);
  }
  return groups;
}

const seededShuffle = (arr, seed) => {
  const a = [...arr];
  let s = (seed >>> 0) || 1;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const entry = (r) => ({ id: r.id, t: r.title, min: r.minutes, p: r.protein || undefined, d: r.dtype || undefined });

/** Kandidatenlisten je Platz: bestehende Wahl immer dabei, Rest zufällig aus dem Pool (Favoriten bevorzugt). */
export function buildPools(recipes, groups, recentIds, seed, sizes = { dinner: 40, breakfast: 25, lunch: 30, firma: 25 }) {
  const recent = new Set(recentIds);
  const inPlan = new Set(groups.map((g) => g.recipe_id));
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const pools = {};
  for (const slot of SLOTS) {
    const current = groups.filter((g) => g.slot === slot).map((g) => byId.get(g.recipe_id)).filter(Boolean);
    const rest = recipes.filter((r) => r[`s_${slot}`] === 1 && !r.blocked && r.rating >= 0 && !recent.has(r.id) && !inPlan.has(r.id));
    const fav = seededShuffle(rest.filter((r) => r.rating > 0), seed + slot.length);
    const other = seededShuffle(rest.filter((r) => r.rating <= 0), seed + slot.length * 7);
    pools[slot] = [...current, ...fav, ...other].slice(0, Math.max(sizes[slot], current.length)).map(entry);
  }
  return pools;
}

export function planMessages({ rulesText, groups, pools, history, favorites, titleOf }) {
  const user = {
    plaetze: groups.map((g) => ({ g: g.g, slot: g.slot, tage: g.days.map((d) => DAY[d]).join('+'), personen: g.persons, aktuell: g.recipe_id, aktuell_titel: titleOf(g.recipe_id) })),
    kandidaten: pools,
    historie_letzte_wochen: history,
    favoriten: favorites,
  };
  const instruction = `Wähle für JEDEN Platz genau ein Rezept ausschließlich aus kandidaten[slot] (Feld id). Behalte das aktuelle, wenn es gut passt.
Antworte NUR mit JSON: {"picks":[{"g":"g1","id":123,"why":"max 10 Wörter"}]}
Keine Rezept-ID doppelt innerhalb derselben Woche. Erfinde nichts.`;
  return [
    { role: 'system', content: `${rulesText}\n\n${instruction}` },
    { role: 'user', content: JSON.stringify(user) },
  ];
}

export function parsePicks(text) {
  if (text && typeof text === 'object') text = JSON.stringify(text);
  const m = String(text ?? '').match(/\{[\s\S]*\}/u);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (!Array.isArray(j.picks)) return null;
    return j.picks.filter((p) => p && typeof p.g === 'string' && Number.isInteger(Number(p.id))).map((p) => ({ g: p.g, id: Number(p.id), why: String(p.why ?? '').slice(0, 120) }));
  } catch { return null; }
}

/** Gültige Wahlen anwenden. Rückgabe: neue Einträge + Liste der Änderungen. */
export function applyPicks(items, groups, pools, picks) {
  const out = items.map((i) => ({ ...i }));
  const used = new Set(groups.map((g) => g.recipe_id));
  const changes = [];
  for (const p of picks) {
    const g = groups.find((x) => x.g === p.g);
    if (!g || p.id === g.recipe_id) continue;
    if (!pools[g.slot]?.some((r) => r.id === p.id)) continue; // nur Kandidaten
    if (used.has(p.id)) continue; // keine Dopplung in der Woche
    replaceGroup(out, g, p.id);
    used.delete(g.recipe_id);
    used.add(p.id);
    g.recipe_id = p.id;
    changes.push({ g: g.g, slot: g.slot, to: p.id, why: p.why });
  }
  return { items: out, changes };
}

/** Ersetzt das Rezept einer Gruppe in allen zugehörigen Einträgen (bei Abendessen auch in den Resten). */
export function replaceGroup(items, g, newId) {
  for (const it of items) {
    const same = it.recipe_id === g.recipe_id && (it.slot === g.slot || (g.slot === 'dinner' && it.leftover));
    if (same) it.recipe_id = newId;
  }
  return items;
}
