/** Wählt den KI-Anbieter: Gemini (GEMINI_API_KEY) bevorzugt, sonst Cloudflare Workers AI. */
import { askGemini } from '../src/lib/gemini.js';
import { askAi } from './ai-review.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function provider() {
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.CF_API_TOKEN && process.env.CF_ACCOUNT_ID) return 'cf';
  return 'none';
}

let lastCall = 0;
/** Gibt den Antworttext zurück; bei Gemini mit Pause (kostenloses Minutenlimit). */
export async function askLlm(messages, opts = {}) {
  if (provider() === 'gemini') {
    const gap = Number(process.env.GEMINI_DELAY_MS ?? 4500) - (Date.now() - lastCall);
    if (gap > 0) await sleep(gap);
    try {
      return await askGemini(messages, { apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined, ...opts });
    } finally {
      lastCall = Date.now();
    }
  }
  return askAi(messages);
}
