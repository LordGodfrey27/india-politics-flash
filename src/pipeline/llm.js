// Server-side LLM client with strict JSON-schema validation, one safe retry, cost ceilings and
// non-sensitive error logging. The API key never leaves the server process.
import { validate } from '../lib/schema.js';
import { logger } from '../lib/logger.js';

export class LlmUnavailable extends Error { constructor(m) { super(m); this.name = 'LlmUnavailable'; } }
export class LlmInvalidOutput extends Error { constructor(m) { super(m); this.name = 'LlmInvalidOutput'; } }

export function spendSince(db, sinceIso) {
  return db.get('SELECT IFNULL(SUM(cost_usd),0) c FROM model_call WHERE at >= ?', sinceIso).c;
}
function startOfDayIst(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000).toISOString();
}
function startOfMonthIst(now = new Date()) {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 3600_000).toISOString();
}

export function budgetStatus(db, cfg) {
  const day = spendSince(db, startOfDayIst());
  const month = spendSince(db, startOfMonthIst());
  return { day, month, dayLimit: cfg.llmDailyBudgetUsd, monthLimit: cfg.llmMonthlyBudgetUsd,
    exceeded: day >= cfg.llmDailyBudgetUsd || month >= cfg.llmMonthlyBudgetUsd };
}

export function extractJson(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a === -1 || b <= a) throw new LlmInvalidOutput('No JSON object in model output');
  try { return JSON.parse(t.slice(a, b + 1)); } catch { throw new LlmInvalidOutput('Model output is not valid JSON'); }
}

/** Describe the stored key's shape without revealing it (for run diagnostics). */
export function describeKey(key) {
  const k = String(key || '');
  const t = k.trim();
  if (!t) return 'empty';
  const kind = t.startsWith('sk-ant-api') ? 'anthropic-api-key' : t.startsWith('sk-ant-') ? 'anthropic-non-api-key' : t.startsWith('AIza') ? 'google-gemini-key' : t.startsWith('gsk_') ? 'groq-key' : t.startsWith('sk-') ? 'openai-style-key' : 'unrecognised';
  return `${kind} len=${t.length}${k !== t ? ' (had surrounding spaces)' : ''}${/["'\s]/.test(t) ? ' (contains quotes/spaces)' : ''}`;
}

/** Anthropic Messages API transport. Returns {text, inputTokens, outputTokens}. */
export function anthropicTransport(cfg, fetchImpl = fetch) {
  return async ({ system, user, maxTokens }) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.llmTimeoutMs);
    try {
      const res = await fetchImpl(`${cfg.llmBaseUrl.replace(/\/$/, '')}/v1/messages`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': String(cfg.llmApiKey).trim(), 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: cfg.llmModel, max_tokens: maxTokens, temperature: 0, system, messages: [{ role: 'user', content: user }] }),
      });
      if (!res.ok) {
        let detail = '';
        try { const e = await res.json(); detail = e?.error?.message ? ` (${String(e.error.message).slice(0, 160)})` : ''; } catch { /* ignore */ }
        throw new LlmUnavailable(`LLM HTTP ${res.status}${detail}`);
      }
      const j = await res.json();
      const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
      return { text, inputTokens: j.usage?.input_tokens || 0, outputTokens: j.usage?.output_tokens || 0, model: j.model || cfg.llmModel };
    } catch (e) {
      if (e instanceof LlmUnavailable) throw e;
      throw new LlmUnavailable(e.name === 'AbortError' ? 'LLM timeout' : 'LLM network error');
    } finally { clearTimeout(timer); }
  };
}

/**
 * Create an LLM client. `transport` may be injected (tests use a mock).
 * Returns null-safe client: if no key configured, `available` is false and the pipeline uses heuristics.
 */
