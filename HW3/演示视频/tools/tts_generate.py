"""批量调用 Gemini 3.8 Flash TTS（Charon）生成分段配音并记录精确时长。

用法（PowerShell）：
  $env:GEMINI_API_KEY = '你的 Key'
  python tools/tts_generate.py --script script/narration.json --out-dir audio/segments
"""
import argparse
import base64
import json
import os
import struct
import time
import urllib.error
import urllib.request
import wave
from pathlib import Path

DEFAULT_STYLE = (
    "自然清晰的普通话产品演示讲解，像向老师和同学现场介绍自己的软件工具。"
    "语速适中略轻快，咬字准确，轻声变调地道，句尾自然收住。"
    "严格按给定文本逐字朗读，不要额外添加嗯、哎、哈等口语感叹词，不要播音腔。"
)

def wav_duration_sec(path: Path) -> float:
    with wave.open(str(path), "rb") as w:
        return round(w.getnframes() / float(w.getframerate()), 3)

def synthesize_one(api_key: str, text: str, voice: str, model: str, style: str, out_path: Path) -> float:
    payload = {
        "model": model,
        "input": [{
            "type": "user_input",
            "content": [{
                "type": "text",
                "text": text,
                "annotations": [{
                    "type": "speech_metadata",
                    "style": style,
                }],
            }],
        }],
        "response_format": {"type": "audio"},
        "generation_config": {
            "speech_config": [{"voice": voice}],
        },
    }
    req = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        res = json.loads(resp.read().decode("utf-8"))

    audio_b64 = None
    for c in res.get("outputs", []):
        if c.get("type") == "audio":
            audio_b64 = c.get("data")
            break
    if not audio_b64:
        for step in res.get("steps", []):
            if step.get("type") == "model_output":
                for c in step.get("content", []):
                    if c.get("type") == "audio":
                        audio_b64 = c.get("data")
                        break
    if not audio_b64:
        raise RuntimeError(f"响应中未找到音频数据: {json.dumps(res, ensure_ascii=False)[:400]}")

    raw = base64.b64decode(audio_b64)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(raw)
    return wav_duration_sec(out_path)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--script", required=True, help="分段旁白 JSON 路径")
    parser.add_argument("--out-dir", required=True, help="音频输出目录")
    parser.add_argument("--only", default="", help="仅生成指定 id（逗号分隔）")
    parser.add_argument("--force", action="store_true", help="覆盖已存在的音频文件")
    args = parser.parse_args()

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise SystemExit("缺少环境变量 GEMINI_API_KEY，请先在当前会话中设置后再运行。")

    cfg = json.loads(Path(args.script).read_text(encoding="utf-8"))
    model = cfg.get("model", "gemini-3.8-flash-tts")
    voice = cfg.get("voice", "Charon")
    default_style = cfg.get("style", DEFAULT_STYLE)
    only_ids = {x.strip() for x in args.only.split(",") if x.strip()}

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = []

    for seg in cfg["segments"]:
        sid = seg["id"]
        out_path = out_dir / f"{sid}.wav"
        if only_ids and sid not in only_ids:
            if out_path.exists():
                manifest.append({"id": sid, "file": str(out_path), "duration": wav_duration_sec(out_path), "text": seg["text"]})
            continue
        if out_path.exists() and not args.force:
            dur = wav_duration_sec(out_path)
            print(f"[SKIP] {sid}: {dur:.2f}s -> {out_path.name}")
        else:
            style = seg.get("style", default_style)
            for attempt in range(1, 4):
                try:
                    dur = synthesize_one(api_key, seg["text"], voice, model, style, out_path)
                    print(f"[OK]   {sid}: {dur:.2f}s -> {out_path.name}")
                    break
                except urllib.error.HTTPError as e:
                    body = e.read().decode("utf-8", "ignore")[:300]
                    print(f"[ERR]  {sid} attempt {attempt}: HTTP {e.code} {body}")
                    if attempt == 3:
                        raise
                    time.sleep(3 * attempt)
            time.sleep(1.0)
        manifest.append({"id": sid, "file": str(out_path), "duration": dur, "text": seg["text"]})

    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    total = sum(x["duration"] for x in manifest)
    print(f"DONE: {len(manifest)} segments, total audio = {total:.2f}s -> {manifest_path}")

if __name__ == "__main__":
    main()
