/**
 * Cloudflare Workers AI – nur zum LESEN von Rezepten aus Fotos/Screenshots bzw. unstrukturiertem Text.
 * Die KI erfindet keine Gerichte: Sie überträgt, was im Bild/Text steht, in Titel, Zutaten und Schritte.
 */
export const DEFAULT_MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';

export const PROMPT = `Du liest ein Kochrezept aus Bildern oder aus Text und überträgst es in ein JSON-Objekt.
Gib AUSSCHLIESSLICH dieses JSON zurück, ohne Erklärung und ohne Markdown:
{"title": string, "servings": number oder null, "minutes": number oder null, "ingredients": [string], "steps": [string]}
Regeln:
- Übernimm nur, was wirklich im Bild bzw. Text steht. Erfinde nichts, ergänze nichts, rate keine Mengen.
- Jede Zutat als eigener Eintrag mit Menge und Einheit, so wie angegeben (z. B. "200 g Mehl", "1 Dose Tomaten"). Ohne Mengenangabe nur der Name.
- Die Schritte in der Reihenfolge des Rezepts, jeweils ein kurzer vollständiger Satz, ohne Nummerierung.
- Titel: der Name des Gerichts, wenn erkennbar, sonst kurz und treffend aus den Zutaten.
- Bei Videos erhältst du einzelne Standbilder (Einblendungen, Zutatenlisten, Zwischenschritte) und die gesprochene Tonspur als Text. Kombiniere beides. Mengen nur übernehmen, wenn sie genannt oder eingeblendet werden.
- Sprache: Deutsch (fremdsprachige Quellen sinngemäß ins Deutsche übertragen, Zutatennamen übersetzen).
- Ist kein Rezept erkennbar: {"title":"","servings":null,"minutes":null,"ingredients":[],"steps":[]}`;

const num = (v, lo, hi) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= lo ? Math.min(hi, n) : null;
};
const strs = (v, max, len) =>
  (Array.isArray(v) ? v : [])
    .map((x) => String(x ?? '').replace(/\s+/g, ' ').trim())
    .filter((x) => x.length > 0)
    .map((x) => x.slice(0, len))
    .slice(0, max);

/** Antwort des Modells (String, Objekt oder OpenAI-Format) → { title, servings, minutes, ingredients, steps } oder null */
export function parseAiRecipe(result) {
  let out = result;
  if (out && typeof out === 'object' && !Array.isArray(out)) {
    if (out.choices?.[0]?.message?.content !== undefined) out = out.choices[0].message.content;
    else if (out.response !== undefined) out = out.response;
  }
  if (typeof out === 'string') {
    const s = out.replace(/```(?:json)?/gi, '');
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try {
      out = JSON.parse(s.slice(a, b + 1));
    } catch {
      return null;
    }
  }
  if (!out || typeof out !== 'object') return null;
  const ingredients = strs(out.ingredients, 60, 120);
  if (ingredients.length < 2) return null;
  return {
    title: String(out.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
    servings: num(out.servings, 1, 12),
    minutes: num(out.minutes, 1, 600),
    ingredients,
    steps: strs(out.steps, 40, 500),
  };
}

/** images: Data-URLs (JPEG/PNG), text: optionaler Text. Gibt das gelesene Rezept oder null zurück. */
export async function readRecipeWithAi(env, { images = [], text = '' }) {
  if (!env.AI) throw new Error('KI ist nicht eingerichtet (Binding „AI“ fehlt in wrangler.jsonc).');
  const model = env.AI_MODEL || DEFAULT_MODEL;
  const content = images.length
    ? [{ type: 'text', text: 'Lies das Rezept aus diesen Bildern.' + (text ? `\nZusätzlicher Text:\n${text.slice(0, 6000)}` : '') }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))]
    : `Lies das Rezept aus diesem Text:\n${text.slice(0, 6000)}`;
  const res = await env.AI.run(model, {
    messages: [
      { role: 'system', content: PROMPT },
      { role: 'user', content },
    ],
    max_tokens: 2000,
    temperature: 0.1,
  });
  return parseAiRecipe(res);
}

export const WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';

/** Tonspur (Base64-WAV ohne Data-URL-Präfix) → Text. Gibt '' zurück, wenn nichts Verwertbares gesprochen wird. */
export async function transcribeAudio(env, base64) {
  if (!env.AI) throw new Error('KI ist nicht eingerichtet (Binding „AI“ fehlt in wrangler.jsonc).');
  const res = await env.AI.run(env.AI_WHISPER_MODEL || WHISPER_MODEL, { audio: base64 });
  const text = String(res?.text ?? '').replace(/\s+/g, ' ').trim();
  return text.length >= 20 ? text.slice(0, 8000) : '';
}
