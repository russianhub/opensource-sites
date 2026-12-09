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
const modeSelect = $('#voice-mode');
let quietCapture = false;
let classroomCapture = false;
function selectedEngine() {
  if (!window.isSecureContext) return null;
  if (modeSelect.value === 'standard') return SpeechRecognition ? 'standard' : null;
  if (!navigator.mediaDevices?.getUserMedia) return null;
  if (classroomCapture && window.AudioContext) return 'classroom';
  return quietCapture ? 'azure' : null;
}
const supported = () => Boolean(selectedEngine());

let active;
let reconnectTimer;
let resumeWhenOnline = false;
let accessState;
let trialEndsAt;
let trialCheck;
let accessSequence = 0;
const allowed = () => ['trial', 'member'].includes(accessState);
const firstSamples = [];
const recentSegments = new Map();
let nextSegmentId = 0;
let translationsInFlight = 0;
const waitingTranslations = [];
let authorization;

function recordLatency(element, average, duration, samples) {
  element.textContent = `${Math.round(duration)} ms`;
  average.textContent = samples.length
    ? `${Math.round(samples.reduce((sum, value) => sum + value, 0) / samples.length)} ms`
    : '—';
}

const scrollToLatest = () => { scroll.scrollTop = scroll.scrollHeight; };
const isAtLatest = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 8;
const setStatus = message => { statusText.textContent = message; };

size.addEventListener('input', () => {
  scroll.style.setProperty('--caption-size', `${size.value}px`);
  scrollToLatest();
});

async function request(action, body = {}, signal = AbortSignal.timeout(18000)) {
  if (action !== 'translate') {
    try {
      authorization = (await window.RussianAuth.getSession())?.access_token;
    } catch { /* Continue with cookie access. */ }
  }
  const headers = { 'content-type': 'application/json' };
  if (authorization) headers.authorization = `Bearer ${authorization}`;
  const response = await fetch(`api/voice/${action}`, {
    method: 'POST', headers, body: JSON.stringify(body), signal,
  });
  const result = await response.json();
  if (response.status === 401 && action === 'translate') refreshAccess();
  if (!response.ok) {
    throw Object.assign(new Error(result.error || '请登录后继续使用。'), { status: response.status, publicMessage: result.error });
  }
  return result;
}

