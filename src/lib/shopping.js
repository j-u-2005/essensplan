import { normalizeKey } from './ingredients.js';

const CATEGORIES = [
  ['Tiefkühl', /(tiefkühl|tk-|^tk )/u],
  ['Konserven & Saucen', /(passiert|tomatenmark|sauce|soße|brühe|fond|ketchup|essig|sojasauce|pesto|kokosmilch|dosentomate|gehackte tomate|geschälte tomate|\bdose\b)/u],
  ['Fleisch & Wurst', /(hähnchen|hühnchen|pute|hack|rind|schwein|schinken|speck|bacon|wurst|salami|geflügel|steak|gulasch|schnitzel|lamm|filet)/u],
  ['Milch & Eier', /(milch|sahne|joghurt|quark|käse|butter|(^|\s)eier?($|\s)|eigelb|eiweiß|mozzarella|schmand|crème|skyr|frischkäse|margarine|ricotta)/u],
  ['Brot & Backwaren', /(brot|brötchen|toast|tortilla|wrap|fladen|baguette|burgerbrötchen|croissant|pita)/u],
  ['Nudeln, Reis & Trockenware', /(nudel|pasta|spaghetti|penne|reis|couscous|bulgur|linsen|haferflocken|müsli|mehl|grieß|polenta|cornflakes|zucker|stärke|semmelbrösel|panko|nuss|nüsse|mandel|kokos|schokolade|kakao|rosinen|chia|leinsamen|hefe|backpulver|honig|ahornsirup)/u],
  ['Gewürze & Öl', /(gewürz|pulver|curry|zimt|oregano|thymian|rosmarin|muskat|kreuzkümmel|kümmel|chili|vanille|\böl\b|öl$|salz|pfeffer|paprika edelsüß)/u],
  ['Obst & Gemüse', /(tomate|gurke|salat|zwiebel|knoblauch|karotte|möhre|paprika|zucchini|kartoffel|apfel|äpfel|banane|beere|zitrone|limette|orange|lauch|spinat|brokkoli|blumenkohl|kohl|kürbis|süßkartoffel|ingwer|petersilie|basilikum|schnittlauch|dill|koriander|minze|rucola|avocado|sellerie|radieschen|rote bete|fenchel|mais|erbsen|bohne|obst|traube|birne|kiwi|ananas|pfirsich|spargel|aubergine|kräuter|schalotte|pak choi|mangold|rettich|kohlrabi|pastinake|petersilienwurzel|melone|nektarine)/u],
];

function categoryOf(name) {
  const n = name.toLowerCase();
  for (const [cat, re] of CATEGORIES) if (re.test(n)) return cat;
  return 'Sonstiges';
}

function roundAmount(amount, unit) {
  if (unit === 'g' || unit === 'ml') {
    if (amount < 20) return Math.ceil(amount);
    return Math.ceil(amount / 5) * 5;
  }
  if (!unit || ['Stk', 'Zehe', 'Scheibe', 'Dose', 'Pck', 'Bund', 'Becher', 'Kopf', 'Knolle', 'Stange', 'Zweig', 'Blatt', 'Glas', 'Tüte', 'Beutel'].includes(unit)) {
    return Math.ceil(amount * 2 - 1e-9) / 2;
  }
  return Math.round(amount * 2) / 2 || 0.5;
}

function fmt(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',');
}

function displayAmount(amount, unit) {
  if (amount === null) return '';
  if (unit === 'g' && amount >= 1000) return `${fmt(amount / 1000)} kg`;
  if (unit === 'ml' && amount >= 1000) return `${fmt(amount / 1000)} l`;
  return `${fmt(amount)}${unit ? ' ' + unit : ''}`;
}

export const BLOCKS = [
  ['sun', 'Bis Sonntag (Vorbereitung)'],
  ['moMi', 'Mo–Mi'],
  ['doFr', 'Do–Fr'],
  ['saSo', 'Sa–So'],
];
const BLOCK_ORDER = BLOCKS.map((b) => b[0]);

