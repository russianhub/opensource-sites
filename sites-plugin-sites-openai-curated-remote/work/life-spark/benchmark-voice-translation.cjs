'use strict';

const samples = [
  ['Анна приедет в Москву пятнадцатого мая.', '安娜将于 5 月 15 日抵达莫斯科。'],
  ['Я не отменил встречу, а перенёс её на пятницу.', '我没有取消会议，而是改到了周五。'],
  ['Сдачи не надо, оставьте себе.', '不用找零，您留着吧。'],
  ['Поезд отправляется в восемь сорок с третьей платформы.', '火车 8 点 40 分从 3 号站台发车。'],
  ['Слушай, я всё-таки опоздаю минут на десять.', '听我说，我还是会迟到大约十分钟。'],
  ['За доставку уже заплатили, второй раз платить не нужно.', '配送费已经付过了，不用再付一次。'],
  ['Ну, вроде договорились, но я ещё уточню у Сергея.', '嗯，大概谈妥了，但我还会找谢尔盖确认一下。'],
  ['Врач сказал принимать две таблетки после еды.', '医生说饭后吃两片药。'],
];

const selected = process.argv[2] || '1.7b';
const key = process.env.SPARK_API_KEY;
const officialEndpoint = 'https://maas-api.cn-huabei-1.xf-yun.com/v2/chat/completions';
const targetMs = 800;
const timeoutMs = 2000;

async function myMemory(text, signal) {
  const params = new URLSearchParams({ q: text, langpair: 'ru|zh-CN' });
  const result = await readJson(await fetch('https://api.mymemory.translated.net/get?' + params, { signal }));
  if (Number(result.responseStatus) !== 200 || Number(result.quotaFinished) === 1) {
    throw new Error('MyMemory status ' + (Number(result.responseStatus) || 'unknown'));
  }
  return result.responseData?.translatedText;
}

async function spark(text, signal) {
  const result = await readJson(await fetch(officialEndpoint, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    signal,
    body: JSON.stringify({
      model: selected === 'paid' ? 'spark-x2.5' : 'spark-x2.5-1.7b',
      messages: [
        { role: 'system', content: '将用户提供的俄语翻成地道的简体中文，只输出完整译文。保留人名、地名、数字和否定，不添加原文没有的信息。' },
        { role: 'user', content: text },
      ],
      thinking: { type: 'disabled' },
      max_completion_tokens: 120,
      stream: false,
    }),
  }));
  const choice = result.choices?.[0];
  if (choice?.finish_reason === 'length') throw new Error('输出被截断');
  return choice?.message?.content;
}

async function readJson(response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function measure(provider, text) {
  const started = performance.now();
  try {
    const reply = (await provider(text, AbortSignal.timeout(timeoutMs)))?.trim();
    if (!reply) throw new Error('译文为空');
    return { ms: Math.round(performance.now() - started), reply };
  } catch (error) {
    const failure = error.name === 'TimeoutError' ? '超时'
      : /^(HTTP |MyMemory status |输出被截断$|译文为空$)/.test(error.message) ? error.message
      : '网络或响应格式错误';
    return { ms: Math.round(performance.now() - started), failure };
  }
}

async function main() {
  if (!['1.7b', 'paid', 'baseline'].includes(selected)) {
    console.error('用法：node --use-env-proxy benchmark-voice-translation.cjs [1.7b|paid|baseline]');
    process.exitCode = 1;
    return;
  }
  if (selected !== 'baseline' && !key) {
    console.error('请在运行环境配置 SPARK_API_KEY。仅测 MyMemory 时可使用 baseline 参数。');
    process.exitCode = 1;
    return;
  }
  const providers = [['MyMemory', myMemory]];
  if (selected !== 'baseline') {
    providers.push([selected === 'paid' ? 'Spark-X2.5' : 'Spark-X2.5-1.7B', spark]);
  }
  const summary = new Map(providers.map(([name]) => [name, []]));
  for (const [source, reference] of samples) {
    console.log(`\n俄语：${source}\n参考：${reference}`);
    const results = await Promise.all(providers.map(([, provider]) => measure(provider, source)));
    for (const [index, [name]] of providers.entries()) {
      const result = results[index];
      summary.get(name).push(result);
      console.log(`${name}  ${result.ms} ms  ${result.reply || result.failure}`);
    }
  }
  console.log('\n按完整译文计时，服务端直连，未使用站内缓存和重试。参考译文用于人工复核。');
  for (const [name, results] of summary) {
    const successful = results.filter(result => result.reply).map(result => result.ms).sort((a, b) => a - b);
    const average = successful.length ? Math.round(successful.reduce((total, ms) => total + ms, 0) / successful.length) : '—';
    const p95 = successful[Math.ceil(successful.length * 0.95) - 1] ?? '—';
    console.log(`${name}  成功 ${successful.length}/${samples.length}  平均 ${average} ms  P95 ${p95} ms  <${targetMs} ms ${successful.filter(ms => ms < targetMs).length}/${samples.length}`);
    if (!successful.length) process.exitCode = 1;
  }
}

main();
