/**
 * Rezept aus einem Link bzw. eingefügtem Text übernehmen (ohne KI):
 *  1. schema.org/Recipe (JSON-LD) – fast alle Rezeptseiten und Blogs
 *  2. YouTube-Videobeschreibung / Instagram-Beschreibung (meta) – Zutaten-Zeilen erkennen
 *  3. eingefügter Text
 */
import { extractJsonLd, findRecipes, normalizeRecipe, decodeEntities } from './jsonld.js';

const QTY = /^\s*[-–•*▪️✔✅▢☐·]*\s*(?:\d+(?:[.,]\d+)?(?:\s*[-–/]\s*\d+(?:[.,]\d+)?)?|[½¼¾⅓]|ein(?:e|en|em)?|etwas|je|eine?\s+prise)\b\s*\S+/iu;
const STOP = /^\s*(zubereitung|anleitung|so geht|schritt\s*1|steps?\b|methode|directions|instructions|portionen|tipp)/iu;
const HEAD = /^\s*(zutaten|ingredients|das brauchst du|du brauchst|einkaufsliste)\b/iu;

/** Zutatenzeilen aus freiem Text (Caption, Videobeschreibung, Notiz) */
export function ingredientsFromText(text) {
  const lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const headIdx = lines.findIndex((l) => HEAD.test(l));
  let scope = lines;
  if (headIdx >= 0) {
    scope = lines.slice(headIdx + 1);
    const stopIdx = scope.findIndex((l) => STOP.test(l));
    if (stopIdx >= 0) scope = scope.slice(0, stopIdx);
    // Im Zutatenblock auch Zeilen ohne Menge ("Salz, Pfeffer") behalten
    return scope.map((l) => l.replace(/^[-–•*▪️✔✅▢☐·]+\s*/u, '')).filter((l) => l.length > 1 && l.length < 90);
  }
  return scope.filter((l) => QTY.test(l) && l.length < 90).map((l) => l.replace(/^[-–•*▪️✔✅▢☐·]+\s*/u, ''));
}

const meta = (html, prop) => {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i');
  const m = html.match(re) || html.match(re2);
  return m ? decodeEntities(m[1]) : '';
};

function youtubeDescription(html) {
  const m = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
  if (!m) return '';
  try {
    return JSON.parse(`"${m[1]}"`);
  } catch {
    return '';
  }
}

/** → { title, servings, minutes, ingredients[], how } oder null */
export function extractFromHtml(html) {
  const rec = findRecipes(extractJsonLd(html)).map(normalizeRecipe).find(Boolean);
  if (rec) return { title: rec.title, servings: rec.servings, minutes: rec.minutes, ingredients: rec.ingredients, how: 'Rezeptdaten der Seite' };

  const title = decodeEntities(meta(html, 'og:title') || (html.match(/<title>([^<]*)<\/title>/i) || [])[1] || '').replace(/\s*[-|–]\s*YouTube$/i, '').trim();
  const yt = youtubeDescription(html);
  const desc = yt || meta(html, 'og:description') || meta(html, 'description');
  const ingredients = ingredientsFromText(desc);
  if (ingredients.length >= 2) return { title, servings: null, minutes: null, ingredients, how: yt ? 'Videobeschreibung' : 'Seitenbeschreibung' };
  return title ? { title, servings: null, minutes: null, ingredients: [], how: '' } : null;
}
