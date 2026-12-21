# KidEnglish Cinema · Heeler House

面向 6 岁+ 儿童的 **iPad 全屏 PWA 英语动画熏听影院**（Bluey / Heeler House 绘本风格 + 中英双语界面）。支持接入个人**百度网盘开放平台**动画片库或本地视频目录，围绕「精看 + 科学熏听 + AI 学习包」构建可理解输入闭环。

## 核心功能

- **科学每日熏听计划（艾宾浩斯 / 高频强化）**
  - **晨间唤醒（Morning Wake-up）**：自动挑选 `D+1` / `D+3`（或强化模式 `D+1` / `D+2` / `D+4`）熟片音频磨耳朵。
  - **午后精看（Afternoon Cinema）**：严格闯关任务解锁自由片库（Backyard Library），观看前可进行 30 秒核心词热身。
  - **睡前熏听（Bedtime Immersion）**：当天观看内容 `D+0` 趁热纯听复习，叠加 `D+7` / `D+14` 长效巩固。
- **防沉迷护眼与锁屏磨耳朵**
  - 支持每日看屏时长限制与夜间宵禁窗口；看屏时间用尽自动平滑切换至纯音频模式。
  - 磨耳朵电台支持 iPad 锁屏控制（`MediaSession`）与睡眠定时。
  - 独立高精度播放计时器（`PlaybackTimeTracker`）结合后台心跳、切后台 `visibilitychange` 与退出刷新，准确记录看片与纯听时长。
- **精听播放器**
  - 盲听 / 英文字幕一键切换、互动台词本（点句跳播、单句循环、收藏好句）。
  - 触控友好控制：后退 5 秒、`A-B 复读`、`0.8x / 0.9x / 1.0x` 倍速。
  - 从学习包单词卡 / 短句卡 / 小测试跳转片段时支持限定区间播放，播完可重播片段、返回卡片或继续观看全集。
- **AI 英文字幕与学习包**
  - **AI 英文字幕（ASR）**：支持标准 OpenAI Whisper 接口、阿里云百炼 `qwen3-asr-flash` 及 DashScope 原生多模态 `qwen-audio-3.1-asr-flash`（词级时间戳对齐、静音段自动跳过）。
  - **AI 学习包**：按需调用 OpenAI 兼容 Chat API 生成核心词汇、高频短句与互动故事小测试（选项点击自动朗读，中文提示紧跟英文题目下方）；内置推理模型 `enable_thinking` 自适应关闭、提升输出上限与超长截断自动分片两步兜底机制。
- **自然女声朗读（免 API Key）**
  - 服务端通过 `node-edge-tts` 调用微软 Edge 神经女声（默认 `en-US-AvaMultilingualNeural`，异常自动回退 `en-US-JennyNeural`），正常语速输出。
  - 合成结果持久化缓存在 `data/cache/tts/`，接口 `/api/kid/tts` 支持 HTTP Range（`206 Partial Content`）适配 iPad Safari；离线或异常时自动回退浏览器本地朗读。
- **家长管理控制台（`/parent`）**
  - 6 位 PIN 码保护（默认 `886699`）。
  - 支持百度网盘 OAuth 授权、网盘目录浏览与片库同步（自动清理远端已删除的系列、剧集与对应本地缓存）。
  - 单集列表支持标题搜索与分页，提供**删缓存**、**删字幕**、**删学习包**独立操作。
  - 全局悬浮报错提示卡片，支持一键复制接口错误详情。
- **成就墙（Trophies）**
  - 中英双语展示累计输入时长、奖励星星、连续打卡天数、里程碑进度、收藏好句与 AI 核心词库。

## 技术栈

- **前端**：React 19、Vite 6、Tailwind CSS v4、TypeScript、Lucide React
- **后端**：Node.js 24+（内置 `node:sqlite`）、Express 5、TypeScript、`ffmpeg-static` / `ffprobe-static`、`node-edge-tts`
- **测试**：Vitest、Supertest

## 目录结构

