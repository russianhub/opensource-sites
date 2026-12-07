# 旁译听见本地预览

在 `work/life-spark` 用 Node.js 24 及以上运行：

```sh
node serve.cjs 3000
```

Cloud 或其他需要通过系统代理访问 MyMemory 的环境，启动命令用 `node --use-env-proxy serve.cjs 3000`。电脑打开 `http://localhost:3000/voice.html`。手机打开对应的 HTTPS Cloud 预览；如果内置预览浏览器不提供语音识别，从分享菜单用 Safari 打开。页面的「游客试用 2 小时」可以直接开通，也可以用俄语星球现有的邮件验证码登录。登录页面会打开新标签，原标签页的字幕可继续保留。

浏览器用 Web Speech API 识别俄语，定稿文本经同源服务转发给 MyMemory。游客和翻译无需付费密钥，免费翻译额度由 MyMemory 提供。登录沿用网站现有的 Supabase；如需独立测试登录，可设置 `VOICE_LOCAL_SUPABASE_PUBLISHABLE_KEY` 指向在 `127.0.0.1:54321` 运行的本地 Supabase 公钥。

服务端生成签名密钥，默认保存在本地忽略目录 `.voice-local/`（可用 `VOICE_STATE_DIR` 指定持久化路径）。该目录只保存签名密钥和按 UTC 日期统计的游客开通次数，IP 以带密钥的哈希记账。签名 Cookie 内的试用有效期为两小时；到期后 Cookie 会暂留作结束标记。录音和字幕不写入磁盘，翻译缓存只在进程内保留 5 分钟。

翻译每个 IP 滚动一分钟最多 20 次，命中缓存也计一次。同一 IP 每个 UTC 自然日最多开通 3 次。直接运行时使用连接地址。部署在明确受信任的反向代理后，只有在代理会覆盖或追加转发地址且服务不能被绕过直接访问时，才设置 `VOICE_TRUST_PROXY_HOPS` 为可信代理数量；否则仍以连接地址计数，代理后的访问者可能共享额度。

## 一分钟到期验证

```sh
VOICE_TRIAL_SECONDS=60 VOICE_STATE_DIR="$(mktemp -d)" node serve.cjs 3010
```

使用独立浏览器会话开通游客试用并开始收音。刷新或关闭再打开后，倒计时继续。到 0 时等待服务端返回到期状态，确认收音停止、字幕保留、登录入口出现。再登录并确认可继续。默认预览使用 7200 秒；测试和默认预览使用不同的端口及签名状态目录。
