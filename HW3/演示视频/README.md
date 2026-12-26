# TraceSpace HW3 实机演示视频 · 目录与接手说明

本目录集中存放 TraceSpace Assignment 3 实机演示视频的全部素材、独立演示工作区、定稿脚本、`Charon` 分段音频、分幕原始录屏与合成成片，方便后续对话定向修改单段文案、微调标注坐标或重新压制。

## 核心成片

- **最终交付成片**：`output/TraceSpace_HW3_演示视频.mp4`（1920×1080，30fps，H.264 + AAC 48kHz，约 3 分 00 秒）
- **抽帧验收图**：`output/preview_frames/verify_sheet_1.jpg`、`verify_sheet_2.jpg`

## 目录归类清单

| 目录 / 文件 | 用途与内容 |
| --- | --- |
| `demo_workspace/` | 本次录屏专用的独立干净工作区（含 `需求说明.md`、`座位规则.md`、`最终方案.md` 及 `.tracespace/` 完整双分支快照；保留原其他测试工作区未动） |
| `script/storyboard.md` | 10 幕定稿分镜与“只把例子当介质、突出 TraceSpace 核心概念”的叙事框架 |
| `script/prompts.md` | 实机向 `DeepSeek-V4.1-Flash` 发送的逐幕精确提示词 |
| `script/narration.json` | 10 段 `Charon` 旁白全文、顶部步骤角标与同步字幕短句表 |
| `assets/outro_1080p.png` | 新版 1080P 品牌片尾图（新莫比乌斯环 Logo + `TraceSpace` +「让你的每一次尝试，都有迹可循。」） |
| `raw/clip_01_intro.mp4` ～ `clip_09.mp4` | 副屏 DSH `2400×1350` 精确 16:9 缩放至 1080P 的分幕原始无损录屏（支持单幕重录） |
| `audio/segments/seg_01.wav` ～ `seg_10.wav` | `gemini-3.8-flash-tts`（`Charon`）生成的 10 段中文配音与时长清单 `manifest.json`（均已逐段试听验收） |
| `tools/render_outro.py` | 2x 超采样抗锯齿品牌片尾图生成脚本 |
| `tools/record_clip.py` | 副屏 DSH 16:9 精确 `ffmpeg gdigrab` 分幕录屏控制脚本 |
| `tools/tts_generate.py` | 批量调用 Gemini 3.8 TTS（从环境变量 `GEMINI_API_KEY` 读取，不硬编码 Key） |
| `tools/compose_video.py` | 自动裁剪变速、平滑局部缩放、青绿/琥珀高亮框、点击波纹、字幕与品牌片尾合成脚本 |
| `output/_work/` | 各幕已渲染无声分段 MP4 缓存，配合 `--reuse` 实现单段快速重渲 |

## 后续对话快速改稿与重渲命令

1. **只修改某一段的字幕、高亮框或缩放坐标（约 40 秒出新成片）**：
   编辑 `script/narration.json` 或 `tools/compose_video.py`，然后运行：
   ```powershell
   python -u "HW3\演示视频\tools\compose_video.py" --reuse --force=seg_03
   ```
2. **只重配某一段旁白音频（需在当前终端临时设置 `GEMINI_API_KEY`）**：
   ```powershell
   $env:GEMINI_API_KEY = '<你的 Gemini API Key>'
   python "HW3\演示视频\tools\tts_generate.py" --script "HW3\演示视频\script\narration.json" --out-dir "HW3\演示视频\audio\segments" --only seg_03 --force
   ```
   > 备注：实测 Google AI Studio Free Tier 下 `gemini-3.8-flash-tts` 限额为 **3 RPM / 10 RPD**；如当日额满，可在 `narration.json` 将单段或全局模型切为 `gemini-3.8-flash-lite-tts`（独立配额池）或次日再生成。
3. **重绘品牌片尾图**：
   ```powershell
   python "HW3\演示视频\tools\render_outro.py"
   ```
