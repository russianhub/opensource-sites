const { createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { isIP } = require('node:net');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const cookieName = 'pangyi_trial';
const dayMs = 86400000;
const cacheTtlMs = 5 * 60000;

function createVoiceApi({ stateDir, authUrl, publishableKey, speechKey, speechRegion, classroomCapture = false, trialSeconds = 7200, trustedProxyHops = 0 }) {
  if (!Number.isSafeInteger(trialSeconds) || trialSeconds < 1 || trialSeconds > 7200 ||
      !Number.isSafeInteger(trustedProxyHops) || trustedProxyHops < 0) {
    throw new Error('Invalid voice trial or proxy settings');
  }
  const quietCapture = Boolean(speechKey && /^[a-z0-9]+$/.test(speechRegion || ''));
  if ((speechKey || speechRegion) && !quietCapture) throw new Error('Both Azure Speech settings are required');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const keyPath = join(stateDir, 'trial-signing.key');
  try {
    writeFileSync(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const key = readFileSync(keyPath);
  const db = new DatabaseSync(join(stateDir, 'limits.sqlite'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS trial_starts (
      day INTEGER NOT NULL, ip TEXT NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (day, ip)
    );
  `);
  const takeTrial = db.prepare(`
    INSERT INTO trial_starts(day, ip, count) VALUES (?, ?, 1)
    ON CONFLICT(day, ip) DO UPDATE SET count = count + 1 WHERE count < 3
    RETURNING count
  `);
  const clearOld = db.prepare('DELETE FROM trial_starts WHERE day < ?');
  const limits = new Map();
  const translations = new Map();
  const pending = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [ip, times] of limits) {
      if (times.at(-1) <= now - 60000) limits.delete(ip);
    }
    for (const [hash, entry] of translations) {
      if (entry.expiresAt <= now) translations.delete(hash);
    }
  }, 60000);
  cleanup.unref();

  const sign = value => createHmac('sha256', key).update(value).digest('base64url');

  function clientIp(req) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(value => value.trim());
    const address = trustedProxyHops ? forwarded.at(-trustedProxyHops) : req.socket.remoteAddress;
    const valid = isIP(address || '') ? address : req.socket.remoteAddress;
    return sign(`ip:${valid?.replace(/^::ffff:/, '')}`);
  }

  function trialFrom(req) {
    const token = (req.headers.cookie || '').split(';').map(value => value.trim())
      .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const match = /^(\d{13}\.\d{13}\.[\w-]{22})\.([\w-]{43})$/.exec(token || '');
    if (!match || !timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(match[1])))) return null;
    const [startedAt, expiresAt] = match[1].split('.').map(Number);
    return { startedAt, expiresAt };
  }

  async function isSignedIn(req) {
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) return false;
    const response = await fetch(`${authUrl}/auth/v1/user`, {
      headers: { authorization, apikey: publishableKey },
      signal: AbortSignal.timeout(6000),
    });
    if (response.status === 401 || response.status === 403) return false;
    if (!response.ok) throw new Error('Login service unavailable');
    return Boolean((await response.json()).id);
  }

  function access(req, signedIn) {
    const serverNow = Date.now();
    if (signedIn) return { state: 'member', serverNow };
    const trial = trialFrom(req);
    if (!trial) return { state: 'guest', serverNow };
    return { state: trial.expiresAt > serverNow ? 'trial' : 'expired', serverNow, ...trial };
  }

  function allowTranslation(ip) {
    const now = Date.now();
    const times = (limits.get(ip) || []).filter(time => time > now - 60000);
    if (times.length >= 20) return false;
    times.push(now);
    limits.set(ip, times);
    return true;
  }

  async function translate(text) {
    const hash = createHash('sha256').update(text).digest('hex');
    const cached = translations.get(hash);
    if (cached?.expiresAt > Date.now()) return cached.reply;
    if (pending.has(hash)) return pending.get(hash);
    const request = (async () => {
      const parts = [];
      let current = '';
      for (const word of text.split(/\s+/)) {
        const joined = current ? `${current} ${word}` : word;
        if (Buffer.byteLength(joined) <= 500) {
          current = joined;
        } else {
          if (current) parts.push(current);
          current = '';
          for (const char of word) {
            if (Buffer.byteLength(current + char) > 500) {
              parts.push(current);
              current = '';
            }
            current += char;
          }
        }
      }
      if (current) parts.push(current);
      // Node fetch pools HTTPS connections. All parts share a deadline and connection pool.
      const signal = AbortSignal.timeout(1800);
      const replies = await Promise.all(parts.map(async part => {
        const query = new URLSearchParams({ q: part, langpair: 'ru|zh-CN' });
        const response = await fetch(`https://api.mymemory.translated.net/get?${query}`, {
          signal,
        });
        if (!response.ok) throw new Error('MyMemory HTTP error');
        const result = await response.json();
        if (Number(result.responseStatus) === 429 || Number(result.quotaFinished) === 1 ||
            (Number(response.headers.get('retry-after')) > 0 && result.responseDetails)) {
          throw Object.assign(new Error('MyMemory quota'), { status: 503, publicMessage: 'MyMemory 免费额度暂不可用，请稍后重试。' });
        }
        const reply = result.responseData?.translatedText?.trim();
        if (Number(result.responseStatus) !== 200 || !reply) throw new Error('Invalid MyMemory response');
        return reply;
      }));
      const reply = replies.join(' ');
      if (translations.size >= 256) translations.delete(translations.keys().next().value);
      translations.set(hash, { reply, expiresAt: Date.now() + cacheTtlMs });
      return reply;
    })();
    pending.set(hash, request);
    try {
      return await request;
    } finally {
      pending.delete(hash);
    }
  }

  return async function voiceApi(req, res, route) {
    const respond = (status, data, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
      res.end(JSON.stringify(data));
    };
    if (req.method !== 'POST') return respond(405, {});
    if (req.headers['sec-fetch-site'] === 'cross-site' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return respond(403, {});
    }
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8').iterator({ destroyOnReturn: false })) {
        body += chunk;
        if (Buffer.byteLength(body) > 8192) {
          req.resume();
          return respond(413, { error: '文本太长。' });
        }
      }
      let parsed;
      try { parsed = JSON.parse(body); } catch { return respond(400, {}); }

      const signedIn = await isSignedIn(req);
      const current = access(req, signedIn);
      if (route === 'status') return respond(200, { ...current, quietCapture, classroomCapture });
      if (route === 'trial') {
        if (current.state !== 'guest') return respond(200, current);
        const day = Math.floor(current.serverNow / dayMs);
        clearOld.run(day);
        if (!takeTrial.get(day, clientIp(req))) {
          return respond(429, { error: '当前网络今天已开通 3 次游客试用，请登录继续使用。' });
        }
        const startedAt = current.serverNow;
        const expiresAt = startedAt + trialSeconds * 1000;
        const value = `${startedAt}.${expiresAt}.${randomBytes(16).toString('base64url')}`;
        // Keep the expired signed token as a marker until the browser clears it.
        const cookie = `${cookieName}=${value}.${sign(value)}; Path=/api/voice/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`;
        return respond(201, { state: 'trial', serverNow: startedAt, startedAt, expiresAt }, { 'set-cookie': cookie });
      }
      if (current.state !== 'trial' && current.state !== 'member') {
        return respond(401, current);
      }
      if (route === 'speech-token') {
        if (!quietCapture) return respond(503, { error: '独立收音尚未配置。' });
        if (!allowTranslation(clientIp(req))) return respond(429, { error: '请求过于频繁，请稍后重试。' });
        const response = await fetch(`https://${speechRegion}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
          method: 'POST',
          headers: { 'Ocp-Apim-Subscription-Key': speechKey },
          signal: AbortSignal.timeout(6000),
        });
        if (!response.ok) return respond(502, { error: '暂时无法连接语音识别服务。' });
        return respond(200, { region: speechRegion, token: await response.text() });
      }
      const text = typeof parsed?.text === 'string' ? parsed.text.trim() : '';
      if (!text || Buffer.byteLength(text) > 2500) return respond(400, { error: '俄语字幕为空或过长。' });
      if (!allowTranslation(clientIp(req))) {
        return respond(429, { error: '当前网络每分钟最多翻译 20 次，请稍后重试。' });
      }
      const reply = await translate(text);
      if (access(req, signedIn).state === 'expired') return respond(401, access(req, false));
      return respond(200, { reply });
    } catch (error) {
      return respond(error.status || 502, { error: error.publicMessage || '服务暂不可用，请稍后重试。' });
    }
  };
}

module.exports = { createVoiceApi };
