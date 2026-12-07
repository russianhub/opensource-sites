'use strict';

const $ = selector => document.querySelector(selector);
const startButton = $('#voice-start');
const trialButton = $('#voice-trial');
const loginLink = $('#voice-login');
const statusText = $('#voice-status');
const trialTime = $('#voice-trial-time');
const remaining = $('#voice-remaining');
const interim = $('#voice-interim');
const segments = $('#voice-segments');
const empty = $('#voice-empty');
const scroll = $('#voice-scroll');
const firstLatency = $('#voice-first');
const translationLatency = $('#voice-translation');
const size = $('#voice-size');
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const supported = Boolean(window.isSecureContext && SpeechRecognition);

let active;
let accessState;
let trialEndsAt;
let trialCheck;
let accessSequence = 0;
const allowed = () => ['trial', 'member'].includes(accessState);
const latency = (element, start) => {
  element.textContent = `${Math.round(performance.now() - start)} ms`;
};
const scrollToLatest = () => { scroll.scrollTop = scroll.scrollHeight; };
const isAtLatest = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 8;
const setStatus = message => { statusText.textContent = message; };

size.addEventListener('input', () => {
  scroll.style.setProperty('--caption-size', `${size.value}px`);
  scrollToLatest();
});

async function request(action, body = {}) {
  let session;
  try { session = await window.RussianAuth.getSession(); } catch { /* Continue with cookie access. */ }
  const headers = { 'content-type': 'application/json' };
  if (session?.access_token) headers.authorization = `Bearer ${session.access_token}`;
  const response = await fetch(`api/voice/${action}`, {
    method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(18000),
  });
  const result = await response.json();
  if (response.status === 401 && action === 'translate') {
    // Recheck because sign-in may have completed while this request was in flight.
    await refreshAccess();
  }
  if (!response.ok) throw new Error(result.error || '请登录后继续使用。');
  return result;
}

