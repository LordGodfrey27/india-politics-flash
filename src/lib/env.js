// Central, validated configuration. All secrets come from the environment only.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');

// Minimal .env loader (does not override variables already set).
export function loadDotEnv(file = path.join(ROOT, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadDotEnv();

const num = (k, d) => {
  const v = process.env[k];
  if (v === undefined || v === '') return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Env ${k} must be a number`);
  return n;
};
const bool = (k, d) => {
  const v = process.env[k];
  if (v === undefined || v === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
};
const str = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);

export function getConfig() {
  return {
    root: ROOT,
    nodeEnv: str('NODE_ENV', 'development'),
    port: num('PORT', 3000),
    publicBaseUrl: str('PUBLIC_BASE_URL', 'http://localhost:3000'),
    databasePath: path.resolve(ROOT, str('DATABASE_PATH', './data/ipf.sqlite')),
    catalogPath: path.resolve(ROOT, str('CATALOG_PATH', './config/india-news-rss.json')),
    sessionSecret: str('SESSION_SECRET', ''),
    trustProxy: bool('TRUST_PROXY', false),
    // LLM
    llmProvider: str('LLM_PROVIDER', 'anthropic'),
    llmApiKey: str('LLM_API_KEY', ''),
    llmModel: str('LLM_MODEL', 'claude-haiku-5-5'),
    llmBaseUrl: str('LLM_BASE_URL', 'https://api.anthropic.com'),
    geminiApiKey: str('GEMINI_API_KEY', ''),
    geminiModel: str('GEMINI_MODEL', ''),
    geminiMinIntervalMs: Number(str('GEMINI_MIN_INTERVAL_MS', '4500')),
    geminiDailyCap: Number(str('GEMINI_DAILY_CAP', '500')),
    geminiReserve: Number(str('GEMINI_BRIEFING_RESERVE', '30')),
    groqApiKey: str('GROQ_API_KEY', ''),
    groqModel: str('GROQ_MODEL', 'openai/gpt-oss-120b'),
    xaiApiKey: str('XAI_API_KEY', ''),
    xaiModel: str('XAI_MODEL', ''),
    xaiInputUsdPerMTok: Number(str('XAI_INPUT_USD_PER_MTOK', '0.2')),
    xaiOutputUsdPerMTok: Number(str('XAI_OUTPUT_USD_PER_MTOK', '0.5')),
    llmTimeoutMs: num('LLM_TIMEOUT_MS', 30000),
    llmInputUsdPerMTok: num('LLM_INPUT_USD_PER_MTOK', 1),
    llmOutputUsdPerMTok: num('LLM_OUTPUT_USD_PER_MTOK', 5),
    llmDailyBudgetUsd: num('LLM_DAILY_BUDGET_USD', 5),
    llmMonthlyBudgetUsd: num('LLM_MONTHLY_BUDGET_USD', 100),
    // Social (official party X posts via Meltwater saved search)
    meltwaterApiKey: str('MELTWATER_API_KEY', ''),
    meltwaterSearchId: str('MELTWATER_SEARCH_ID', ''),
    socialRefreshMinutes: num('SOCIAL_REFRESH_MINUTES', 15),
    // Freshness / ops
    staleAfterMinutes: num('STALE_AFTER_MINUTES', 30),
    workerHeartbeatMaxAgeSeconds: num('WORKER_HEARTBEAT_MAX_AGE_SECONDS', 90),
    workerConcurrency: num('WORKER_CONCURRENCY', 3),
    readArticles: str('READ_ARTICLES', 'true') !== 'false',
    feedUserAgent: str('FEED_USER_AGENT', 'IndiaPoliticsFlashBot/1.0 (+contact: ops@example.com)'),
    feedMaxBytes: num('FEED_MAX_BYTES', 5 * 1024 * 1024),
    transientDisableAfter: num('FEED_TRANSIENT_DISABLE_AFTER', 10),
    alertWebhookUrl: str('ALERT_WEBHOOK_URL', ''),
    // Review policy: 'hold' = sensitive items wait for a human; 'flag' = publish prominently as unverified
    sensitiveReviewMode: str('SENSITIVE_REVIEW_MODE', 'flag'),
    // Testing only: allow fetching from loopback (local fixture server). Never enable in production.
    ssrfAllowPrivateForTests: bool('SSRF_ALLOW_PRIVATE_FOR_TESTS', false),
    apiRateLimitPerMinute: num('API_RATE_LIMIT_PER_MINUTE', 120),
    loginRateLimitPerMinute: num('LOGIN_RATE_LIMIT_PER_MINUTE', 5),
  };
}

export const config = getConfig();

/** Published site URL: ARCHIVE_SEED_URL if set, else derived from the GitHub repository running the workflow. */
export function siteUrlFromEnv(env = process.env) {
  if (env.ARCHIVE_SEED_URL) return env.ARCHIVE_SEED_URL;
  const [owner, name] = String(env.GITHUB_REPOSITORY || '').split('/');
  return owner && name ? `https://${owner.toLowerCase()}.github.io/${name}/` : undefined;
}
