# AI Creator

跨平台 AI 创作工具箱，基于 **Tauri 2.0 + Rust + React** 构建。聚合多家 AI 服务商 API，让你无需编程即可完成文本、图片、音频、视频等多模态内容创作。

> 安装包 < 15 MB，内存占用 < 100 MB，API Key 加密存储在系统密钥链中。

---

## 功能模块

| 模块 | 服务商 | 说明 |
|------|--------|------|
| **文本生成** | OpenAI GPT-4o / DeepSeek | 流式输出，支持系统提示词、温度调节 |
| **图片生成** | DALL-E 3 / Stable Diffusion | 多尺寸、多风格，支持 HD 质量 |
| **声音克隆 / TTS** | ElevenLabs | 文字转语音 + 上传参考音频克隆声音 |
| **视频生成** | Runway Gen-3 / Gen-4 Turbo | 文生视频 / 图生视频，5s / 10s |
| **画质提升** | Replicate Real-ESRGAN | 图片超分辨率，最高 4× 放大 |
| **AI 对口型** | HeyGen | 上传视频 + 音频，自动同步口型 |
| **视频翻译** | Whisper + DeepL + ElevenLabs | 语音识别 → 翻译 → AI 配音 → 字幕合成 |
| **音乐创作** | Suno | 描述风格或提供歌词，生成完整音乐 |
| **字幕移除** | ffmpeg / Replicate | 框选区域快速遮盖，或 AI 逐帧修复 |

---

## 快速开始

### 1. 安装应用

从 [Releases](../../releases) 页面下载对应平台的安装包：

- **macOS**：下载 `.dmg`，拖入 Applications 文件夹
- **Windows**：下载 `.msi`，双击安装

> macOS 首次打开若提示"无法验证开发者"，在 Finder 中右键点击应用 → 打开。

### 2. 配置 API Key

启动后进入左侧「**设置**」页面，按需配置以下内容：

**API 密钥**：点击「添加 API Key」，配置所需服务商：

