/**
 * Rezept aus einem Link bzw. eingefügtem Text übernehmen (ohne KI):
 *  1. schema.org/Recipe als JSON-LD oder Microdata – fast alle Rezeptseiten und Blogs
 *  2. YouTube-Videobeschreibung, Instagram-Beitragstext, Seitenbeschreibung (meta)
 *  3. Seitentext mit Abschnitt „Zutaten“
 *  4. eingefügter Text
 * Der Titel kommt aus der Seite oder – bei eingefügtem Text – aus der ersten sinnvollen Zeile.
 */
import { extractJsonLd, findRecipes, normalizeRecipe, decodeEntities, parseDuration, parseYield } from './jsonld.js';

const BULLET = '-–•*▪️✔✅▢☐·→👉🔸🔹▫️◦';
const QTY = /^\s*[-–•*▪️✔✅▢☐·]*\s*(?:\d+(?:[.,]\d+)?(?:\s*[-–/]\s*\d+(?:[.,]\d+)?)?|[½¼¾⅓]|ein(?:e|en|em)?|etwas|je|eine?\s+prise)\b\s*\S+/iu;
const STOP = /^\s*(zubereitung|anleitung|so geht|schritt\s*1|steps?\b|methode|directions|instructions|portionen|tipp|nährwerte)/iu;
const HEAD = /^\s*[^\p{L}]*(zutaten|ingredients|das brauchst du|du brauchst|einkaufsliste|für \d+ portionen)\b/iu;
const GENERIC_TITLE = /^(instagram|login|anmelden|youtube|facebook|tiktok|rezept|recipe|log in|sign up)([\s•|–-].*)?$/iu;

const stripBullet = (l) => l.replace(new RegExp(`^[${BULLET}\\s]+`, 'u'), '').trim();

