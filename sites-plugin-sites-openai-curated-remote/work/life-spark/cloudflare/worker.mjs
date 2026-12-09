import { randomUUID } from 'node:crypto';
import { createVoiceHandler } from '../voice-api-core.cjs';

const modelPath = '/voice-assets/vosk-ru-0.22.tar.gz';
const dailyTranslationLimit = 400;
let api;

function buildApi(env) {
  return createVoiceHandler({
    key: env.VOICE_TRIAL_SECRET,
    authUrl: env.VOICE_SUPABASE_URL,
    publishableKey: env.VOICE_SUPABASE_PUBLISHABLE_KEY,
    classroomCapture: true,
    sharePending: false,
    async translateText(text) {
      const day = Math.floor(Date.now() / 86400000);
      const [, quota] = await env.VOICE_DB.batch([
        env.VOICE_DB.prepare('DELETE FROM voice_ai_budget WHERE day < ?').bind(day),
        env.VOICE_DB.prepare(`
          INSERT INTO voice_ai_budget(day, count) VALUES (?, 1)
          ON CONFLICT(day) DO UPDATE SET count = count + 1 WHERE count < ?
          RETURNING count
        `).bind(day, dailyTranslationLimit),
      ]);
      if (!quota.results.length) throw Object.assign(new Error('Daily translation quota'), {
        status: 429, failure: 'daily-translation-limit', publicMessage: '今日全站中文翻译额度已用完，请明天再试。',
      });
      const result = await env.AI.run('@cf/meta/m2m100-1.2b', {
        text, source_lang: 'russian', target_lang: 'chinese',
      });
      const reply = result.translated_text?.trim();
      if (!reply) throw new Error('Empty Workers AI translation');
      return reply;
    },
    clientIp: req => req.headers['cf-connecting-ip'] || 'unknown',
    async startTrial(day, ip) {
      const [, result] = await env.VOICE_DB.batch([
        env.VOICE_DB.prepare('DELETE FROM trial_starts WHERE day < ?').bind(day),
        env.VOICE_DB.prepare(`
          INSERT INTO trial_starts(day, ip, count) VALUES (?, ?, 1)
          ON CONFLICT(day, ip) DO UPDATE SET count = count + 1 WHERE count < 3
          RETURNING count
        `).bind(day, ip),
      ]);
      return result.results.length === 1;
    },
    async allowTranslation(ip) {
      const now = Date.now();
      const cutoff = now - 60000;
      const [, result] = await env.VOICE_DB.batch([
        env.VOICE_DB.prepare('DELETE FROM voice_requests WHERE happened_at <= ?').bind(cutoff),
        env.VOICE_DB.prepare(`
          INSERT INTO voice_requests(id, ip, happened_at)
          SELECT ?, ?, ?
          WHERE (SELECT COUNT(*) FROM voice_requests WHERE ip = ? AND happened_at > ?) < 20
          RETURNING id
        `).bind(randomUUID(), ip, now, ip, cutoff),
      ]);
      return result.results.length === 1;
    },
  });
}

async function serveModel(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const urls = Array.from({ length: 3 }, (_, index) => new URL(`${modelPath}.part${index}`, request.url));
  const parts = await Promise.all(urls.map(url => env.ASSETS.fetch(new Request(url, { method: 'HEAD' }))));
  if (parts.some(part => !part.ok)) return new Response('Model unavailable', { status: 503 });
  const length = parts.reduce((sum, part) => sum + Number(part.headers.get('content-length')), 0);
  const headers = { 'content-type': 'application/gzip', 'cache-control': 'public, max-age=86400' };
  if (length > 0) headers['content-length'] = String(length);
  if (request.method === 'HEAD') return new Response(null, { headers });
  let index = 0;
  let reader;
  const stream = new ReadableStream({
    async pull(controller) {
      while (index < urls.length) {
        if (!reader) {
          const part = await env.ASSETS.fetch(new Request(urls[index]));
          if (!part.ok || !part.body) throw new Error('Model part unavailable');
          reader = part.body.getReader();
        }
        const { value, done } = await reader.read();
        if (!done) {
          controller.enqueue(value);
          return;
        }
        reader.releaseLock();
        reader = undefined;
        index += 1;
      }
      controller.close();
    },
    cancel(reason) { return reader?.cancel(reason); },
  });
  return new Response(stream, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/') return Response.redirect(new URL('/voice.html', url), 302);
    if (url.pathname === modelPath) return serveModel(request, env);
    const route = /^\/api\/voice\/(status|trial|translate|speech-token)$/.exec(url.pathname);
    if (!route) return env.ASSETS.fetch(request);
    if (!env.VOICE_TRIAL_SECRET || !env.VOICE_DB) {
      return Response.json({ error: '旁译听见服务尚未配置。' }, { status: 503 });
    }
    if (request.headers.has('origin') && request.headers.get('origin') !== url.origin) {
      return new Response(null, { status: 403 });
    }
    api ||= buildApi(env);
    return api({
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: request.body?.pipeThrough(new TextDecoderStream()) || [],
    }, route[1]);
  },
};
