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

## 字幕延迟

俄语识别和中文翻译并行。最近 5 次的角标统计已显示的首个临时结果和成功返回的译文。提前完成的译文在定稿时显示，记为 0 ms。首字时间从浏览器语音事件计起，浏览器若未提供该事件则没有该条测量；实际开口到出字仍需用手机录屏对照。

稳定 400 ms 且超过 4 个词的临时句可以提前请求 MyMemory。超过 12 个词或 1.2 秒无新内容会提前出一段。提前出段会把当时的俄语锁定，浏览器晚些时候的修订可能无法反映在这一段。预翻译和重试同样计入每分钟 20 次的 IP 限额。

五条固定短句在单个 Cloud 环境内测得：MyMemory 本地冷缓存 4 条成功平均 1243 ms、1 条超时；4 条已命中本地缓存的请求各约 2 ms。Google 的公开网页翻译端点同组 3 条成功平均 1509 ms、2 条超时，该结果不代表正式 Google Cloud Translation API。

### 星火俄译中对照

在讯飞星辰 MaaS 的 API Key 管理中领取 1.7B 的调用权限，把密钥通过运行环境注入为 `SPARK_API_KEY`。密钥只供测试脚本读取。

```sh
node --use-env-proxy benchmark-voice-translation.cjs
```

脚本用 8 条俄语样本在同一环境内比较 MyMemory 和 Spark-X2.5-1.7B，输出整句延迟、成功率、P95、800 ms 内完成的比例及供人工对照的译文。样本覆盖人名地名、否定、口语、时间和数字。执行时不走站内缓存和重试；只测 MyMemory 可加 `baseline`。如需单独测试按量计费的 Spark-X2.5，显式传入 `paid`。

### 独立麦克风采集预览

同时给 Node 服务设置 `AZURE_SPEECH_KEY` 和 `AZURE_SPEECH_REGION`，再重启本地预览即可启用。Azure 长期密钥只在服务端，符合访问条件的会话获得短时识别令牌。浏览器直接采集麦克风并交给 Azure Speech，不启动 Web Speech 识别或播放声音。翻译仍由 MyMemory 提供。未配置时预览使用浏览器语音识别。

用 iPhone Safari 打开 HTTPS 预览，保持手机静音，点击「开始收音」，确认有俄语和中文字幕，并检查启动、停止是否有系统提示音。Azure Speech 所需资源和可用额度由你的 Azure 账户提供。

### 课堂静音模式

页面默认选「课堂静音」。预览可使用浏览器内的 Vosk 俄语模型，或在配置了 Azure Speech 时使用独立采集。加载失败不会切换到 Web Speech。「普通收音（可能有提示音）」是明确的手动选择。

课堂离线识别的本地测试资源放在 `VOICE_CLASSROOM_ASSET_DIR` 指定的目录。目录中需要 `vosk.js` 和 `model.tar.gz`。引擎为 [vosk-browser 0.0.8](https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js)，模型使用 [Vosk 小型俄语模型 0.22](https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip)。解压模型 ZIP，再把包含 `am`、`conf`、`graph` 等目录的完整模型目录打包成 `model.tar.gz`：

```sh
tar -czf model.tar.gz vosk-model-small-ru-0.22
VOICE_CLASSROOM_ASSET_DIR=/path/to/classroom-assets node --use-env-proxy serve.cjs 3000
```

首次启动需下载约 45 MB 的模型和浏览器引擎，可在上课前加载。使用 Vosk 时麦克风音频在设备内识别，网页只把需要翻译的文本发给 MyMemory。会话开始后，即使暂时断网，俄语可继续识别；中文仍依赖网络。浏览器测试不能代替 iPhone 对系统提示音的真机检查。

### Cloudflare Worker 发布

`release/pangyi-classroom` 分支包含独立的 Worker 部署配置。Worker 名为 `pangyi-listen`，仅发布旁译听见和本功能的登录页。正式站仍由 GitHub Pages 发布。

准备 Cloudflare D1 数据库 `pangyi-listen`。通过 GitHub 仓库的 Actions 变量设置 `CLOUDFLARE_ACCOUNT_ID`，Actions 密钥设置 `CLOUDFLARE_API_TOKEN`。令牌仅授权这个 Cloudflare 账户的 Workers Scripts 编辑和 D1 编辑。部署脚本初始化数据库并为游客试用生成独立签名密钥，应用代码及日志无需写入证书。模型由部署脚本校验并拆分为三个低于静态资源大小限制的文件，对浏览器仍提供一个完整模型地址。

也可在本地终端通过环境变量配置同名参数，从 `work/life-spark` 执行 `bash cloudflare/deploy.sh`。Worker 地址在部署后做登录、游客试用、模型下载、真实翻译和手机收音检查，再绑定 `listen.eyuxq.com` 并更新官网入口。官网与子域名分别持有浏览器登录会话，可以使用同一个网站账号登录。
