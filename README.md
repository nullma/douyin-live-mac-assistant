# 抖音直播伴侣助手 · Mac 语音播报与 AI 互动助手

专为 **macOS 主播** 打造的开源本地伴侣工具。

在 Mac 上用 OBS 或网页端开播时，因为没有官方原生「抖音直播伴侣」，常常遇到 **“来人了听不到提示、有人发弹幕看漏了、切窗口就错过互动”** 的痛点。本项目通过 **Chrome 监听扩展 + macOS 原生后台语音播报（`say` + `afplay`）+ AI 话术与互动助手**，让你戴一只耳机就能听见进房与弹幕，并随时拿到自然口语的回复建议。

---

## 核心特性

- **Mac 直播“听得见”**
  - **macOS 原生后台语音播报**：直接调用系统 `say` 与 `afplay` 提示音，即使切到 OBS、PPT、代码编辑器或全屏应用也能在耳机里听到播报。
  - **浏览器兜底引擎**：支持 `Web Speech API` + `Web Audio` 合成提示音，在非 macOS 或需要网页端播放时无缝切换。
  - **防刷屏智能队列**：
    - 优先级插队：`礼物 > 手动试听 > 弹幕 > 关注 > 进房`
    - 同用户进房冷却（默认 90 秒不重复播报）
    - 多人进房合并播报（如：`欢迎 小明、小红 等 3 位朋友来到直播间`）
    - 支持屏蔽用户、屏蔽关键词、队列上限保护与一键跳过/清空
- **Chrome / Edge 直播间监听扩展（Manifest V3）**
  - 被动监听已打开的 `live.douyin.com` / `anchor.douyin.com` / `studio.douyin.com` 页面弹幕区。
  - 通过扩展 `background.js` 转发至 `http://127.0.0.1:18765`，避开页面 CSP 限制，同时保留自定义 CSS 选择器输入框以应对抖音前端改版。
  - 不读取 Cookie，不抓包，不模拟发送消息，所有数据仅流经本机 `127.0.0.1`。
- **AI 话术与互动助手（零配置即用，也支持接入大模型）**
  - **实时弹幕回复建议**：收到观众弹幕后，优先做 **0 延迟本地 FAQ 关键词匹配**，再结合主播人设生成 2–3 条口语化回复建议，支持一键朗读、复制或沉淀为 FAQ。
  - **AI 话术脚本生成**：开播暖场、新人欢迎、干货讲解、引导关注、冷场救场、下播预告，附带语气与停顿节奏提示。
  - **公告与标题润色**：输入草稿一键生成 3 个侧重点不同的置顶公告 / 直播标题 / 粉丝群开播通知，标注字数并自动过滤禁用词。
  - **多模型兼容**：内置 **DeepSeek、通义千问、Kimi、OpenAI、本地 Ollama** 预设；未填 API Key 时自动启用中文直播智能规则模板，开箱即用。

---

## 快速上手（3 步开播）

### 前置条件
- Node.js 20+（可通过 `brew install node` 或官网安装）
- Google Chrome 或 Microsoft Edge 浏览器

### 第 1 步：克隆并启动本地伴侣服务

**方式 A（Mac 推荐）：双击启动**
1. 克隆仓库后，双击根目录的 `start-mac.command`（首次运行会自动安装依赖并构建，随后自动打开控制台页面）。
   - 如果系统提示权限不足，可在终端执行：`chmod +x start-mac.command`

**方式 B：终端命令行**
```bash
git clone https://github.com/nullma/douyin-live-mac-assistant.git
cd douyin-live-mac-assistant
npm install
npm --prefix web install
npm run build
npm start
```

启动后在浏览器访问：`http://127.0.0.1:18765`

### 第 2 步：加载 Chrome 监听扩展
1. 打开 Chrome 地址栏，访问 `chrome://extensions`
2. 打开右上角的 **开发者模式**
3. 点击 **加载已解压的扩展程序**，选择本项目的 `extension/` 目录
4. 固定扩展图标，点击可在弹窗内查看监听计数、暂停开关与发送测试事件

### 第 3 步：打开抖音直播间并试听
1. 在控制台点击 **「模拟进房」「模拟多人进房」「模拟弹幕」「模拟礼物」** 验证耳机声音与 AI 提词卡。
2. 用 Chrome 打开你的抖音直播间或主播后台页面，右下角出现 **「伴侣已连接」** 后即可正式开播！

---

## 升级真人自然语音（告别机械音）

macOS 默认内置的语音是早年的轻量压缩包，听起来容易偏机械。推荐两种升级方式：

