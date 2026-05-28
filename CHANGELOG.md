# Changelog

## [0.1.0] - 2026-05-28

### 新增

- **文本生成**：支持 OpenAI GPT-4o / GPT-4o Mini / GPT-3.5 Turbo / DeepSeek Chat，流式输出
- **图片生成**：支持 DALL-E 3，多尺寸、质量、风格选项
- **声音克隆 / TTS**：支持 ElevenLabs 文字转语音和声音克隆
- **视频生成**：支持 Runway Gen-3 Alpha Turbo / Gen-4 Turbo，图生视频
- **画质提升**：支持 Replicate Real-ESRGAN，2x / 4x 放大
- **AI 对口型**：支持 HeyGen，上传视频 + 音频自动同步口型
- **视频翻译**：Whisper 转录 + DeepL 翻译 + 可选 ElevenLabs AI 配音，支持字幕烧录
- **音乐创作**：支持 Suno，描述模式和自定义歌词模式，生成完整音乐
- **字幕移除**：双模式 — 快速模式（ffmpeg delogo 本地处理，免费）和高质量模式（Replicate ProPainter AI 逐帧修复，约 $0.05）
- **历史记录**：分页查看所有任务，支持按模块/状态筛选，可重试失败任务
- **API Key 管理**：系统密钥链加密存储，支持验证有效性
- 暗色 / 亮色 / 跟随系统主题切换
