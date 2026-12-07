'use strict';

const startButton = document.querySelector('#voice-start');
const loginLink = document.querySelector('#voice-login');
const statusText = document.querySelector('#voice-status');
const interim = document.querySelector('#voice-interim');
const segments = document.querySelector('#voice-segments');
const empty = document.querySelector('#voice-empty');
const scroll = document.querySelector('#voice-scroll');
const firstLatency = document.querySelector('#voice-first');
const translationLatency = document.querySelector('#voice-translation');
const size = document.querySelector('#voice-size');

let client;
let active;
let viewGeneration = 0;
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

function showPartial(text) {
  interim.textContent = text;
  interim.hidden = !text;
  if (text) empty.hidden = true;
  scrollToLatest();
}

function addSegment(source, preceding, generation) {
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
  scrollToLatest();

  async function translate(event) {
    retry.hidden = true;
    translation.textContent = '翻译中…';
    try {
      const { data, error } = await client.functions.invoke('russian-agent', {
        body: { mode: 'ru-zh-captions', message: source, preceding },
        signal: AbortSignal.timeout(12000),
      });
      if (error || data?.mode !== 'ru-zh-captions' || typeof data.reply !== 'string' || !data.reply.trim()) {
        throw new Error('Missing translation');
      }
      const follow = isAtLatest();
      translation.textContent = data.reply.trim();
      if (row === segments.lastElementChild && generation === viewGeneration) {
        if (!event) latency(translationLatency, finalizedAt);
      }
      if (follow) scrollToLatest();
    } catch {
      translation.textContent = navigator.onLine ? '译文暂不可用。' : '网络已断开。';
      retry.hidden = false;
    }
  }

  retry.addEventListener('click', translate);
  if (generation === viewGeneration) translationLatency.textContent = '—';
  translate();
}

async function getCredentials(signal) {
  const { data, error } = await client.functions.invoke('russian-agent', {
    body: { mode: 'azure-speech-token' },
    signal,
  });
  if (error || !data?.token) {
    if (error?.context?.status === 401) throw new Error('登录已失效，请重新登录后重试。');
    throw new Error('无法连接语音识别服务，请稍后重试。');
  }
  return data;
}

function end(run, message, retry = false) {
  if (active !== run) return;
  active = null;
  run.abort.abort();
  clearTimeout(run.deadline);
  clearInterval(run.renewal);
  run.stream?.getTracks().forEach(track => track.stop());
  try {
    run.recognizer?.close();
  } finally {
    showPartial('');
    startButton.disabled = false;
    startButton.textContent = retry ? '重试收音' : '开始收音';
    setStatus(message);
  }
}

async function begin() {
  const run = { abort: new AbortController(), recent: [], generation: ++viewGeneration };
  const stillActive = () => active === run;
  const failed = message => end(run, message, true);
  active = run;
  startButton.disabled = true;
  firstLatency.textContent = translationLatency.textContent = '—';
  setStatus('正在连接麦克风和语音服务…');
  try {
    // Request input during the tap, before any network round trip on mobile Safari.
    const input = navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true },
    }).then(stream => {
      if (!stillActive()) stream.getTracks().forEach(track => track.stop());
      else run.stream = stream;
      return stream;
    });
    const [stream, credentials] = await Promise.all([
      input,
      getCredentials(AbortSignal.any([run.abort.signal, AbortSignal.timeout(10000)])),
    ]);
    if (!stillActive()) return;

    stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
      failed('麦克风已断开，请重新连接后重试。');
    }));
    run.recognizer = window.createVoiceRecognizer({
      credentials, stream,
      onSpeech() {
        run.speechAt = performance.now();
      },
      onPartial(result) {
        if (!stillActive() || !result.text) return;
        if (run.speechAt !== undefined) {
          latency(firstLatency, run.speechAt);
          run.speechAt = undefined;
        }
        showPartial(result.text);
      },
      onFinal(result) {
        if (!stillActive()) return;
        const text = result?.text?.trim();
        run.speechAt = undefined;
        showPartial('');
        if (!text) return;
        addSegment(text, run.recent.slice(), run.generation);
        run.recent.push(text);
        if (run.recent.length > 5) run.recent.shift();
      },
      onError() {
        failed(navigator.onLine ? '语音识别中断，请重试。' : '网络已断开，请联网后重试。');
      },
      onEnd() {
        if (run.stopping) end(run, '收音已停止。');
        else failed('语音连接已结束，请重试。');
      },
    });
    run.deadline = setTimeout(() => failed('连接语音服务超时，请重试。'), 10000);
    await run.recognizer.start();
    if (!stillActive()) return;
    clearTimeout(run.deadline);
    run.renewal = setInterval(async () => {
      try {
        const credentials = await getCredentials(AbortSignal.any([run.abort.signal, AbortSignal.timeout(10000)]));
        if (stillActive()) run.recognizer.renew(credentials.token);
      } catch {
        failed('语音连接已过期，请重试。');
      }
    }, 8 * 60 * 1000);
    startButton.textContent = '停止收音';
    startButton.disabled = false;
    setStatus('正在听俄语…');
  } catch (error) {
    if (error?.name === 'NotAllowedError') failed('麦克风权限被拒绝，请在浏览器设置中允许后重试。');
    else if (['NotFoundError', 'NotReadableError', 'AbortError'].includes(error?.name)) failed('麦克风不可用，请检查设备后重试。');
    else if (!navigator.onLine) failed('网络已断开，请联网后重试。');
    else failed(error instanceof Error ? error.message : '无法启动语音识别，请重试。');
  }
}

startButton.addEventListener('click', async () => {
  const run = active;
  if (!run) return begin();

  run.stopping = true;
  startButton.disabled = true;
  setStatus('正在结束收音…');
  run.deadline = setTimeout(() => end(run, '收音已停止。'), 2500);
  try {
    await run.recognizer.stop();
    end(run, '收音已停止。');
  } catch {
    end(run, '收音已中断，可以重试。', true);
  }
});

window.addEventListener('offline', () => {
  if (active) end(active, '网络已断开，请联网后重试。', true);
});
window.addEventListener('pagehide', () => {
  if (active) end(active, '收音已停止。');
});

async function initialize() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus('请通过 HTTPS 打开页面，并使用支持麦克风的浏览器。');
    return;
  }
  if (!window.SpeechSDK) {
    setStatus('语音识别组件加载失败，请检查网络后刷新。');
    return;
  }
  try {
    client = await window.RussianAuth.getClient();
    const session = await window.RussianAuth.getSession();
    if (!session) {
      loginLink.hidden = false;
      setStatus('登录后即可使用语音翻译。');
      return;
    }
    startButton.disabled = false;
    setStatus('可以开始收音。');
  } catch {
    setStatus('登录服务暂不可用，请稍后刷新重试。');
  }
}

initialize();
