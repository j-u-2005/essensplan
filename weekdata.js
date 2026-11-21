import { buildPrepPlan } from './prep.js';
import { buildShopping, blockOfDay } from './shopping.js';

/**
 * Berechnet Vorbereitungsplan und Einkaufsliste aus den Plan-Einträgen.
 * items:   Zeilen aus plan_items (day, slot, kind, recipe_id, servings, leftover)
 * recipes: Zeilen mit id, title, url, effort, shelf_days, servings, ingredients (JSON-String oder Array)
 */
export function assembleWeek(items, recipeRows, rules) {
  const byId = new Map();
  for (const r of recipeRows) {
    byId.set(r.id, {
      title: r.title,
      url: r.url,
      effort: r.effort,
      shelf_days: r.shelf_days,
      servings: r.servings,
      ingredients: typeof r.ingredients === 'string' ? JSON.parse(r.ingredients) : r.ingredients || [],
    });
  }
  const prep = buildPrepPlan(items, byId, rules);

  // Kochtag je Rezept: Session-Tag (Sonntag = -1, Mittwoch = 2), frisch = erster Verwendungstag
  const sessionDay = new Map();
  for (const sess of prep.sessions) for (const t of sess.tasks) sessionDay.set(t.recipe_id, sess.day);
  const freshDay = new Map();
  for (const t of prep.fresh) freshDay.set(t.recipe_id, Math.min(freshDay.get(t.recipe_id) ?? 99, t.uses[0].day));
  const dinnerDay = new Map();
  for (const i of items) if (i.slot === 'dinner' && i.recipe_id && !i.leftover) dinnerDay.set(i.recipe_id, i.day);

  const cookDay = (i) => {
    if (i.slot === 'dinner' && !i.leftover) return i.day;
    if (i.leftover && dinnerDay.has(i.recipe_id)) return dinnerDay.get(i.recipe_id);
    if (i.day >= 5) return i.day;
    if (sessionDay.has(i.recipe_id)) return sessionDay.get(i.recipe_id);
    if (freshDay.has(i.recipe_id)) return freshDay.get(i.recipe_id);
    return i.day;
  };

  const perRecipe = new Map();
  for (const i of items) {
    if (i.kind !== 'recipe' || !i.recipe_id || !byId.has(i.recipe_id)) continue;
    const factor = i.servings * (i.slot === 'dinner' ? 1 : rules.lunch_portion_factor);
    const block = blockOfDay(cookDay(i));
    const key = `${i.recipe_id}|${block}`;
    const e = perRecipe.get(key);
    if (e) e.factor += factor;
    else {
      const r = byId.get(i.recipe_id);
      const all = prep.usage.get(i.recipe_id) || [];
      const inBlock = all.filter((l) => blockOfDay(Math.floor(l.rank / 10)) === block);
      perRecipe.set(key, { servings: r.servings, factor, ingredients: r.ingredients, block, labels: inBlock.length ? inBlock : all });
    }
  }
  const shopping = buildShopping([...perRecipe.values()], rules);

  const { usage, ...prepOut } = prep;
  return { prep: prepOut, shopping };
}
