/**
 * KI-Prüfung der automatisch importierten Rezepte mit Cloudflare Workers AI (REST).
 * Die KI darf Mahlzeiten-Zuordnungen nur streichen. Ergebnisse stehen in recipe_ai.
 *
 * Umgebungsvariablen:
 *   CF_ACCOUNT_ID, CF_API_TOKEN (mit Berechtigung "Workers AI"), D1_DATABASE_ID
 *   REVIEW_LIMIT   Rezepte pro Lauf (Standard 150)
 *   AI_MODEL       Modell (Standard Llama 4 Scout)
 *   REVIEW_REDO=1  bereits geprüfte Rezepte erneut prüfen
 */
import { d1, d1Batch } from './d1.mjs';
import { askLlm, provider } from './llm.mjs';
import { REVIEW_MODEL, reviewMessages, parseReview, reviewFlags } from '../src/lib/review.js';

const LIMIT = Number(process.env.REVIEW_LIMIT) || 150;
const MODEL = process.env.AI_MODEL || REVIEW_MODEL;

export async function askAi(messages, fetchImpl = fetch) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID}/ai/run/${MODEL}`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, max_tokens: 200, temperature: 0 }),
    signal: AbortSignal.timeout(60000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) {
    const msg = (json.errors || []).map((e) => e.message).join('; ') || `HTTP ${res.status}`;
    const err = new Error(`Workers AI: ${msg}`);
    err.status = res.status;
    err.quota = res.status === 429 || /neuron|limit|quota/iu.test(msg);
    throw err;
  }
  return json.result?.response ?? json.result;
}

async function main() {
  await d1('CREATE TABLE IF NOT EXISTS recipe_ai (recipe_id INTEGER PRIMARY KEY, verdict TEXT NOT NULL, slots TEXT NOT NULL, reason TEXT, reviewed_at TEXT)');
  const where = process.env.REVIEW_REDO === '1' ? '' : 'AND id NOT IN (SELECT recipe_id FROM recipe_ai)';
  const rows = await d1(`SELECT id, title, minutes, ingredients FROM recipes WHERE blocked = 0 AND source != 'manual' ${where} ORDER BY rating DESC, id LIMIT ?`, [LIMIT]);
  console.log(`Zu prüfen: ${rows.length} Rezepte (Anbieter ${provider()}).`);
  let done = 0, kept = 0, cut = 0, failed = 0, streak = 0;
  const batch = [];
  const deadline = Date.now() + (Number(process.env.REVIEW_MAX_MINUTES) || 25) * 60000;
  for (const r of rows) {
    if (Date.now() > deadline) { console.warn('Zeitlimit erreicht – Rest beim nächsten Lauf.'); break; }
    const lines = JSON.parse(r.ingredients).map((i) => [i.a, i.u, i.n].filter((x) => x !== null && x !== undefined).join(' '));
    let review = null;
    try {
      review = parseReview(await askLlm(reviewMessages({ title: r.title, minutes: r.minutes, ingredients: lines })));
    } catch (e) {
      console.warn(`  ! ${r.title}: ${e.message}`);
      if (++streak >= 3) { console.error('3 Fehler in Folge – Abbruch. KI-Anbieter nicht erreichbar oder Key/Modell falsch (siehe Meldung oben).'); process.exitCode = 1; break; }
      if (e.quota) { console.warn('Tageskontingent erreicht – morgen weitermachen.'); break; }
      failed++;
      continue;
    }
    if (!review) { failed++; if (++streak >= 3) { console.error('3 unlesbare Antworten in Folge – Abbruch.'); process.exitCode = 1; break; } continue; }
    streak = 0;
    const f = reviewFlags(review);
    const code = (f.s_breakfast ? 'B' : '') + (f.s_lunch ? 'L' : '') + (f.s_dinner ? 'D' : '') + (f.s_firma ? 'F' : '');
    const verdict = code ? 'ok' : 'reject';
    code ? kept++ : cut++;
    batch.push({
      sql: 'INSERT OR REPLACE INTO recipe_ai (recipe_id, verdict, slots, reason, reviewed_at) VALUES (?, ?, ?, ?, ?)',
      params: [r.id, verdict, code, review.reason, new Date().toISOString()],
    });
    done++;
    if (done % 10 === 0) console.log(`  ${done}/${rows.length} geprüft …`);
    if (batch.length >= 20) await d1Batch(batch.splice(0));
  }
  if (batch.length) await d1Batch(batch);
  console.log(`Geprüft: ${done} (behalten ${kept}, aussortiert ${cut}, Fehler ${failed}). Danach Schritt „reblock“ ausführen, damit die Zuordnung greift.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
