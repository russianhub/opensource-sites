'use strict';

const recognitionType = window.SpeechRecognition || window.webkitSpeechRecognition;
const startButton = document.querySelector('#voice-start');
const loginLink = document.querySelector('#voice-login');
const statusText = document.querySelector('#voice-status');
const interim = document.querySelector('#voice-interim');
const segments = document.querySelector('#voice-segments');
const empty = document.querySelector('#voice-empty');

let client;
let recognition;
let translationQueue = Promise.resolve();
const recent = [];

function setStatus(message) {
  statusText.textContent = message;
}

function addSegment(source) {
  const preceding = recent.slice(-3);
  recent.push(source);
  if (recent.length > 3) recent.shift();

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

  function queueTranslation() {
    retry.hidden = true;
    translation.textContent = '等待翻译…';
    translationQueue = translationQueue.then(async () => {
      translation.textContent = '翻译中…';
      try {
        const { data, error } = await client.functions.invoke('russian-agent', {
          body: { mode: 'ru-zh-captions', message: source, preceding },
          signal: AbortSignal.timeout(20000),
        });
        if (error || data?.mode !== 'ru-zh-captions' || typeof data.reply !== 'string' || !data.reply.trim()) {
          throw new Error('Missing translation');
        }
        translation.textContent = data.reply.trim();
      } catch {
        translation.textContent = '这段译文暂不可用。';
        retry.hidden = false;
      }
    });
  }

  retry.addEventListener('click', queueTranslation);
  queueTranslation();
}

function beginRecognition() {
  const current = new recognitionType();
  current.lang = 'ru-RU';
  current.continuous = true;
  current.interimResults = true;
  current.maxAlternatives = 1;
  let outcome = '收音已结束，可以再次开始。';
  recognition = current;
  startButton.disabled = true;

  current.onstart = () => {
    startButton.textContent = '停止收音';
    startButton.disabled = false;
    setStatus('正在听俄语…');
  };

  current.onresult = (event) => {
    const partial = [];
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const text = result[0].transcript.trim();
      if (!text) continue;
      if (result.isFinal) addSegment(text);
      else partial.push(text);
    }
    interim.textContent = partial.join(' ');
    interim.hidden = partial.length === 0;
  };

  current.onerror = ({ error }) => {
    const messages = {
      'not-allowed': '麦克风权限被拒绝，请在浏览器设置中允许后重试。',
      'service-not-allowed': '浏览器的语音识别服务不可用。',
      'audio-capture': '找不到可用的麦克风。',
      'no-speech': '没有听到清楚的语音，请靠近麦克风后重试。',
      network: '语音识别服务连接失败，请检查网络后重试。',
    };
    outcome = messages[error] || '收音中断，请重试。';
    setStatus(outcome);
  };

  current.onend = () => {
    recognition = null;
    startButton.disabled = false;
    startButton.textContent = '开始收音';
    interim.hidden = true;
    setStatus(outcome);
  };

  try {
    current.start();
  } catch {
    recognition = null;
    startButton.disabled = false;
    setStatus('无法启动麦克风，请重试。');
  }
}

startButton.addEventListener('click', () => {
  if (!recognition) {
    beginRecognition();
    return;
  }
  startButton.disabled = true;
  setStatus('正在结束收音…');
  recognition.stop();
});

window.addEventListener('pagehide', () => recognition?.abort());

async function initialize() {
  if (!window.isSecureContext || !recognitionType) {
    setStatus('当前浏览器无法在此页面识别语音。请用支持语音识别的浏览器通过 HTTPS 打开。');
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
