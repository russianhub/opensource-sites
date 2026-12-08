const { randomBytes } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { isIP } = require('node:net');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { createVoiceHandler } = require('./voice-api-core.cjs');

function createVoiceApi({ stateDir, authUrl, publishableKey, speechKey, speechRegion, classroomCapture = false, trialSeconds = 7200, trustedProxyHops = 0 }) {
  if (!Number.isSafeInteger(trialSeconds) || trialSeconds < 1 || trialSeconds > 7200 ||
      !Number.isSafeInteger(trustedProxyHops) || trustedProxyHops < 0) {
    throw new Error('Invalid voice trial or proxy settings');
  }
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
  setInterval(() => {
    const cutoff = Date.now() - 60000;
    for (const [ip, times] of limits) {
      if (times.at(-1) <= cutoff) limits.delete(ip);
    }
  }, 60000).unref();

  function clientIp(req) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(value => value.trim());
    const address = trustedProxyHops ? forwarded.at(-trustedProxyHops) : req.socket.remoteAddress;
    const valid = isIP(address || '') ? address : req.socket.remoteAddress;
    return valid?.replace(/^::ffff:/, '') || 'unknown';
  }

  function allowTranslation(ip) {
    const now = Date.now();
    const times = (limits.get(ip) || []).filter(time => time > now - 60000);
    if (times.length >= 20) return false;
    times.push(now);
    limits.set(ip, times);
    return true;
  }

  const handle = createVoiceHandler({
    key, authUrl, publishableKey, speechKey, speechRegion, classroomCapture, trialSeconds,
    clientIp, allowTranslation,
    startTrial(day, ip) {
      clearOld.run(day);
      return Boolean(takeTrial.get(day, ip));
    },
  });
  return async function voiceApi(req, res, route) {
    const response = await handle({
      method: req.method,
      headers: req.headers,
      socket: req.socket,
      body: req.setEncoding('utf8').iterator({ destroyOnReturn: false }),
    }, route);
    req.resume();
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  };
}

module.exports = { createVoiceApi };