function updateClock() {
  if (accessState !== 'trial') return;
  const seconds = Math.max(0, Math.ceil((trialEndsAt - performance.now()) / 1000));
  const two = value => String(value).padStart(2, '0');
  remaining.textContent = `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

function applyAccess(result, receivedAt) {
  const prior = accessState;
  accessState = result.state;
  const permitted = allowed();
  clearTimeout(trialCheck);
  trialTime.hidden = result.state !== 'trial';
  if (!trialTime.hidden) {
    const left = Math.max(0, result.expiresAt - result.serverNow);
    trialEndsAt = receivedAt + left;
    updateClock();
    // The local clock only renders the countdown and schedules a server check.
    trialCheck = setTimeout(() => refreshAccess(true), left + 100);
  }
  loginLink.hidden = result.state === 'member';
  trialButton.hidden = result.state !== 'guest';
  trialButton.disabled = !supported;
  startButton.hidden = !permitted;
  startButton.disabled = !supported;
  if (!permitted && active) stopRecognition(true);
  if (result.state === 'expired') setStatus('试用已结束，请登录继续使用。');
  else if (!supported) setStatus('此浏览器无法识别语音。请用支持语音识别的浏览器打开，例如 iPhone 上的 Safari。');
  else if (result.state === 'guest') setStatus('可免费试用 2 小时，也可以登录使用。');
  else if (prior !== result.state) setStatus('可以开始收音。');
}

async function refreshAccess(atBoundary = false) {
  const sequence = ++accessSequence;
  try {
    const result = await request('status');
    if (sequence === accessSequence) applyAccess(result, performance.now());
  } catch {
    if (sequence !== accessSequence) return;
    if (atBoundary || !accessState) {
      stopRecognition(true);
      startButton.disabled = true;
      loginLink.hidden = false;
      setStatus('暂时无法验证访问状态，请检查网络后重试。');
    }
  }
}

trialButton.addEventListener('click', async () => {
  const sequence = ++accessSequence;
  trialButton.disabled = true;
  try {
    const result = await request('trial');
    if (sequence === accessSequence) applyAccess(result, performance.now());
  } catch (error) {
    if (sequence === accessSequence) {
      setStatus(error.message);
      trialButton.disabled = !supported;
    }
  }
});

function showPartial(text) {
  interim.textContent = text;
  interim.hidden = !text;
  if (text) empty.hidden = true;
  scrollToLatest();
}

function addSegment(source) {
  const finalizedAt = performance.now();
  const row = document.createElement('li');
  const original = document.createElement('p');
  original.lang = 'ru';
  original.textContent = source;
  const translation = document.createElement('p');
  translation.className = 'voice-translation';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重试翻译';
  retry.hidden = true;
  row.append(original, translation, retry);
  segments.append(row);
  empty.hidden = true;
  translationLatency.textContent = '—';
  scrollToLatest();

  async function translate(event) {
    retry.hidden = true;
    translation.textContent = '翻译中…';
    try {
      const { reply } = await request('translate', { text: source });
      const follow = isAtLatest();
      translation.textContent = reply;
      if (row === segments.lastElementChild && !event) latency(translationLatency, finalizedAt);
      if (follow) scrollToLatest();
    } catch (error) {
      translation.textContent = navigator.onLine ? error.message : '网络已断开。';
      retry.hidden = false;
    }
  }

  retry.addEventListener('click', translate);
  translate();
}

function finishRecognition(run, message, retry = false) {
  if (active !== run) return;
  active = null;
  clearTimeout(run.stopTimer);
  startButton.textContent = retry ? '重试收音' : '开始收音';
  showPartial('');
  if (message) setStatus(message);
}

function stopRecognition(immediately = false) {
  const run = active;
  if (!run) return;
  if (immediately) {
    finishRecognition(run);
    run.recognizer.abort();
    return;
  }
  if (run.stopTimer) return;
  run.stopTimer = setTimeout(() => {
    finishRecognition(run, '收音已停止。');
    run.recognizer.abort();
  }, 2000);
  run.recognizer.stop();
}

function beginRecognition() {
  const recognizer = new SpeechRecognition();
  const run = { recognizer };
  active = run;
  recognizer.lang = 'ru-RU';
  recognizer.continuous = true;
  recognizer.interimResults = true;
  startButton.textContent = '停止收音';
  firstLatency.textContent = translationLatency.textContent = '—';
  setStatus('正在连接麦克风…');

  recognizer.onstart = () => {
    if (active === run && !run.stopTimer) setStatus('正在听俄语…');
  };
  recognizer.onspeechstart = () => { run.speechAt = performance.now(); };
  recognizer.onresult = event => {
    if (active !== run || !allowed()) return;
    const partial = [];
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const text = result[0]?.transcript?.trim();
      if (!text) continue;
      if (result.isFinal) {
        addSegment(text);
        run.speechAt = undefined;
      } else {
        partial.push(text);
      }
    }
    if (partial.length && run.speechAt !== undefined) {
      latency(firstLatency, run.speechAt);
      run.speechAt = undefined;
    }
    showPartial(partial.join(' '));
  };
  recognizer.onerror = ({ error }) => {
    const messages = {
      'not-allowed': '麦克风权限被拒绝，请在浏览器设置中允许后重试。',
      'service-not-allowed': '浏览器的语音识别服务不可用，请用 Safari 或 Chrome 打开。',
      'audio-capture': '找不到可用的麦克风。',
      'no-speech': '没有听到清楚的语音，请靠近麦克风后重试。',
      network: '语音识别连接中断，请联网后重试。',
    };
    finishRecognition(run, messages[error] || '收音中断，请重试。', true);
  };
  recognizer.onend = () => finishRecognition(run, '收音已结束，可以再次开始。');
  try {
    recognizer.start();
  } catch {
    finishRecognition(run, '无法启动麦克风，请重试。', true);
  }
}

startButton.addEventListener('click', () => {
  if (active) stopRecognition();
  else if (allowed()) beginRecognition();
  else refreshAccess();
});

window.addEventListener('offline', () => {
  stopRecognition(true);
  setStatus('网络已断开，请联网后重试。');
});
window.addEventListener('online', () => refreshAccess());
window.addEventListener('storage', event => {
  if (event.key?.endsWith('-auth-token')) refreshAccess();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshAccess();
});
window.addEventListener('pagehide', () => stopRecognition(true));
setInterval(updateClock, 250);
refreshAccess();