/** Tag (−1 = Sonntag davor, 0 = Mo … 6 = So) → Einkaufsblock */
export function blockOfDay(day) {
  if (day < 0) return 'sun';
  if (day <= 2) return 'moMi';
  if (day <= 4) return 'doFr';
  return 'saSo';
}

/**
 * entries: [{ ingredients: [{a,u,n}], servings: Rezept-Portionen, factor: Summe der benötigten Portionen,
 *             block?: Einkaufsblock (wann gekocht wird), labels?: [{ text, rank }] (wann die Zutat gebraucht wird) }]
 * factor ist bereits "Portionen gesamt" (inkl. Mittags-Faktor); Skalierung = factor / servings
 * → { groups: [{ category, items: [{ name, text, block, when: string[], rank }], blocks: [{ block, label, items }] }],
 *     pantry: [...] }
 * Gleiche Zutaten werden je Block zusammengerechnet.
 */
export function buildShopping(entries, rules) {
  const pantryRe = new RegExp(rules.pantry, 'iu');
  const map = new Map();

  for (const e of entries) {
    const base = e.servings > 0 ? e.servings : 4;
    const scale = e.factor / base;
    const block = e.block || 'moMi';
    for (const ing of e.ingredients) {
      const key = `${normalizeKey(ing.n)}|${ing.u || ''}`;
      let slot = map.get(key);
      if (!slot) {
        slot = { name: ing.n, unit: ing.u, total: null, blocks: new Map() };
        map.set(key, slot);
      }
      let b = slot.blocks.get(block);
      if (!b) {
        b = { amount: null, labels: new Map() };
        slot.blocks.set(block, b);
      }
      for (const l of e.labels || []) if (!b.labels.has(l.text) || b.labels.get(l.text) > l.rank) b.labels.set(l.text, l.rank);
      if (ing.a !== null && ing.a !== undefined) {
        const v = ing.a * scale;
        b.amount = (b.amount ?? 0) + v;
        slot.total = (slot.total ?? 0) + v;
      }
    }
  }

  const textOf = (name, unit, amount) => {
    const a = amount === null ? null : roundAmount(amount, unit);
    return a === null ? name : `${displayAmount(a, unit)} ${name}`;
  };

  const grouped = new Map();
  const pantry = [];
  for (const slot of map.values()) {
    if (pantryRe.test(slot.name.toLowerCase().trim())) {
      const labels = new Map();
      for (const b of slot.blocks.values()) for (const [t, r] of b.labels) if (!labels.has(t) || labels.get(t) > r) labels.set(t, r);
      const sorted = [...labels.entries()].sort((a, b) => a[1] - b[1]);
      pantry.push({ name: slot.name, text: textOf(slot.name, slot.unit, slot.total), when: sorted.map(([t]) => t), rank: sorted.length ? sorted[0][1] : 999 });
      continue;
    }
    const cat = categoryOf(slot.name);
    if (!grouped.has(cat)) grouped.set(cat, []);
    for (const [block, b] of slot.blocks) {
      const sorted = [...b.labels.entries()].sort((x, y) => x[1] - y[1]);
      grouped.get(cat).push({
        name: slot.name,
        text: textOf(slot.name, slot.unit, b.amount),
        block,
        when: sorted.map(([t]) => t),
        rank: sorted.length ? sorted[0][1] : 999,
      });
    }
  }

  const order = CATEGORIES.map((c) => c[0]).concat('Sonstiges');
  const groups = [...grouped.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([category, items]) => {
      items.sort((a, b) => BLOCK_ORDER.indexOf(a.block) - BLOCK_ORDER.indexOf(b.block) || a.name.localeCompare(b.name, 'de'));
      const blocks = BLOCKS.map(([block, label]) => ({ block, label, items: items.filter((i) => i.block === block) })).filter((b) => b.items.length);
      return { category, items, blocks };
    });
  pantry.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return { groups, pantry };
}