1. **零成本离线高清（1 分钟搞定）**
   - 打开 Mac **系统设置 → 辅助功能 → 朗读内容 → 系统声音**
   - 点开「中文（中国大陆）」，下载带 **（增强）/（高级）** 标记的高清语音包（如 **婷婷（增强）**、**丽丽（高级）**）
   - 刷新本助手控制台，系统已自动把增强/高级中文发音人排在下拉列表最前面。
2. **AI 真人神经语音（效果最自然）**
   - 在控制台 **「Mac 接入与设置 → AI 真人语音配置」** 中选择任一预设，保存后即可在 macOS 后台通过 `afplay` 播放自然 MP3 人声（失败时自动回退 `say`，不断播）：
     - **硅基流动 `FunAudioLLM/CosyVoice2-0.5B`**：国内直连超低延迟中文人声（`claire`、`diana`、`alex` 等）
     - **微软 Azure 官方语音**：每月 50 万字符免费额度，支持 `晓晓`、`云希`、`晓伊`、`东北晓北` 等热门直播音色
     - **本地 Kokoro（`http://127.0.0.1:8880/v1`）**：Apache-2.0 开源本地神经语音，免 API Key
     - **OpenAI TTS / 自定义 `/v1/audio/speech` 接口**

---

## 配置 AI 大模型（可选）

打开控制台 → **「Mac 接入与设置」** → **「AI 模型接口配置」**：
- 支持 **DeepSeek / 通义千问 / Kimi / OpenAI / 本地 Ollama** 一键填入地址与默认模型。
- API Key 仅保存在本机 `data/store.json`（已被 `.gitignore` 忽略），且 `GET /api/config` 接口仅返回脱敏预览，绝不会回传明文密钥。
- 如果你想使用纯本地离线大模型，安装 Ollama 并拉取模型（如 `ollama run qwen2.5:7b`），在控制台选择「本地 Ollama」即可免 Key 使用。

也可通过环境变量预置（见 `.env.example`）：
```bash
export AI_BASE_URL=https://api.deepseek.com/v1
export AI_MODEL=deepseek-chat
export AI_API_KEY=your_api_key
```

---

## Webhook / 第三方弹幕源接入

除了 Chrome 扩展，你也可以向本地服务推送任意自定义事件：

```bash
curl -X POST http://127.0.0.1:18765/api/events \
  -H "Content-Type: application/json" \
  -d '{"type":"chat","user":"测试观众","content":"Mac 听见了吗？"}'
```

支持的 `type`：`enter`（进房）、`chat`（弹幕）、`gift`（礼物，可传 `giftName`、`giftCount`）、`follow`（关注）、`like`（点赞）。

---

## 项目结构

```text
douyin-live-mac-assistant/
├── extension/              # Chrome / Edge Manifest V3 直播间监听扩展
│   ├── manifest.json
│   ├── background.js       # 转发事件至本地伴侣服务（免疫页面 CSP）
│   ├── content.js          # MutationObserver 监听弹幕与心跳
│   ├── popup.{html,css,js} # 扩展弹窗控制台
│   └── icons/              # 扩展图标（16/48/128 PNG）
├── server/                 # 本地伴侣引擎（Node.js + TypeScript + WebSocket）
│   ├── index.ts            # HTTP/WS 服务与 REST API
│   ├── store.ts            # 原子 JSON 配置/FAQ/话术库存储与密钥脱敏
│   ├── ttsEngine.ts        # macOS say/afplay 安全调用与防刷屏优先级队列
│   ├── aiService.ts        # FAQ 匹配、OpenAI 兼容接口与离线规则兜底
│   ├── eventHub.ts         # 事件缓冲、去重与扩展心跳检测
│   └── __tests__/          # 单元测试与集成测试
├── shared/types.ts         # 前后端共享 TypeScript 类型与模型预设
├── web/                    # React + Vite + Vanilla CSS 控制台
├── start-mac.command       # macOS 一键启动脚本
└── .env.example            # 环境变量示例
```

---

## 开发与测试命令

```bash
# 同时启动服务端热重载与前端 Vite 开发服务器
npm run dev

# 运行类型检查
npm run typecheck

# 运行单元与 API/WebSocket 集成测试
npm test

# 构建生产包
npm run build
```

---

## 安全与隐私说明

- 服务端默认仅绑定 `127.0.0.1`，不向局域网或外网暴露。
- 调用 macOS `say` 时严格通过 `child.stdin` 传递经过清洗的文本，并校验发音人名称与语速范围，杜绝命令注入风险。
- `data/store.json` 与 `.env` 默认被 `.gitignore` 排除，避免 API Key 误提交。

## License

[MIT](./LICENSE)
