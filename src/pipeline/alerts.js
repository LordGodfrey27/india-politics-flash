// Optional outbound alert webhook (e.g. Slack/Teams/PagerDuty incoming webhook). Best-effort, never throws.
import { logger } from '../lib/logger.js';

export function notifyAlert(cfg, text) {
  if (!cfg?.alertWebhookUrl) return;
  fetch(cfg.alertWebhookUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: `[India Politics Flash] ${text}` }), signal: AbortSignal.timeout(5000),
  }).catch((e) => logger.warn('alert webhook failed', { error: e.message }));
}
