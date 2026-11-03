// Merge the two engines piece by piece into English, then check each piece for missing content.
// Usage (from vu-study/): node --env-file=.env.local tools/asr-bench/merge.cjs <pieces.json> <out.md> [model]
const Anthropic = require('@anthropic-ai/sdk').default;
const fs = require('fs');

const [inFile, outFile, model = 'claude-haiku-5-5'] = process.argv.slice(2);
const CHECK_MODEL = 'claude-sonnet-5-5';
const PRICES = { 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-5': [2, 10] };

const MERGE = `You turn one ~30-second piece of a university lecture into clean English. The lecture mixes Urdu and English.
You get two automatic transcripts of the SAME audio:
- A (Whisper): accurate English, names and numbers; Urdu in Urdu script. Can occasionally invent words in silence or music (e.g. "موسیقی").
- B (Omnilingual): never skips speech, but writes Urdu in Hindi script and spells English phonetically.
Rules:
- Every statement in either transcript must appear in your output, in order. Never summarise or shorten.
- Translate Urdu into natural English. For names, numbers, terms and English wording prefer A; use B to restore anything A lacks.
- Drop filler words and words that only one transcript has when they are clearly noise. Keep maths exact.
- The previous piece's English and the next piece's raw text are context only: do not translate or repeat them.
- Pieces are cut by time, so a piece often starts by finishing the previous piece's sentence. Then start your output with "…" and complete THAT sentence; never attach those words to the following sentence. If the piece ends mid-sentence, end with "…".
- If neither transcript makes a phrase clear, write [unclear].
Put only the English text of this piece inside <text></text>. Nothing outside the tags is kept.`;

const CHECK = `You check a translation for completeness. B is a raw transcript of lecture audio (Urdu in Hindi script, phonetic English). T is the English version.
List every statement, fact, number or example in B that is missing from T or changed in meaning. Ignore filler, spelling and word order.
Reply with JSON only: {"missing": ["..."]} (empty list if complete).`;

const POLISH = `You proofread an English lecture transcript that was translated piece by piece from Urdu/English speech recognition.
Fix only words that were clearly misheard or mistranslated, using the context of the whole lecture
(e.g. "modules best" -> "module-based", "MCQs are best" -> "MCQ-based"), and smooth the joins between pieces.
Remove a passage only if it is an exact repeat of the passage just before it.
Do not summarise, shorten, reorder or add content. Keep every **[m:ss]** timestamp on its paragraph.
Put the full corrected transcript inside <text></text>.`;

const client = new Anthropic();
const extract = (s) => (s.match(/<text>([\s\S]*?)<\/text>/)?.[1] ?? s).trim();
// Fraction of a piece's words that already appeared in the previous piece (catches a repeated piece).
const overlap = (a, b) => {
  const seen = new Set(b.toLowerCase().split(/\W+/));
  const w = a.toLowerCase().split(/\W+/).filter((x) => x.length > 3);
  return w.length ? w.filter((x) => seen.has(x)).length / w.length : 0;
};
const words = (s) => s.split(/\s+/).filter(Boolean).length;
const usage = {};
async function ask(m, system, content) {
  const r = await client.messages.create({ model: m, max_tokens: 16000, system, messages: [{ role: 'user', content }] });
  const u = (usage[m] ??= { in: 0, out: 0 });
  u.in += r.usage.input_tokens;
  u.out += r.usage.output_tokens;
  return r.content.map((b) => b.text ?? '').join('').trim();
}

const stamp = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

(async () => {
  const pieces = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  const t0 = Date.now();
  let prev = '';
  const out = [];
  let flagged = 0;
  for (const [i, p] of pieces.entries()) {
    const next = pieces[i + 1]?.whisper ?? '';
    const input = `<previous_piece>${prev}</previous_piece>\n<a>${p.whisper}</a>\n<b>${p.omni}</b>\n<next_piece>${next}</next_piece>`;
    let text = extract(await ask(model, MERGE, input));
    const verdict = await ask(model, CHECK, `<b>${p.omni}</b>\n<t>${text}</t>`);
    let missing = [];
    try { missing = JSON.parse(verdict.replace(/^```(json)?|```$/g, '')).missing ?? []; } catch { missing = [verdict]; }
    if (missing.length) {
      // Redo with the stronger model, telling it exactly what was left out.
      flagged++;
      const redo = extract(await ask(CHECK_MODEL, MERGE, `${input}\n<previous_attempt_missed>${missing.join(' | ')}</previous_attempt_missed>`));
      if (overlap(redo, prev) < 0.6) text = redo;
    }
    if (i === 0) text = text.replace(/^…\s*/, '');
    out.push(`**[${stamp(p.start)}]** ${text}`);
    prev = text;
  }
  const draft = out.join('\n\n');
  fs.writeFileSync(outFile.replace(/(\.md)?$/, '.draft.md'), draft + '\n');
  // Whole-lecture proofread; kept only if every timestamp survives and nothing was cut.
  const polished = extract(await ask(CHECK_MODEL, POLISH, draft));
  const stamps = (s) => (s.match(/\*\*\[\d+:\d\d\]\*\*/g) ?? []).join();
  const ok = stamps(polished) === stamps(draft) && words(polished) >= 0.95 * words(draft);
  fs.writeFileSync(outFile, (ok ? polished : draft) + '\n');
  console.log(ok ? 'proofread kept' : 'proofread rejected (lost timestamps or text); kept draft');
  const usd = Object.entries(usage).reduce((s, [m, u]) => s + (u.in * PRICES[m][0] + u.out * PRICES[m][1]) / 1e6, 0);
  console.log(JSON.stringify({ pieces: pieces.length, redone: flagged, usd: usd.toFixed(4), seconds: (Date.now() - t0) / 1000, usage }));
})();
