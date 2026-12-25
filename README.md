# 抖音直播伴侣助手 · 独立播报插件（v2.0）

专为 **Mac / Windows 主播** 打造的开源抖音直播语音播报助手。

> **v2.0 全新升级：零终端、零 Node.js、零配置，纯浏览器插件直接开播！**
> 只需要加载 `extension/` 目录到 Chrome 或 Edge，打开抖音直播间即可自动播报进房、弹幕、礼物与关注，还支持 **一键弹出系统级置顶悬浮小窗** 浮在 Mac 直播伴侣 / OBS 最上方。

---

## 推荐用法：纯浏览器插件模式（0 终端 · Mac / Windows 通用）

### 1. 3 步安装
1. 下载或克隆本仓库到本地：
   ```bash
   git clone https://github.com/nullma/douyin-live-mac-assistant.git
   ```
2. 打开 **Microsoft Edge（强烈推荐，免费自带微软真人自然音）** 或 **Google Chrome**，地址栏访问：
   - Edge：`edge://extensions`
   - Chrome：`chrome://extensions`
3. 打开 **开发者模式** → 点击 **「加载已解压的扩展程序」** → 选择本项目的 **`extension/`** 文件夹即可。

### 2. 打开直播间直接开播
1. 用该浏览器打开你的抖音直播间（`live.douyin.com` / `anchor.douyin.com` / `studio.douyin.com`）。
2. 页面右下角会出现极简控制胶囊（可拖动、可收起成小圆点）：
   - 绿点 **`监听中`**：已自动锁定公屏并开始播报。
   - 没识别到公屏？点击 **`🎯`** 按钮，在直播间公屏区域**点一下鼠标**即可永久锁定，不怕抖音改版！
   - 点击 **`📌 悬浮小窗`**：弹出 **始终置顶的独立悬浮窗**（基于 Chrome/Edge 原生 Document Picture-in-Picture），即使切到 Mac 直播伴侣、OBS 或其他窗口，也能一眼看到最新进房与弹幕，点击任意消息可立即重读！
3. 点击浏览器工具栏里的插件图标，即可切换发音人、语速、音量、过滤开关，或在「高级设置」里配置话术模板、屏蔽词与可选 AI 云端语音 Key。

### 3. 免费好听的真人语音小技巧
- **Windows & Mac 最省事方案：使用 Microsoft Edge 浏览器**
  - Edge 内置微软官方 **`Online (Natural)` 自然神经语音**（如 **晓晓、云希、晓伊**），插件会自动把它们排在发音人列表最前面并默认选中，**免 API Key、免费、不机械**。
- **Mac + Chrome 用户**：
  - 打开 **系统设置 → 辅助功能 → 朗读内容 → 系统声音**，下载带 **「优化 / 增强 / 高级」** 的中文语音（如 `婷婷（优化）`），插件会自动优先选用，并过滤掉 `Eddy / Grandma` 等机械特效语音。
- **进阶 AI 云端语音（可选）**：
  - 在插件弹窗 → **「高级设置 → AI 云端真人语音」** 中支持填入 **硅基流动 CosyVoice2**、**微软 Azure 官方语音（每月 50 万字免费）** 或 **OpenAI 兼容接口** 的 API Key；Key 仅保存在你的本地浏览器中，失败会自动回退浏览器语音不断播。

### 4. 核心优化（解决漏报与挂机暂停）
- **多策略公屏抓取**：内置选择器 + 底部进房横幅独立监听 + 可滚动区域启发式兜底 + **虚拟列表尾行补扫** + **交互式点选公屏拾取器**。
- **零终端防休眠保活**：调用浏览器原生 `chrome.power.requestKeepAwake('display')`、标签页 `autoDiscardable: false`、Web Lock、Screen Wake Lock 与静音 Web Audio 保活，挂机长时间不丢连接。
- **智能语音队列**：自动清洗 `[表情]` 标签与超长刷屏重复字，礼物优先插队，支持同用户进房冷却与多人进房合并播报；默认自动静音直播间画面防止回音。
- **隐私与安全**：不读取 Cookie、不抓包、不模拟发消息，也不触碰任何验证码或登录弹窗。

---

## 进阶模式（可选）：本地 Node.js 控制台 + AI 话术互动助手

仓库完整保留了 v1 的本地控制台（`server/` + `web/`），如果你额外需要 **macOS 系统原生 `say` / `afplay` 后台播报**、**DeepSeek / 通义千问 / Ollama 大模型话术生成与 FAQ 自动推荐**，可以按以下步骤启用：

### 前置条件
- Node.js 20+（`brew install node`）

### 启动本地服务
- **Mac 双击启动**：双击根目录的 `start-mac.command`（首次运行自动安装依赖并构建）。
- **命令行启动**：
  ```bash
  npm install
  npm --prefix web install
  npm run build
  npm start
  ```
- 启动后访问 `http://127.0.0.1:18765`。
- 接着打开浏览器扩展弹窗 → **「高级设置 → 抓取与兼容」** → 勾选 **「同时转发给本地服务（可选进阶模式）」** 即可联动。

### Webhook 推送示例（进阶模式）
```bash
curl -X POST http://127.0.0.1:18765/api/events \
  -H "Content-Type: application/json" \
  -d '{"type":"chat","user":"测试观众","content":"听见了吗？"}'
```

---

## 项目结构

```text
douyin-live-mac-assistant/
├── extension/              # 独立 Chrome / Edge Manifest V3 播报插件（v2.0 推荐）
│   ├── manifest.json       # MV3 清单（含 power / tabs / optional_host_permissions）
│   ├── core.js             # 共享纯逻辑（弹幕解析、去重、优先队列、语音优选）
│   ├── background.js       # 防休眠调度、标签保活、AI 语音代发与状态同步
│   ├── content.js          # 多策略抓取、点选公屏、内置 TTS 与置顶悬浮小窗
│   ├── popup.{html,css,js} # 扩展工具栏控制台
│   └── icons/              # 扩展图标（16/48/128 PNG）
├── server/                 # 可选进阶模式：本地伴侣服务（Node.js + TS + WS）
│   └── __tests__/          # 服务端与扩展核心逻辑单元测试
├── shared/types.ts         # 前后端共享类型定义
├── web/                    # 可选进阶模式：React + Vite AI 话术控制台
└── start-mac.command       # 可选进阶模式：macOS 一键启动脚本
```

---

## 开发与测试命令

```bash
# 校验扩展脚本与 Manifest
jq . extension/manifest.json > /dev/null
node --check extension/core.js && node --check extension/background.js && node --check extension/content.js && node --check extension/popup.js

# 运行单元测试（包含 extension/core.js 与服务端测试）
npm test

# 运行类型检查与生产构建
npm run typecheck
npm run build
```

## License

[MIT](./LICENSE)