export function createLlm(db, cfg, transport) {
  const tr = transport || (cfg.llmApiKey ? anthropicTransport(cfg) : null);
  const record = (purpose, model, inTok, outTok, ok, error, ref) => {
    const cost = (inTok * cfg.llmInputUsdPerMTok + outTok * cfg.llmOutputUsdPerMTok) / 1e6;
    db.run('INSERT INTO model_call(at, provider, model, purpose, input_tokens, output_tokens, cost_usd, ok, error, ref) VALUES (?,?,?,?,?,?,?,?,?,?)',
      new Date().toISOString(), cfg.llmProvider, model, purpose, inTok, outTok, cost, ok ? 1 : 0, error ? String(error).slice(0, 300) : null, ref ?? null);
  };
  let circuitOpenUntil = 0, consecutiveFailures = 0;
  return {
    get available() { return !!tr && Date.now() >= circuitOpenUntil && !budgetStatus(db, cfg).exceeded; },
    model: cfg.llmModel,
    status() {
      return { configured: !!tr, circuitOpen: Date.now() < circuitOpenUntil, budget: budgetStatus(db, cfg), model: cfg.llmModel };
    },
    /** @returns {Promise<any>} validated object */
    async structured({ purpose, system, user, schema, maxTokens = 900, ref }) {
      if (!tr) throw new LlmUnavailable('No LLM configured');
      if (Date.now() < circuitOpenUntil) throw new LlmUnavailable('LLM circuit open');
      if (budgetStatus(db, cfg).exceeded) throw new LlmUnavailable('LLM cost ceiling reached');
      let prompt = user;
      for (let attempt = 1; attempt <= 2; attempt++) {
        let r;
        try {
          r = await tr({ system, user: prompt, maxTokens });
        } catch (e) {
          record(purpose, cfg.llmModel, 0, 0, false, e.message, ref);
          if (++consecutiveFailures >= 3) { circuitOpenUntil = Date.now() + 5 * 60_000; consecutiveFailures = 0; logger.warn('LLM circuit opened for 5 minutes'); }
          throw e instanceof LlmUnavailable ? e : new LlmUnavailable('LLM call failed');
        }
        consecutiveFailures = 0;
        try {
          const obj = extractJson(r.text);
          const errs = validate(schema, obj);
          if (errs.length) throw new LlmInvalidOutput(errs.slice(0, 5).join('; '));
          record(purpose, r.model || cfg.llmModel, r.inputTokens, r.outputTokens, true, null, ref);
          return { value: obj, model: r.model || cfg.llmModel };
        } catch (e) {
          record(purpose, r.model || cfg.llmModel, r.inputTokens, r.outputTokens, false, `invalid_output: ${e.message}`, ref);
          logger.warn('LLM output rejected', { purpose, attempt, error: e.message.slice(0, 200) });
          if (attempt === 2) throw e;
          prompt = `${user}\n\nYour previous reply was rejected by the validator (${e.message.slice(0, 300)}). Reply again with ONLY one JSON object that satisfies the schema.`;
        }
      }
      throw new LlmInvalidOutput('unreachable');
    },
  };
}

export const ENRICH_SYSTEM = `You are a neutral wire-desk editor for an India politics news flash service.
You receive ONE RSS item (headline, optional teaser, language, publisher). Produce structured metadata.
Rules:
- Use ONLY information present in the input. Never invent names, numbers, quotes, dates, outcomes or confirmations.
- Translate non-English headlines faithfully into English.
- headline_en: short, factual, neutral English headline (no clickbait, no opinion).
- summary_en: 1-2 sentences in your own words, attributing claims ("X said", "according to <publisher>"). Do not copy the teaser verbatim. Distinguish allegations and statements from established facts.
- event_at: ISO-8601 only if the input explicitly states when the event happened; otherwise null.
- why_it_matters: one neutral sentence; if not inferable from input, write "Unknown from available reporting."
- politics_relevance: 0..1 for INDIAN politics only (Indian government, parties, leaders, elections, legislatures, courts, protests, India's foreign policy). Politics of other countries without a direct Indian angle is < 0.1. Sports, entertainment and lifestyle are < 0.2 unless there is a material political dimension.
- sensitivity flags: mark true when the item concerns election results, unrest/violence, national security, communal matters, legal proceedings, or allegations against identifiable people (defamation_risk).
- wire_agency: PTI/ANI/IANS/UNI/Reuters/AP/AFP if the input indicates wire copy, else null.
- sentiment: the tone of the reported EVENT (positive = e.g. approvals, launches, agreements, wins; negative = e.g. violence, arrests, scandals, conflict, setbacks; otherwise neutral). It is never a judgement of any person, party or ideology.
- No persuasion, no advocacy, no targeting.
Reply with ONLY a JSON object with exactly these keys:
politics_relevance (number), headline_en, summary_en, entities {people[], parties[], organizations[], locations[]}, states[] (Indian states/UTs),
topics[] (1-4 of: elections, parliament_government, parties_leaders, state_politics, courts_institutions, protests, international, policy_economy, security, other_politics),
urgency (breaking|developing|routine), event_at (string|null), why_it_matters, claim_type (statement|allegation|reported_fact|official_action|result|mixed),
sensitivity {election_result, unrest, national_security, communal, legal, defamation_risk} (booleans), wire_agency (string|null), sentiment (positive|neutral|negative).`;

export const SYNTH_SYSTEM = `You are a neutral wire-desk editor. You receive several news reports (headlines + short English summaries, with publisher names) that an automated system grouped as the same event.
Write a combined flash using ONLY what the reports say. Attribute claims. Never add facts, names, numbers or confirmations.
If the reports materially contradict each other on a factual point (numbers, outcomes, who did what), set conflicting_claims=true and describe the conflict neutrally in conflict_note; otherwise conflicting_claims=false and conflict_note=null.
Reply with ONLY a JSON object: {"headline_en": string, "summary_en": string (1-2 sentences), "why_it_matters": string, "conflicting_claims": boolean, "conflict_note": string|null}`;