| 服务商 | 用途 | 获取地址 |
|--------|------|----------|
| OpenAI | 文本生成、图片生成、视频翻译（Whisper） | [platform.openai.com](https://platform.openai.com/api-keys) |
| DeepSeek | 文本生成（低成本替代） | [platform.deepseek.com](https://platform.deepseek.com) |
| ElevenLabs | TTS、声音克隆、视频翻译配音 | [elevenlabs.io](https://elevenlabs.io) |
| Runway | 视频生成 | [app.runwayml.com](https://app.runwayml.com) |
| Replicate | 画质提升、字幕移除（高质量模式） | [replicate.com](https://replicate.com) |
| HeyGen | AI 对口型 | [heygen.com](https://heygen.com) |
| DeepL | 视频翻译（文本翻译） | [deepl.com/pro-api](https://www.deepl.com/pro-api) |
| Suno | 音乐创作 | [suno.com](https://suno.com) |

添加后点击「验证」确认 Key 有效。**API Key 加密存储在系统密钥链中，不会明文写入磁盘。**

**系统工具**：

| 设置项 | 说明 |
|--------|------|
| FFmpeg 路径 | 视频翻译和字幕移除（快速模式）需要，留空则使用系统 PATH 中的版本 |
| 生成文件存储位置 | 所有生成的图片、音频、视频文件的保存目录，可点击「浏览」选择文件夹，修改后立即对新任务生效，无需重启 |

### 3. 开始创作

在左侧导航选择功能模块，填写参数，点击生成。生成结果自动保存到本地，可在「**历史记录**」中查看和导出。

---

## 各模块使用说明

### 文本生成

1. 选择模型（GPT-4o / DeepSeek 等）
2. 可选填写系统提示词（System Prompt）
3. 输入内容，点击「生成」
4. 支持流式实时输出，生成完成后可一键复制

### 图片生成

1. 输入提示词（建议用英文，效果更好）
2. 选择尺寸（1024×1024 / 1792×1024 / 1024×1792）和质量
3. 点击「生成」，确认预估费用后提交
4. 生成完成后可预览、下载

### 声音克隆 / TTS

**文字转语音模式：**
1. 选择声音（从 ElevenLabs 声音库中选择）
2. 输入文字，调节稳定性和相似度参数
3. 点击「生成音频」

**声音克隆模式：**
1. 上传参考音频（MP3 / WAV / M4A，建议 30 秒以上清晰人声）
2. 填写声音名称和要朗读的文字
3. 点击「生成音频」

### 视频生成

> ⚠️ 视频生成费用较高（约 $0.25–$0.50 / 次），提交前会显示预估费用确认弹窗。

1. 可选上传参考图片（图生视频）
2. 输入视频描述
3. 选择模型、时长（5s / 10s）、分辨率（720p / 1080p）
4. 确认费用后提交，等待 2–5 分钟

### 画质提升

1. 上传需要提升画质的图片（JPG / PNG / WebP）
2. 选择放大倍数（2× / 4×）
3. 点击「提升画质」，等待处理完成

### AI 对口型

1. 上传视频文件（MP4）
2. 上传目标音频（MP3 / WAV）
3. 填写任务名称，点击「开始处理」
4. 等待 HeyGen 处理完成（通常 2–10 分钟）

### 视频翻译

> 需要同时配置 OpenAI（Whisper）、DeepL、ElevenLabs（可选，用于 AI 配音）三个 Key。
> 需要系统安装 [ffmpeg](https://ffmpeg.org/download.html)，并在设置中配置 ffmpeg 路径。

1. 上传视频文件
2. 选择源语言和目标语言
3. 可选开启「AI 配音」（用 ElevenLabs 重新配音）和「烧录字幕」
4. 点击「开始翻译」，等待处理完成

### 音乐创作

**描述模式：**
- 输入音乐风格描述（如"轻快的爵士乐，适合咖啡馆"）

**自定义模式（含歌词）：**
- 填写歌词、风格标签、歌曲标题

生成完成后可在线播放或下载 MP3。

### 字幕移除

提供两种处理方式，可按需选择：

**快速模式（ffmpeg delogo）：**
1. 选择视频文件
2. 在预览图上**拖拽框选**字幕所在区域（红色虚线框）
3. 点击「开始处理」，本地处理，通常数秒到数分钟完成
4. 效果为模糊/填色遮盖，适合对质量要求不高的场景

> 需要在「设置 → ffmpeg 路径」中配置 ffmpeg，无需 API Key，零费用。

**高质量模式（Replicate 视频修复）：**
1. 选择 Replicate API Key
2. 选择视频文件
3. 可选：拖拽框选字幕区域以生成精确遮罩（不框选则自动生成）
4. 点击「开始处理」，等待 5–15 分钟
5. AI 逐帧还原字幕区域，效果自然

> 需要 Replicate API Key，费用约 $0.05 / 次。

---

## 费用参考

| 模块 | 预估费用 | 说明 |
|------|---------|------|
| 文本生成 | $0.001–$0.03 / 千 token | 视模型而定 |
| 图片生成 | $0.04–$0.12 / 张 | DALL-E 3 标准质量 |
| TTS | $0.003–$0.03 / 千字符 | ElevenLabs 按字符计费 |
| 视频生成 | $0.25–$0.50 / 次 | Runway 5s 约 $0.25 |
| 画质提升 | $0.002–$0.01 / 张 | Replicate 按运行时间计费 |
| AI 对口型 | $0.05–$0.30 / 次 | HeyGen 按视频时长计费 |
| 视频翻译 | $0.01–$0.10 / 分钟 | Whisper + DeepL 合计 |
| 音乐创作 | $0.02 / 次 | Suno 约 2 首 |
| 字幕移除（ffmpeg） | 免费 | 本地处理，无需联网 |
| 字幕移除（Replicate） | ~$0.05 / 次 | AI 视频修复，效果更自然 |

所有付费操作提交前均会显示预估费用，可在「设置 → 使用统计」查看累计消费。

---

## 历史记录

左侧「**历史记录**」页面可以：
- 按模块、状态筛选任务
- 查看每个任务的输入参数、费用、耗时
- 预览生成的图片 / 播放音频 / 播放视频（图片和视频资产自动生成缩略图，需要系统安装 ffmpeg）
- 导出文件到本地
- 删除不需要的记录

---

## 数据存储位置

所有数据存储在本地，不上传到任何服务器：

| 平台 | 默认路径 |
|------|------|
| macOS | `~/Library/Application Support/com.huangxiaolin.ai-creator/` |
| Windows | `%APPDATA%\com.huangxiaolin.ai-creator\` |

- `ai-creator.db`：任务历史、设置（SQLite）
- `assets/`：生成的图片、音频、视频文件（默认位置）

> 可在「**设置 → 生成文件存储位置**」中自定义 `assets/` 目录，修改后立即对新任务生效。数据库文件始终保存在默认路径，不受此设置影响。

---

## 常见问题

**Q：添加 API Key 后显示"验证失败"？**
A：检查 Key 是否正确复制（无多余空格），以及账户是否有余额。部分服务商（如 Runway）新账户需要先充值才能调用 API。

**Q：视频翻译提示找不到 ffmpeg？**
A：安装 ffmpeg 后，在「设置 → ffmpeg 路径」中填写完整路径，例如 `/usr/local/bin/ffmpeg`（macOS）或 `C:\ffmpeg\bin\ffmpeg.exe`（Windows）。

**Q：任务一直显示"运行中"不完成？**
A：长任务（视频生成、对口型）通常需要 2–10 分钟。如果超过 15 分钟仍未完成，可在历史记录中取消后重试。

**Q：生成的文件在哪里？**
A：在历史记录中点击对应任务，可以预览并导出到任意位置。默认保存在「数据存储位置」所示目录的 `assets/` 子目录中。也可以在「**设置 → 生成文件存储位置**」中自定义保存目录，修改后立即对新任务生效。

**Q：macOS 提示"应用已损坏"？**
A：在终端运行 `xattr -cr /Applications/AI\ Creator.app`，然后重新打开。

**Q：如何彻底卸载？**
A：删除应用后，手动删除 `~/Library/Application Support/com.huangxiaolin.ai-creator/` 目录即可清除所有数据。

---

## 开发者文档

### 环境要求

- [Rust](https://rustup.rs/) 1.75+
- [Node.js](https://nodejs.org/) 22+
- [pnpm](https://pnpm.io/) 10+
- macOS：Xcode Command Line Tools（`xcode-select --install`）
- Windows：Visual Studio Build Tools 2022（含 C++ 工作负载）

### 本地开发

```bash
# 克隆仓库
git clone https://github.com/your-username/ai-creator.git
cd ai-creator

# 安装前端依赖
pnpm install

# 启动开发模式（首次编译约 3–5 分钟）
pnpm tauri dev
```

### 常用命令

```bash
# 前端类型检查
pnpm tsc --noEmit

# 运行前端测试
pnpm test

# 运行测试并生成覆盖率报告
pnpm test:coverage

# Rust 编译检查
cargo check --manifest-path src-tauri/Cargo.toml

# Rust 代码格式化
cargo fmt --manifest-path src-tauri/Cargo.toml

# Rust lint
cargo clippy --manifest-path src-tauri/Cargo.toml

# 生产构建
pnpm tauri build
```

### 项目结构

```
ai-creator/
├── src/                        # React 前端
│   ├── pages/                  # 页面组件（每个功能模块一个文件）
│   ├── components/layout/      # 布局组件（侧边栏导航）
│   ├── stores/                 # Zustand 状态管理
│   │   ├── taskStore.ts        # 任务状态
│   │   └── settingStore.ts     # 主题等设置
│   ├── lib/
│   │   ├── tauri.ts            # Tauri IPC 封装
│   │   ├── types.ts            # 共享类型定义
│   │   └── utils.ts            # 工具函数
│   └── test/                   # 测试文件
├── src-tauri/                  # Rust 后端
│   ├── src/
│   │   ├── commands/           # Tauri IPC 命令（provider / task / asset / settings / audio）
│   │   ├── providers/          # AI 服务商适配层
│   │   │   ├── openai.rs       # 文本生成、图片生成
│   │   │   ├── elevenlabs.rs   # TTS、声音克隆
│   │   │   ├── runway.rs       # 视频生成
│   │   │   ├── replicate.rs    # 画质提升
│   │   │   ├── heygen.rs       # AI 对口型
│   │   │   ├── translate.rs    # 视频翻译流水线
│   │   │   ├── suno.rs         # 音乐创作
│   │   │   ├── subtitle_remove.rs # 字幕移除（ffmpeg delogo + Replicate 修复）
│   │   │   └── image.rs        # 图片生成（DALL-E / SD）
│   │   ├── tasks/queue.rs      # 任务队列（tokio mpsc）
│   │   ├── db/                 # SQLite 操作（sqlx）
│   │   ├── keyring/            # API Key 加密存储
│   │   └── error.rs            # 统一错误类型
│   ├── migrations/             # SQLite 迁移文件
│   └── capabilities/           # Tauri 权限配置
├── .github/workflows/
│   ├── ci.yml                  # PR / push 自动测试
│   └── release.yml             # tag 触发多平台打包发布
└── vitest.config.ts            # 前端测试配置
```

### 添加新的 AI 服务商

1. 在 `src-tauri/migrations/` 新增迁移文件，插入 provider 记录
2. 在 `src-tauri/src/providers/` 新建适配文件，实现请求/响应逻辑
3. 在 `src-tauri/src/tasks/queue.rs` 的 `process_task` 中添加 dispatch 分支
4. 在 `src/pages/` 新建页面组件
5. 在 `src/App.tsx` 添加路由，在 `src/components/layout/Layout.tsx` 添加导航项

### 发布新版本

```bash
# 更新 src-tauri/tauri.conf.json 和 src-tauri/Cargo.toml 中的版本号
# 然后打 tag，GitHub Actions 自动构建
git tag v0.2.0
git push origin v0.2.0
```

Actions 会在 macOS（universal）、Windows、Linux 三平台构建，产物自动上传到 GitHub Release（草稿状态，手动发布）。

---

## 技术栈

| 层 | 技术 |
|----|------|
| 前端框架 | React 19 + TypeScript 5 |
| 构建工具 | Vite 7 + Terser |
| UI 组件 | Tailwind CSS 3 + shadcn/ui |
| 状态管理 | Zustand 4 |
| 数据请求 | TanStack Query 5 |
| 桌面框架 | Tauri 2.0 |
| 后端语言 | Rust (Edition 2021) |
| 数据库 | SQLite via sqlx 0.8 |
| HTTP 客户端 | reqwest 0.12 |
| 密钥存储 | keyring 3（系统密钥链） |
| 测试 | Vitest 1 + @testing-library/react |
| CI/CD | GitHub Actions |

---

## License

MIT © 2026
