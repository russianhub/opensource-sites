#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
: "${CLOUDFLARE_ACCOUNT_ID:?Set CLOUDFLARE_ACCOUNT_ID}"
: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN}"

wrangler() {
  npx --yes wrangler@4.171.1 "$@"
}

if [[ -z "${VOICE_CLASSROOM_ASSET_DIR:-}" ]]; then
  VOICE_CLASSROOM_ASSET_DIR="$(mktemp -d)"
  trap 'rm -rf -- "$VOICE_CLASSROOM_ASSET_DIR"' EXIT
  export VOICE_CLASSROOM_ASSET_DIR
  curl -fsSL --retry 2 --max-time 180 https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js -o "$VOICE_CLASSROOM_ASSET_DIR/vosk.js"
  curl -fsSL --retry 2 --max-time 180 https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip -o "$VOICE_CLASSROOM_ASSET_DIR/ru.zip"
  (
    cd "$VOICE_CLASSROOM_ASSET_DIR"
    sha256sum -c <<'CHECKSUMS'
29504515526e974f4cb053cf08811c4de5fb2a74007c0a5a957db50eaa8d5d0c  vosk.js
961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4  ru.zip
CHECKSUMS
    unzip -q ru.zip
    tar -czf model.tar.gz vosk-model-small-ru-0.22
  )
fi

if [[ -z "${CLOUDFLARE_VOICE_D1_ID:-}" ]]; then
  CLOUDFLARE_VOICE_D1_ID="$(wrangler d1 list --json | node -e '
    const rows = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    process.stdout.write(rows.find(row => row.name === "pangyi-listen")?.uuid || "");
  ')"
fi
: "${CLOUDFLARE_VOICE_D1_ID:?Create a D1 database named pangyi-listen or set CLOUDFLARE_VOICE_D1_ID}"
export CLOUDFLARE_VOICE_D1_ID
node cloudflare/package.cjs
config=cloudflare/generated/wrangler.json

wrangler d1 execute VOICE_DB --remote --file cloudflare/schema.sql --config "$config"
wrangler secret list --config "$config" > cloudflare/generated/secret-names.json
if ! node -e '
  const secrets = require("./cloudflare/generated/secret-names.json");
  process.exitCode = secrets.some(secret => secret.name === "VOICE_TRIAL_SECRET") ? 0 : 1;
'; then
  openssl rand -hex 32 | wrangler secret put VOICE_TRIAL_SECRET --config "$config"
fi
wrangler deploy --config "$config"
