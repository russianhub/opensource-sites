# 旁译听见本地验证

在 `work/life-spark` 运行 `node serve.cjs 3000`，打开 `http://localhost:3000/voice.html` 可检查界面。首页「旁译输入法」旁也有入口。默认预览使用站点原有登录配置。要测试新版识别与翻译，使用下面的本地后端。

## 配置独立的本地后端

需要 Docker、Node.js 和 Supabase CLI。从 `work/life-spark` 运行：

```sh
npx supabase init
npx supabase start
npx supabase status
```

`init` 生成的本地配置无需提交。如果本地邮件使用确认链接，在 `supabase/config.toml` 的 `[auth]` 中将测试站点地址设为 `site_url`，并将测试站点的 `/auth.html` 加进 `additional_redirect_urls`。通过 `supabase status` 给出的本地邮件收件箱获取测试验证码。

将下面的变量填入仓库外的环境文件，例如 `/tmp/pangyi-listen.env`。这些值只给 Edge Function：

| 变量 | 用途 |
| --- | --- |
| `AZURE_SPEECH_KEY` | Azure Speech 资源密钥 |
| `AZURE_SPEECH_REGION` | 同一资源的区域标识，例如 `eastasia` |
| `AI_PROVIDER` | `openai` 或 `deepseek` |
| `OPENAI_API_KEY` | 选 OpenAI 时必填 |
| `OPENAI_CAPTION_MODEL` | 可选，默认为 `gpt-4.1-mini` |
| `DEEPSEEK_API_KEY` | 选 DeepSeek 时必填 |
| `DEEPSEEK_MODEL` | 可选，沿用 AI 助理的模型配置 |

启动函数与网页，各用一个终端：

```sh
npx supabase functions serve russian-agent --env-file /tmp/pangyi-listen.env
```

```sh
VOICE_LOCAL_SUPABASE_PUBLISHABLE_KEY=本地的_sb_publishable_公钥 node serve.cjs 3000
```

网页服务器只通过同源代理转发本地测试登录和 `russian-agent`。浏览器拿到的是本地 Supabase 公钥和有时效的 Azure 识别令牌。Azure 密钥和 LLM 密钥留在 Edge Function。使用新版 Supabase CLI 输出的 `Publishable` 公钥。

## 真机与录音对比

iPhone 上用 Safari 打开此本地服务的 HTTPS 预览，然后用本地邮箱验证码登录。点击开始，允许麦克风权限。用同一部手机、同一段俄语录音、同样的音量和麦克风距离分别在旁译听见和讯飞听见播放测试。

记录开口到第一个俄语临时结果的时间、俄语定稿到中文显示的时间、定稿后的文字改动次数、俄语错漏词数，以及中文里人名、数字、否定和语义的错漏。建议用屏幕录像核对开口帧和出字帧。页面的首字计时从浏览器收到 Azure 语音活动通知开始，属于近似值。翻译计时从浏览器收到当前段的俄语定稿开始。页面显示最新一段的两个读数，测试目标分别为 1 秒和 1.5 秒。

另测一次拒绝权限、一次录音中断网和重试，以及说完立即点停止。验证字号切换、长字幕自动滚动和最终俄语原文保持稳定。
