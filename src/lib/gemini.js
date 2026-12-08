/** Minimaler Gemini-Client (Google AI Studio, kostenloser Key). Netzwerk und Wartezeit sind austauschbar (Tests). */
export const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];

export function toGeminiRequest(messages, { json = true, temperature = 0.4, thinking = 'low' } = {}) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const body = {
    contents: messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { temperature, ...(json ? { responseMimeType: 'application/json' } : {}), ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}) },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return body;
}

export const geminiText = (res) => (res?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fragt Gemini und liefert den Antworttext.
 * 404 -> nächstes Modell; 429/5xx -> bis zu 3 Versuche mit Pause; danach Fehler (err.quota bei 429).
 */
export async function askGemini(messages, { apiKey, model, fetchImpl = fetch, sleep = realSleep, timeoutMs = 40000, ...opts } = {}) {
  if (!apiKey) throw new Error('GEMINI_API_KEY fehlt.');
  const models = model ? [model] : GEMINI_MODELS;
  let last = new Error('Gemini: keine Antwort');
  for (const m of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let res;
      try {
        res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify(toGeminiRequest(messages, opts)),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        last = new Error(`Gemini (${m}): keine Antwort nach ${Math.round(timeoutMs / 1000)} s (${e.cause?.code || e.name})`);
        last.timeout = true;
        break; // nächstes Modell
      }
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const text = geminiText(json);
        if (text) return text;
        last = new Error(`Gemini (${m}): leere Antwort`);
        break;
      }
      const msg = json.error?.message || `HTTP ${res.status}`;
      last = new Error(`Gemini (${m}): ${msg}`);
      last.status = res.status;
      last.quota = res.status === 429;
      if (res.status === 400 && opts.thinking !== null && /thinking/iu.test(msg)) { opts = { ...opts, thinking: null }; continue; } // Modell kennt thinkingLevel nicht
      if (res.status === 404) break; // Modell nicht verfügbar -> nächstes
      if (res.status === 429 && /per ?day|daily|PerDay/iu.test(JSON.stringify(json))) throw last; // Tageskontingent leer: Warten bringt nichts
      if (res.status === 429 || res.status >= 500) {
        await sleep(res.status === 429 ? 20000 : 3000);
        continue;
      }
      throw last; // 400/401/403: Wiederholen hilft nicht
    }
  }
  throw last;
}