function updateClock() {
  if (accessState !== 'trial') return;
  const seconds = Math.max(0, Math.ceil((trialEndsAt - performance.now()) / 1000));
  const two = value => String(value).padStart(2, '0');
  remaining.textContent = `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;
}

function renderMode() {
  const engine = selectedEngine();
  const waiting = reconnectTimer !== undefined || resumeWhenOnline;
  modeSelect.disabled = Boolean(active || waiting);
  startButton.disabled = !(active || waiting || (allowed() && engine));
  $('#voice-recognition-provider').textContent = engine === 'classroom'
    ? '俄语在本机识别，音频不离开设备'
    : engine === 'azure' ? '麦克风音频交由 Azure Speech 实时识别'
      : engine === 'standard' ? '语音由浏览器语音服务识别' : '课堂静音收音当前不可用';
}

modeSelect.addEventListener('change', () => {
  renderMode();
  setStatus(supported() ? '可以开始收音。' : '当前设备或预览暂不支持所选方式。');
});

function applyAccess(result, receivedAt) {
  const prior = accessState;
  if (typeof result.quietCapture === 'boolean') quietCapture = result.quietCapture;
  if (typeof result.classroomCapture === 'boolean') classroomCapture = result.classroomCapture;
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
  trialButton.disabled = false;
  startButton.hidden = !permitted;
  $('#voice-mode-label').hidden = !permitted;
  if (!permitted) stopRecognition(true);
  renderMode();
  if (result.state === 'expired') setStatus('试用已结束，请登录继续使用。');
  else if (result.state === 'guest') setStatus('可免费试用 2 小时，也可以登录使用。');
  else if (!supported()) setStatus('当前设备或预览无法启动课堂静音收音。');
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
      trialButton.disabled = false;
    }
  }
});

function showPartial(text) {
  interim.textContent = text;
  interim.hidden = !text;
  if (text) empty.hidden = true;
  scrollToLatest();
}

async function fetchTranslation(job) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const cancel = () => controller.abort(job.controller.signal.reason);
    if (job.controller.signal.aborted) cancel();
    else job.controller.signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => controller.abort(), 2000);
    try {
      const { reply } = await request('translate', { text: job.text }, controller.signal);
      return { reply, receivedAt: performance.now() };
    } catch (error) {
      if (attempt || job.controller.signal.aborted || (error.status && error.status < 500)) throw error;
    } finally {
      clearTimeout(timer);
      job.controller.signal.removeEventListener('abort', cancel);
    }
  }
}

function dispatchTranslations() {
  while (translationsInFlight < 3 && waitingTranslations.length) {
    const nextFinal = waitingTranslations.findIndex(job => job.final);
    const [job] = waitingTranslations.splice(Math.max(0, nextFinal), 1);
    if (job.controller.signal.aborted) {
      job.reject(job.controller.signal.reason);
      continue;
    }
    translationsInFlight += 1;
    fetchTranslation(job).then(job.resolve, job.reject).finally(() => {
      translationsInFlight -= 1;
      dispatchTranslations();
    });
  }
}

function startTranslation(text, final = false) {
  const job = { text, final, controller: new AbortController() };
  job.promise = new Promise((resolve, reject) => {
    Object.assign(job, { resolve, reject });
  });
  job.promise.catch(() => {});
  waitingTranslations.push(job);
  dispatchTranslations();
  return job;
}

function addSegment(source, speculative) {
  const finalizedAt = performance.now();
  const id = ++nextSegmentId;
  recentSegments.set(id, null);
  if (recentSegments.size > 5) recentSegments.delete(recentSegments.keys().next().value);
  const row = document.createElement('li');
  row.id = `voice-segment-${id}`;
  const original = document.createElement('p');
  original.lang = 'ru';
  original.textContent = source;
  const translation = document.createElement('p');
  translation.className = 'voice-translation';
  translation.textContent = '翻译中…';
  row.append(original, translation);
  segments.append(row);
  empty.hidden = true;
  scrollToLatest();

  const job = speculative?.text === source ? speculative : startTranslation(source, true);
  job.final = true;
  job.promise.then(({ reply, receivedAt }) => {
    const target = document.getElementById(`voice-segment-${id}`);
    if (!target) return;
    target.querySelector('.voice-translation').textContent = reply;
    if (recentSegments.has(id)) {
      const duration = Math.max(0, receivedAt - finalizedAt);
      recentSegments.set(id, duration);
      recordLatency(translationLatency, $('#voice-translation-average'), duration,
        [...recentSegments.values()].filter(value => value !== null));
    }
  }, error => {
    const message = error.publicMessage || (!navigator.onLine ? '网络已断开，暂时无法翻译。'
      : error.name === 'AbortError' || error.name === 'TimeoutError' ? '翻译超时，请稍后再试。'
        : '翻译服务暂不可用，请稍后重试。');
    translation.textContent = message;
  });
}

const words = text => text.trim().split(/\s+/).filter(Boolean);
const comparable = word => word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

function deduplicate(tokens) {
  const result = [];
  for (const token of tokens) {
    result.push(token);
    for (let length = Math.min(6, Math.floor(result.length / 2)); length > 0; length -= 1) {
      const end = result.length;
      const repeat = result.slice(end - length);
      if (repeat.every((word, index) => {
        const key = comparable(word);
        return key && key === comparable(result[end - 2 * length + index]);
      })) {
        const punctuation = repeat.at(-1).match(/[,;:.!?…]+$/)?.[0];
        result.splice(end - length);
        if (punctuation) result[result.length - 1] = result.at(-1).replace(/[,;:.!?…]+$/, '') + punctuation;
        break;
      }
    }
  }
  return result.join(' ');
}

function naturalBoundary(tokens) {
  for (let position = 12; position >= 6; position -= 1) {
    if (/[,;:.!?…]$/.test(tokens[position - 1]) ||
        /^(и|а|но|или|что|чтобы|потому|если|когда|хотя|зато)$/.test(comparable(tokens[position]))) {
      return position;
    }
  }
  return 12;
}

function clearDraftTimers(draft) {
  clearTimeout(draft.stableTimer);
  clearTimeout(draft.idleTimer);
}

function alignDraftBoundary(draft, tokens) {
  const anchor = draft.boundary;
  if (!anchor?.length) return;
  const matchesAt = end => anchor.every((word, index) =>
    word === comparable(tokens[end - anchor.length + index] || ''));
  if (matchesAt(draft.consumed)) return;

  const candidates = [];
  for (let end = Math.max(anchor.length, draft.consumed - 4);
    end <= Math.min(tokens.length, draft.consumed + 4); end += 1) {
    if (matchesAt(end)) candidates.push(end);
  }
  if (candidates.length === 1) [draft.consumed] = candidates;
}

function commitDraft(draft, tokens, count) {
  const committed = tokens.slice(0, count);
  const source = deduplicate(committed);
  if (count > 0) {
    const boundary = [...(draft.boundary || []), ...committed.map(comparable)].slice(-2);
    draft.boundary = boundary.length === 2 && boundary.every(Boolean) ? boundary : null;
  }
  if (draft.job?.text !== source) draft.job?.controller.abort();
  if (source) addSegment(source, draft.job);
  draft.job = null;
  draft.consumed += count;
}

function renderDrafts(run) {
  showPartial([...run.drafts.values()].map(draft => draft.text).filter(Boolean).join(' '));
}

function handleResult(run, index, result) {
  const draft = run.drafts.get(index) || { consumed: 0, text: '' };
  const raw = words(result[0]?.transcript || '');
  alignDraftBoundary(draft, raw);
  let tokens = raw.slice(draft.consumed);
  if (result.isFinal) {
    clearDraftTimers(draft);
    while (tokens.length > 12) {
      const count = naturalBoundary(tokens);
      commitDraft(draft, tokens, count);
      tokens = tokens.slice(count);
    }
    commitDraft(draft, tokens, tokens.length);
    run.drafts.delete(index);
    return;
  }
  while (tokens.length > 12) {
    const count = naturalBoundary(tokens);
    commitDraft(draft, tokens, count);
    tokens = tokens.slice(count);
  }
  const text = tokens.join(' ');
  run.drafts.set(index, draft);
  if (text === draft.text) return;

  clearDraftTimers(draft);
  draft.job?.controller.abort();
  draft.job = null;
  draft.text = text;
  draft.tokens = tokens;
  if (!text) return;
  const source = deduplicate(tokens);
  if (words(source).filter(comparable).length > 4) {
    draft.stableTimer = setTimeout(() => {
      draft.job = startTranslation(source);
    }, 400);
  }
  draft.idleTimer = setTimeout(() => {
    clearTimeout(draft.stableTimer);
    commitDraft(draft, tokens, tokens.length);
    draft.text = '';
    draft.tokens = [];
    renderDrafts(run);
  }, 1200);
}

function finishRecognition(run, message, retry = false) {
  if (active !== run) return;
  active = null;
  clearTimeout(run.stopTimer);
  for (const draft of run.drafts.values()) {
    clearDraftTimers(draft);
    draft.job?.controller.abort();
  }
  startButton.textContent = retry ? '重试收音' : '开始收音';
  renderMode();
  showPartial('');
  if (message) setStatus(message);
}

function stopRecognition(immediately = false) {
  const waiting = reconnectTimer !== undefined || resumeWhenOnline;
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  resumeWhenOnline = false;
  const run = active;
  if (!run) {
    if (waiting) startButton.textContent = '开始收音';
    renderMode();
    return;
  }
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

function reconnectRecognition() {
  setStatus('识别连接中断，正在重连…');
  startButton.textContent = '取消重连';
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    if (allowed() && navigator.onLine && !document.hidden) {
      beginRecognition(true);
    } else {
      startButton.textContent = '重试收音';
      setStatus('识别已暂停，请重新开始。');
      renderMode();
    }
  }, 750);
  renderMode();
}

function beginRecognition(usedRecovery = false) {
  const engine = selectedEngine();
  if (!engine) return;
  const recognizer = engine === 'classroom' ? window.createClassroomCapture()
    : engine === 'azure' ? window.createQuietVoiceCapture(signal => request('speech-token', {}, signal))
      : new SpeechRecognition();
  const run = { recognizer, engine, usedRecovery, drafts: new Map() };
  active = run;
  renderMode();
  recognizer.lang = 'ru-RU';
  recognizer.continuous = true;
  recognizer.interimResults = true;
  startButton.textContent = '停止收音';
  firstLatency.textContent = translationLatency.textContent = '—';
  setStatus('正在连接麦克风…');

  recognizer.onloading = () => setStatus('正在准备本地俄语模型，首次载入约 45 MB…');
  recognizer.onstart = () => {
    if (active === run && !run.stopTimer) setStatus('正在听俄语…');
  };
  recognizer.onspeechstart = event => {
    const now = performance.now();
    const timestamp = event.timeStamp > performance.timeOrigin
      ? event.timeStamp - performance.timeOrigin : event.timeStamp;
    run.speechAt = timestamp > 0 && timestamp <= now ? timestamp : now;
  };
  recognizer.onresult = event => {
    if (active !== run || !allowed()) return;
    for (const [index, draft] of run.drafts) {
      if (index >= event.results.length) {
        clearDraftTimers(draft);
        draft.job?.controller.abort();
        run.drafts.delete(index);
      }
    }
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      handleResult(run, index, event.results[index]);
    }
    renderDrafts(run);
    if (event.results.length) run.receivedResult = true;
    if (!interim.hidden && run.speechAt !== undefined) {
      const detectedAt = run.speechAt;
      run.speechAt = undefined;
      requestAnimationFrame(() => {
        const duration = performance.now() - detectedAt;
        firstSamples.push(duration);
        if (firstSamples.length > 5) firstSamples.shift();
        recordLatency(firstLatency, $('#voice-first-average'), duration, firstSamples);
      });
    } else if (interim.hidden && event.results[event.resultIndex]?.isFinal) {
      run.speechAt = undefined;
    }
  };
  recognizer.onerror = ({ error }) => {
    if (active !== run) return;
    if (error === 'network' && !run.stopTimer && !run.usedRecovery &&
        navigator.onLine && allowed() && !document.hidden) {
      finishRecognition(run);
      recognizer.abort();
      reconnectRecognition();
      return;
    }
    const messages = {
      'not-allowed': '麦克风权限被拒绝，请在浏览器设置中允许后重试。',
      'service-not-allowed': '浏览器的语音识别服务不可用，请用 Safari 或 Chrome 打开。',
      'audio-capture': '找不到可用的麦克风。',
      'no-speech': '没有听到清楚的语音，请靠近麦克风后重试。',
      network: '语音识别服务连接不稳定，请重试收音。',
      'local-model': '课堂静音识别启动失败，请重试。',
    };
    finishRecognition(run, messages[error] || '收音中断，请重试。', true);
  };
  recognizer.onend = () => {
    if (active !== run) return;
    for (const draft of run.drafts.values()) {
      if (draft.tokens?.length) commitDraft(draft, draft.tokens, draft.tokens.length);
    }
    const resume = run.engine === 'standard' && !run.stopTimer && run.receivedResult && allowed() && !document.hidden;
    finishRecognition(run, '收音已结束，可以再次开始。');
    if (resume) beginRecognition(run.usedRecovery);
  };
  try {
    recognizer.start();
  } catch {
    finishRecognition(run, '无法启动麦克风，请重试。', true);
  }
}

startButton.addEventListener('click', () => {
  if (reconnectTimer !== undefined || resumeWhenOnline) {
    stopRecognition();
    setStatus('收音已停止。');
  } else if (active) stopRecognition();
  else if (allowed()) beginRecognition();
  else refreshAccess();
});

window.addEventListener('offline', () => {
  if (active?.engine === 'classroom') {
    setStatus('俄语继续在本机识别。中文翻译需要联网。');
    return;
  }
  const resume = Boolean((active && !active.stopTimer) || reconnectTimer !== undefined);
  stopRecognition(true);
  resumeWhenOnline = resume;
  if (resume) startButton.textContent = '取消重连';
  renderMode();
  setStatus(resume ? '网络已断开，恢复后会尝试重连。' : '网络已断开，请检查网络。');
});
window.addEventListener('online', async () => {
  await refreshAccess(true);
  if (active?.engine === 'classroom') setStatus('网络已恢复，正在听俄语…');
  if (!resumeWhenOnline) return;
  resumeWhenOnline = false;
  if (allowed() && !startButton.disabled && !document.hidden) reconnectRecognition();
  else startButton.textContent = '重试收音';
});
window.addEventListener('storage', event => {
  if (event.key?.endsWith('-auth-token')) refreshAccess();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshAccess();
});
window.addEventListener('pagehide', () => stopRecognition(true));
setInterval(updateClock, 250);
window.RussianAuth?.getClient?.().then(client => {
  client.auth.onAuthStateChange((_event, session) => {
    authorization = session?.access_token;
  });
}).catch(() => {});
refreshAccess();