/** HTML → Text mit Zeilenumbrüchen an Block-Elementen */
export function htmlToText(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|ul|ol|h\d|tr|section|article|span|title|header|nav|td|dt|dd)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Zutatenzeilen aus freiem Text (Caption, Videobeschreibung, Notiz, Seitentext) */
export function ingredientsFromText(text, { requireHead = false } = {}) {
  const lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const headIdx = lines.findIndex((l) => HEAD.test(l) && l.length < 60);
  if (headIdx >= 0) {
    let scope = lines.slice(headIdx + 1);
    const stopIdx = scope.findIndex((l) => STOP.test(l));
    if (stopIdx >= 0) scope = scope.slice(0, stopIdx);
    return scope.map(stripBullet).filter((l) => l.length > 1 && l.length < 90 && !/^#/.test(l)).slice(0, 60);
  }
  if (requireHead) return [];
  return lines.filter((l) => QTY.test(l) && l.length < 90).map(stripBullet);
}

const STEP_HEAD = /^\s*[^\p{L}]*(zubereitung|anleitung|so geht'?s?|schritte|methode|directions|instructions|zubereitungsschritte)\b/iu;

/** Zubereitungsschritte aus freiem Text (Abschnitt nach „Zubereitung“ o. Ä.) */
export function stepsFromText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const i = lines.findIndex((l) => STEP_HEAD.test(l) && l.length < 60);
  if (i < 0) return [];
  return lines
    .slice(i + 1)
    .filter((l) => !/^#/.test(l))
    .map((l) => stripBullet(l).replace(/^(?:schritt\s*)?\d+[.)]\s*/iu, '').trim())
    .filter((l) => l.length > 2)
    .slice(0, 40);
}

/** Titel aus der ersten sinnvollen Zeile eines Beschreibungstextes; sonst aus der ersten Zutat */
export function titleFromText(text, ingredients = []) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  for (const raw of lines) {
    if (HEAD.test(raw) || STOP.test(raw) || QTY.test(raw)) continue;
    let t = raw
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[#@][\p{L}\p{N}_.]+/gu, ' ')
      .replace(/[\p{Extended_Pictographic}‍️]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    t = t.split(/(?<=[.!?])\s|\s[|•–—]\s|:\s*$/u)[0].replace(/^[\s\-–•:"„“]+|[\s\-–•:"„“.!]+$/gu, '').trim();
    t = t.replace(/^(rezept|recipe)[:\s-]+/iu, '').trim();
    if (t.length < 3 || GENERIC_TITLE.test(t)) continue;
    return t.length > 80 ? `${t.slice(0, 77).replace(/\s+\S*$/, '')}…` : t;
  }
  const first = ingredients.map(stripBullet).find((l) => l && !/^(salz|pfeffer|wasser|öl|olivenöl)\b/iu.test(l.replace(/^[\d.,/½¼¾\s]+(?:g|kg|ml|l|el|tl|prise|dose|stück|bund|pck\.?|päckchen)?\s*/iu, '')));
  if (first) {
    const name = first.replace(/^[\d.,/½¼¾\s-]+(?:g|kg|ml|l|el|tl|prise|dose|dosen|stück|bund|pck\.?|päckchen|packung|becher|glas)?\s*/iu, '').split(',')[0].trim();
    if (name) return `Rezept mit ${name}`;
  }
  return 'Neues Rezept';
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

/** Instagram: Beitrags-Embed-Seite (öffentlich, ohne Anmeldung) */
export function instagramEmbedUrl(link) {
  try {
    const u = new URL(link);
    if (!/(^|\.)instagram\.com$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    return m ? `https://www.instagram.com/${m[1] === 'reels' ? 'reel' : m[1]}/${m[2]}/embed/captioned/` : null;
  } catch {
    return null;
  }
}

/** Beschreibungstext aus Instagram-Embed-HTML oder og:description ("… auf Instagram: „Text“") */
export function instagramCaption(html) {
  const i = html.search(/class=["'][^"']*\bCaption\b[^"']*["']/);
  if (i >= 0) {
    const start = html.indexOf('>', i) + 1;
    const t = htmlToText(html.slice(start, start + 12000));
    let lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length && /^[\w.]{2,30}$/.test(lines[0])) lines = lines.slice(1);
    const cut = lines.findIndex((l) => /^(view more|mehr anzeigen|view all|alle \d+|add a comment|kommentar hinzufügen|instagram)/iu.test(l));
    if (cut > 0) lines = lines.slice(0, cut);
    if (lines.length) return lines.join('\n');
  }
  const og = meta(html, 'og:description') || meta(html, 'description');
  const q = og.match(/[:：]\s*["„“«](.+)["“”»]\.?\s*$/su);
  return q ? q[1] : '';
}

function microdataIngredients(html) {
  const out = [];
  const re = /<[^>]+itemprop=["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/gi;
  let m;
  while ((m = re.exec(html))) {
    const t = htmlToText(m[1]).replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out;
}

/** → { title, servings, minutes, ingredients[], how } oder null */
export function extractFromHtml(html, link = '') {
  const rec = findRecipes(extractJsonLd(html)).map(normalizeRecipe).find(Boolean);
  if (rec) {
    const steps = String(rec.instructions || '').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length > 2).slice(0, 40);
    return { title: rec.title, servings: rec.servings, minutes: rec.minutes, ingredients: rec.ingredients, steps, how: 'Rezeptdaten der Seite' };
  }

  const pageTitle = decodeEntities(meta(html, 'og:title') || (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '')
    .replace(/\s*[-|–•]\s*(YouTube|Instagram|TikTok|Facebook)\b.*$/i, '')
    .replace(/^.*? auf Instagram:\s*/i, '')
    .trim();
  const cleanTitle = pageTitle && !GENERIC_TITLE.test(pageTitle) ? pageTitle : '';

  const micro = microdataIngredients(html);
  if (micro.length >= 2) {
    const h1 = htmlToText((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '').replace(/\s+/g, ' ');
    return { title: h1 || cleanTitle, servings: null, minutes: null, ingredients: micro.slice(0, 60), how: 'Rezeptdaten der Seite' };
  }

  const yt = youtubeDescription(html);
  const isInsta = /instagram\.com/i.test(link);
  const insta = isInsta || /class=["'][^"']*\bCaption\b/.test(html) ? instagramCaption(html) : '';
  const desc = yt || insta || meta(html, 'og:description') || meta(html, 'description');
  const fromDesc = ingredientsFromText(desc);
  if (fromDesc.length >= 2) {
    const title = insta ? titleFromText(desc, fromDesc) : cleanTitle || titleFromText(desc, fromDesc);
    return { title, servings: null, minutes: null, ingredients: fromDesc, steps: stepsFromText(desc), how: yt ? 'Videobeschreibung' : insta ? 'Instagram-Beschreibung' : 'Seitenbeschreibung' };
  }

  // Seitentext mit Abschnitt "Zutaten"
  const body = ingredientsFromText(htmlToText(html), { requireHead: true });
  if (body.length >= 2) return { title: cleanTitle, servings: null, minutes: null, ingredients: body, how: 'Seitentext' };

  return cleanTitle || desc ? { title: cleanTitle || titleFromText(desc), servings: null, minutes: null, ingredients: [], how: '' } : null;
}

export { parseDuration, parseYield };
