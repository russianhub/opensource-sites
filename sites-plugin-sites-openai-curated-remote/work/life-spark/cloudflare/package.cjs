const fs = require('node:fs/promises');
const path = require('node:path');
const { runInNewContext } = require('node:vm');

const generated = path.join(__dirname, 'generated');
const source = path.join(__dirname, '..', 'dist');
const assets = process.env.VOICE_CLASSROOM_ASSET_DIR;
const dbId = process.env.CLOUDFLARE_VOICE_D1_ID;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

async function build() {
  if (!assets || !uuid.test(dbId || '')) throw new Error('Set VOICE_CLASSROOM_ASSET_DIR and CLOUDFLARE_VOICE_D1_ID');
  const publicDir = path.join(generated, 'public');
  const voiceAssets = path.join(publicDir, 'voice-assets');
  await fs.mkdir(voiceAssets, { recursive: true });

  const files = ['voice.html', 'voice.css', 'voice.js', 'voice-classroom.js', 'voice-capture.js',
    'auth.html', 'auth-pages.js', 'auth-client.js', 'auth-config.js', 'i18n.js', 'i18n-dict.js',
    'style.css', 'favicon.svg', 'favicon-32.png', 'favicon-180.png', 'assets/mascot.svg'];
  await fs.mkdir(path.join(publicDir, 'assets'), { recursive: true });
  await Promise.all(files.map(file => fs.copyFile(path.join(source, file), path.join(publicDir, file))));

  const voicePage = path.join(publicDir, 'voice.html');
  const authPage = path.join(publicDir, 'auth.html');
  const voice = await fs.readFile(voicePage, 'utf8');
  const auth = await fs.readFile(authPage, 'utf8');
  await fs.writeFile(voicePage, voice.replace('href="index.html"', 'href="https://eyuxq.com/"')
    .replace('href="agent.html">返回 AI 助理', 'href="https://eyuxq.com/">返回俄语星球')
    .replace('MyMemory 翻译', 'Cloudflare Workers AI 翻译'));
  await fs.writeFile(authPage, auth.replace('href="./"', 'href="voice.html"')
    .replace('href="account.html"', 'href="https://eyuxq.com/account.html"'));

  await fs.copyFile(path.join(assets, 'vosk.js'), path.join(voiceAssets, 'vosk-0.0.8.js'));
  const model = await fs.readFile(path.join(assets, 'model.tar.gz'));
  if (model.length < 1024 * 1024 || model.length > 72 * 1024 * 1024) throw new Error('Unexpected model archive size');
  const partSize = Math.ceil(model.length / 3);
  for (let index = 0; index < 3; index += 1) {
    await fs.writeFile(path.join(voiceAssets, `vosk-ru-0.22.tar.gz.part${index}`),
      model.subarray(index * partSize, (index + 1) * partSize));
  }
  const config = JSON.parse(await fs.readFile(path.join(__dirname, 'wrangler.template.json'), 'utf8'));
  const sandbox = { window: {} };
  runInNewContext(await fs.readFile(path.join(source, 'auth-config.js'), 'utf8'), sandbox);
  const authConfig = sandbox.window.RUSSIAN_AUTH_CONFIG;
  config.vars = {
    VOICE_SUPABASE_URL: authConfig.url,
    VOICE_SUPABASE_PUBLISHABLE_KEY: authConfig.publishableKey,
  };
  config.d1_databases = [{ binding: 'VOICE_DB', database_name: 'pangyi-listen', database_id: dbId }];
  await fs.writeFile(path.join(generated, 'wrangler.json'), JSON.stringify(config, null, 2) + '\n');
}

build().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