```text
.
├── client/                 # 前端 React PWA 应用（儿童端、播放器、成就墙、家长控制台）
├── server/                 # 后端 Express 服务（SQLite、百度网盘/本地同步、FFmpeg、AI、Edge TTS、日志）
├── tests/                  # 单元测试与 API 集成测试
├── data/                   # 运行时自动生成（已在 .gitignore 中忽略，不会提交到 Git）
│   ├── app.sqlite          # SQLite 数据库（配置、片库、进度、学习包、API Key 等）
│   ├── cache/              # 转码缓存（.mp4 / .m4a / .jpg / .vtt）及 TTS MP3 缓存（tts/）
│   └── logs/               # 后台日志（server-YYYY-MM-DD.log、error-YYYY-MM-DD.log）
├── .env.example            # 环境变量示例
├── Dockerfile              # Docker 构建文件
├── docker-compose.yml      # Docker Compose 编排文件
└── Caddyfile.example       # 可选 HTTPS 反向代理示例
```

## 网盘 / 本地片库目录规范

建议按以下层级组织动画目录，同步时会自动识别分级、系列与集数，并自动关联同名 `.srt` / `.vtt` 字幕：

```text
<动画根目录>/
├── Level 1/
│   └── Peppa Pig/
│       ├── 01 Muddy Puddles.mp4
│       └── 01 Muddy Puddles.srt
├── Level 2/
│   └── Bluey/
│       ├── 01 Magic Xylophone.mkv
│       └── ...
└── ... (支持 Level 1 ~ Level 5)
```

> **百度网盘提示**：若个人开放平台应用没有全盘访问权限，请将动画放在网盘的 `我的应用数据/<应用名>` 目录下（根目录填写 `/apps/<应用名>`）。

## 快速开始

### 环境要求

- **Node.js 24+**（项目使用内置 `node:sqlite`）

### 1. 安装依赖

```bash
npm install
```

（可选）如需通过环境变量预设初始配置，可复制 `.env.example` 为 `.env` 后按需修改；也可以启动后直接在家长控制台 `/parent` 页面中填写并保存到数据库。

### 2. 开发模式运行

```bash
npm run dev
```

首次以 `local` 模式启动时，会自动生成少量演示动画到本地目录便于快速体验。

### 3. 生产构建与启动

```bash
npm run build
npm start
```

默认监听端口 `3210`：
- 本机儿童端：`http://localhost:3210`
- 家长控制台：`http://localhost:3210/parent`（初始默认 PIN：`886699`）

### 4. iPad 局域网使用

1. 确保 iPad 与运行服务的电脑连接在**同一个 Wi-Fi** 下。
2. 使用电脑真实 Wi-Fi 网卡的局域网 IP 访问（如 `http://192.168.x.x:3210`；若本机装有 WSL / Hyper-V，注意不要使用 `172.x.x.x` 虚拟网卡地址）。
3. 若 iPad 无法连接，请在 Windows 防火墙中放行入站 TCP `3210` 端口。
4. 在 iPad Safari 中点击「分享 → 添加到主屏幕」，即可作为全屏 PWA 应用使用。

### 5. 类型检查与测试

```bash
npx tsc --noEmit
npm test
```

## Docker 部署

如后续部署到云服务器，可直接通过 Docker Compose 启动：

```bash
docker compose up -d --build
```

- 数据通过 `./data:/app/data` 持久化挂载。
- 公网部署建议开启 `REQUIRE_FAMILY_PASSWORD=1` 并修改 `FAMILY_ACCESS_PASSWORD` 与 `INITIAL_PARENT_PIN`（环境变量说明见 `.env.example`）。
- 如需配置域名 HTTPS，可参考 `Caddyfile.example`。

## 数据与日志说明

- **配置与密钥**：所有运行配置、百度网盘 OAuth 令牌以及 AI 模型 API Key 均存放在本地 `data/app.sqlite` 的 `settings` 表中；`data/` 与 `.env` 已被 `.gitignore` 忽略。
- **后台日志**：运行日志按天输出至 `data/logs/`：
  - `error-YYYY-MM-DD.log`：记录 `WARN` / `ERROR`（接口 `4xx/5xx` 错误、FFmpeg 转码失败、未捕获异常等）。
  - `server-YYYY-MM-DD.log`：记录全部服务日志（含启动信息）。
  - 日志会自动对 `Bearer Token`、`access_token`、`api_key`、`secret`、`password`、`pin` 等敏感信息脱敏，并自动清理 **14 天前**的历史日志。
