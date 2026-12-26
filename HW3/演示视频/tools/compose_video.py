"""TraceSpace HW3 实机演示视频自动化后期合成脚本（超清 LANCZOS + 局部 ROI 极速合成 + NVENC GPU 编码 + 精确帧对齐）。

用法：
  python -u tools/compose_video.py                        # 全量并行重渲（约 40-70s）
  python -u tools/compose_video.py --reuse --force=seg_05 # 仅重渲指定幕（约 15s）
"""
import concurrent.futures
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "raw"
AUDIO_DIR = ROOT / "audio" / "segments"
SCRIPT_PATH = ROOT / "script" / "narration.json"
OUTRO_PATH = ROOT / "assets" / "outro_1080p.png"
OUT_DIR = ROOT / "output"
WORK_DIR = ROOT / "output" / "_work"

W, H, FPS = 1920, 1080, 30
XFADE = 0.35

C_PRIMARY = (22, 135, 121)      # #168779
C_AMBER = (217, 119, 6)         # #D97706
C_INK = (41, 58, 56)            # #293A38
C_SUB_BG = (22, 40, 37, 222)

def load_font(candidates, size):
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

FONT_BADGE = load_font([r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc"], 22)
FONT_CALLOUT = load_font([r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc"], 19)
FONT_SUB = load_font([r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc"], 29)
FONT_SPEED = load_font([r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\arialbd.ttf"], 19)

def ease_in_out(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return 3 * t * t - 2 * t * t * t

def interp_zoom(t: float, keyframes: list):
    if not keyframes:
        return 1.0, 0.5, 0.5
    if t <= keyframes[0][0]:
        return keyframes[0][1], keyframes[0][2], keyframes[0][3]
    for i in range(len(keyframes) - 1):
        t0, z0, x0, y0 = keyframes[i]
        t1, z1, x1, y1 = keyframes[i + 1]
        if t <= t1:
            u = ease_in_out((t - t0) / max(1e-6, t1 - t0))
            return z0 + (z1 - z0) * u, x0 + (x1 - x0) * u, y0 + (y1 - y0) * u
    return keyframes[-1][1], keyframes[-1][2], keyframes[-1][3]

def crop_and_zoom_np(frame_rgb: np.ndarray, zoom: float, cx: float, cy: float):
    """使用锐利 LANCZOS 缩放；无缩放时直接零拷贝返回原图，确保 UI 字体清晰不糊。"""
    if zoom <= 1.001:
        return frame_rgb.copy(), (lambda x, y: (x, y))
    cw = W / zoom
    ch = H / zoom
    x0 = max(0.0, min(W - cw, cx * W - cw / 2.0))
    y0 = max(0.0, min(H - ch, cy * H - ch / 2.0))
    im = Image.fromarray(frame_rgb).crop((x0, y0, x0 + cw, y0 + ch)).resize((W, H), Image.Resampling.LANCZOS)
    scale = W / cw
    return np.array(im, dtype=np.uint8), (lambda ox, oy: ((ox - x0) * scale, (oy - y0) * scale))

def blend_roi(dst_rgb: np.ndarray, ov_img: Image.Image, box: tuple):
    """只对脏区域 ROI 做极速 numpy alpha 混合，避免全屏 1920x1080 RGBA 转换。"""
    x1 = max(0, int(box[0]))
    y1 = max(0, int(box[1]))
    x2 = min(W, int(box[2]))
    y2 = min(H, int(box[3]))
    if x2 <= x1 or y2 <= y1:
        return
    ov_crop = np.asarray(ov_img.crop((x1, y1, x2, y2)), dtype=np.uint16)
    alpha = ov_crop[..., 3:4]
    if alpha.max() == 0:
        return
    dst_slice = dst_rgb[y1:y2, x1:x2].astype(np.uint16)
    blended = (ov_crop[..., :3] * alpha + dst_slice * (255 - alpha) + 127) // 255
    dst_rgb[y1:y2, x1:x2] = blended.astype(np.uint8)

def draw_overlays_fast(
    frame_rgb: np.ndarray,
    t: float,
    dur: float,
    tx,
    badge: str,
    speed_windows: list,
    callouts: list,
    ripples: list,
    sub_schedule: list,
) -> np.ndarray:
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    dirty_rois = []

    # 1. 高亮细框（3px 精致圆角 + 柔和微光 + 不压字短签）
    for co in callouts:
        t0, t1 = co["t0"], co["t1"]
        if t0 <= t <= t1:
            fade = min(1.0, (t - t0) / 0.18, (t1 - t) / 0.18)
            color = C_AMBER if co.get("color") == "amber" else C_PRIMARY
            x1, y1 = tx(co["box"][0], co["box"][1])
            x2, y2 = tx(co["box"][2], co["box"][3])
            bx1, by1 = max(6, x1), max(6, y1)
            bx2, by2 = min(W - 6, x2), min(H - 6, y2)
            if bx2 > bx1 + 10 and by2 > by1 + 10:
                d.rounded_rectangle((bx1 - 3, by1 - 3, bx2 + 3, by2 + 3), radius=13, outline=(*color, int(60 * fade)), width=4)
                d.rounded_rectangle((bx1, by1, bx2, by2), radius=10, fill=(*color, int(13 * fade)), outline=(*color, int(235 * fade)), width=3)
                dirty_rois.append((bx1 - 8, by1 - 8, bx2 + 8, by2 + 8))
                label = co.get("label", "")
                if label:
                    tb = d.textbbox((0, 0), label, font=FONT_CALLOUT)
                    lw, lh = tb[2] - tb[0] + 20, tb[3] - tb[1] + 10
                    pos = co.get("label_pos", "top")
                    if pos == "top_right":
                        lx1 = max(10, min(W - lw - 10, bx2 - lw))
                        ly1 = max(54, by1 - lh - 6)
                    elif pos == "left":
                        lx1 = max(10, bx1 - lw - 8)
                        ly1 = max(54, min(H - 115 - lh, by1))
                    elif pos == "bottom" or by1 - lh - 6 < 54:
                        lx1 = max(10, min(W - lw - 10, bx1))
                        ly1 = min(H - 110 - lh, by2 + 6)
                    else:
                        lx1 = max(10, min(W - lw - 10, bx1))
                        ly1 = by1 - lh - 6
                    d.rounded_rectangle((lx1, ly1, lx1 + lw, ly1 + lh), radius=7, fill=(*color, int(238 * fade)))
                    d.text((lx1 + 10 - tb[0], ly1 + 5 - tb[1]), label, font=FONT_CALLOUT, fill=(255, 255, 255, int(255 * fade)))
                    dirty_rois.append((lx1 - 4, ly1 - 4, lx1 + lw + 4, ly1 + lh + 4))

    # 2. 鼠标点击波纹
    for rp in ripples:
        dt = t - rp["t"]
        if 0.0 <= dt <= 0.55:
            p = dt / 0.55
            rx, ry = tx(rp["x"], rp["y"])
            r1 = 9 + 36 * ease_in_out(p)
            r2 = 5 + 19 * ease_in_out(p)
            a1 = int(225 * (1.0 - p))
            a2 = int(170 * (1.0 - p))
            d.ellipse((rx - r1, ry - r1, rx + r1, ry + r1), outline=(*C_PRIMARY, a1), width=3)
            d.ellipse((rx - r2, ry - r2, rx + r2, ry + r2), fill=(*C_PRIMARY, int(58 * (1 - p))), outline=(*C_PRIMARY, a2), width=2)
            dirty_rois.append((rx - r1 - 6, ry - r1 - 6, rx + r1 + 6, ry + r1 + 6))

    # 3. 顶部居中步骤胶囊
    if badge:
        fade_b = min(1.0, t / 0.25, (dur - t) / 0.25)
        tb = d.textbbox((0, 0), badge, font=FONT_BADGE)
        tw, th = tb[2] - tb[0], tb[3] - tb[1]
        pw, ph = tw + 52, 38
        px1, py1 = (W - pw) // 2, 10
        d.rounded_rectangle(
            (px1, py1, px1 + pw, py1 + ph),
            radius=19,
            fill=(255, 255, 255, int(240 * fade_b)),
            outline=(22, 135, 121, int(195 * fade_b)),
            width=2,
        )
        d.ellipse((px1 + 15, py1 + 13, px1 + 27, py1 + 25), fill=(*C_PRIMARY, int(255 * fade_b)))
        d.text((px1 + 36 - tb[0], py1 + (ph - th) / 2 - tb[1]), badge, font=FONT_BADGE, fill=(*C_INK, int(255 * fade_b)))
        dirty_rois.append((px1 - 4, py1 - 4, px1 + pw + 4, py1 + ph + 4))

    # 4. 加速角标
    for sw in speed_windows:
        if sw["t0"] <= t <= sw["t1"]:
            stxt = sw["label"]
            tb = d.textbbox((0, 0), stxt, font=FONT_SPEED)
            sw_w, sw_h = tb[2] - tb[0] + 24, 32
            sx2, sy1 = W - 24, 58
            sx1 = sx2 - sw_w
            d.rounded_rectangle((sx1, sy1, sx2, sy1 + sw_h), radius=16, fill=(41, 58, 56, 214), outline=(*C_PRIMARY, 220), width=2)
            d.text((sx1 + 12 - tb[0], sy1 + (sw_h - (tb[3] - tb[1])) / 2 - tb[1]), stxt, font=FONT_SPEED, fill=(255, 255, 255, 255))
            dirty_rois.append((sx1 - 4, sy1 - 4, sx2 + 4, sy1 + sw_h + 4))

    # 5. 底部中文字幕
    for s0, s1, stext in sub_schedule:
        if s0 <= t <= s1:
            tb = d.textbbox((0, 0), stext, font=FONT_SUB)
            tw, th = tb[2] - tb[0], tb[3] - tb[1]
            pw, ph = tw + 44, th + 20
            px1 = (W - pw) // 2
            py2 = H - 34
            py1 = py2 - ph
            d.rounded_rectangle((px1, py1, px1 + pw, py2), radius=13, fill=C_SUB_BG, outline=(22, 135, 121, 115), width=1)
            d.text((px1 + 22 - tb[0], py1 + 10 - tb[1]), stext, font=FONT_SUB, fill=(255, 255, 255, 255))
            dirty_rois.append((px1 - 4, py1 - 4, px1 + pw + 4, py2 + 4))
            break

    for roi in dirty_rois:
        blend_roi(frame_rgb, ov, roi)
    return frame_rgb

def build_subtitle_schedule(subtitles: list, audio_start: float, audio_dur: float, custom_times: list = None):
    if not subtitles:
        return []
    if custom_times and len(custom_times) == len(subtitles):
        return [(audio_start + a, audio_start + b, s) for (a, b), s in zip(custom_times, subtitles)]
    weights = [max(4, len(s)) for s in subtitles]
    total_w = sum(weights)
    cur = audio_start
    sched = []
    for s, w in zip(subtitles, weights):
        sd = audio_dur * (w / total_w)
        sched.append((cur, cur + sd - 0.04, s))
        cur += sd
    return sched

def sample_exact_parts(parts: list, total_out_frames: int):
    frames_out = []
    speed_windows = []
    cur_t = 0.0
    assigned = 0
    for idx, p in enumerate(parts):
        is_last = idx == len(parts) - 1
        if is_last:
            n_frames = max(1, total_out_frames - assigned)
        else:
            n_frames = max(1, int(round(p["out_dur"] * FPS)))
            n_frames = min(n_frames, max(1, total_out_frames - assigned - (len(parts) - 1 - idx)))
        assigned += n_frames
        seg_dur = n_frames / FPS
        if p.get("speed_label"):
            speed_windows.append({"t0": cur_t, "t1": cur_t + seg_dur, "label": p["speed_label"]})
        cur_t += seg_dur

        src_path = RAW_DIR / p["file"]
        src_dur = max(0.05, p["end"] - p["start"])
        eff_fps = n_frames / src_dur
        cmd = [
            "ffmpeg", "-v", "error",
            "-ss", f"{p['start']:.3f}",
            "-t", f"{src_dur:.3f}",
            "-i", str(src_path),
            "-vf", f"fps={eff_fps:.6f},scale={W}:{H}:flags=lanczos",
            "-frames:v", str(n_frames),
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ]
        raw = subprocess.check_output(cmd)
        frame_bytes = W * H * 3
        got = len(raw) // frame_bytes
        if got == 0:
            raise RuntimeError(f"无法读取帧: {p}")
        arr = np.frombuffer(raw[:got * frame_bytes], dtype=np.uint8).reshape(got, H, W, 3)
        for k in range(n_frames):
            frames_out.append(arr[min(k, got - 1)])

    return frames_out[:total_out_frames], speed_windows

def get_enc_args(is_final: bool = False):
    """分段用 NVENC 提速，最终成片用 libx264 crf 19 兼顾刀锋清晰度与小体积（约 20-30MB）。"""
    if is_final:
        return ["-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
    return ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "13", "-b:v", "0", "-pix_fmt", "yuv420p"]

def render_segment_worker(args_tuple):
    seg_cfg, audio_info, narration_item, out_mp4_str = args_tuple
    out_mp4 = Path(out_mp4_str)
    sid = seg_cfg["id"]
    audio_dur = audio_info["duration"]
    pad_pre = seg_cfg.get("pad_pre", 0.30)
    pad_post = seg_cfg.get("pad_post", 0.45)
    total_dur = pad_pre + audio_dur + pad_post
    total_frames = int(round(total_dur * FPS))

    if seg_cfg.get("static_image"):
        base_im = np.array(Image.open(seg_cfg["static_image"]).convert("RGB").resize((W, H), Image.Resampling.LANCZOS))
        frames = [base_im] * total_frames
        speed_windows = []
    else:
        frames, speed_windows = sample_exact_parts(seg_cfg["parts"], total_frames)

    kfs = seg_cfg.get("zoom_kf", [])
    callouts = seg_cfg.get("callouts", [])
    ripples = seg_cfg.get("ripples", [])
    sub_sched = build_subtitle_schedule(
        narration_item.get("subtitles", []),
        pad_pre,
        audio_dur,
        seg_cfg.get("sub_times"),
    )
    badge = narration_item.get("badge", "")

    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{W}x{H}", "-pix_fmt", "rgb24", "-r", str(FPS),
        "-i", "-",
    ] + get_enc_args(is_final=False) + [str(out_mp4)]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for fi in range(total_frames):
        t = fi / FPS
        z, cx, cy = interp_zoom(t, kfs)
        im_np, tx = crop_and_zoom_np(frames[fi], z, cx, cy)
        im_np = draw_overlays_fast(im_np, t, total_dur, tx, badge, speed_windows, callouts, ripples, sub_sched)
        if sid == "seg_10" and t > total_dur - 0.85:
            fade_out = max(0.0, (total_dur - t) / 0.85)
            im_np = (im_np.astype(np.float32) * fade_out + 255.0 * (1.0 - fade_out)).astype(np.uint8)
        proc.stdin.write(im_np.tobytes())
    proc.stdin.close()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"分段渲染失败 {sid} rc={rc}")
    print(f"[SEG_OK] {sid}: {total_dur:.2f}s ({total_frames} frames)", flush=True)
    return sid, total_dur, pad_pre

# ==============================================================================
# 10 幕精确帧切点 + 机器像素扫描坐标（零提前出现、零压字、高清晰克制缩放）
# ==============================================================================
SEGMENTS_PLAN = [
    # seg_01 (audio 17.73s, total 18.53s)
    {
        "id": "seg_01",
        "pad_pre": 0.35, "pad_post": 0.45,
        "sub_times": [(0.0, 5.2), (5.2, 11.2), (11.2, 17.7)],
        "parts": [{"file": "clip_01_intro.mp4", "start": 0.5, "end": 14.5, "out_dur": 18.53}],
        "zoom_kf": [(0.0, 1.0, 0.5, 0.5), (5.5, 1.0, 0.5, 0.5), (7.5, 1.18, 0.42, 0.65), (17.2, 1.18, 0.42, 0.65), (18.5, 1.0, 0.5, 0.5)],
        "callouts": [
            {"t0": 6.8, "t1": 17.6, "box": [380, 560, 1235, 862], "label": "对话分支拓扑 · 文档版本锁 · 跨分支引用", "label_pos": "top"},
        ],
        "ripples": [],
    },
    # seg_02 (audio 24.17s, total 24.92s)
    {
        "id": "seg_02",
        "pad_pre": 0.30, "pad_post": 0.45,
        "sub_times": [(0.0, 5.8), (5.8, 12.4), (12.4, 17.4), (17.4, 24.17)],
        "parts": [
            {"file": "clip_02.mp4", "start": 53.5, "end": 58.0, "out_dur": 12.5},  # 0-12.5s
            {"file": "clip_02.mp4", "start": 59.5, "end": 78.0, "out_dur": 5.0, "speed_label": "AI 落盘 · 3.5x 加速"},
            {"file": "clip_02.mp4", "start": 118.4, "end": 122.0, "out_dur": 2.1}, # 118.2s 已完成切换座位规则 v1
            {"file": "clip_02.mp4", "start": 126.0, "end": 135.5, "out_dur": 5.32},# 19.6-24.92s 标星 + 金色 ★
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (17.8, 1.0, 0.5, 0.5),
            (19.2, 1.24, 0.80, 0.68),
            (23.8, 1.24, 0.80, 0.68),
            (24.9, 1.0, 0.5, 0.5),
        ],
        "callouts": [
            {"t0": 6.1, "t1": 8.4, "box": [50, 108, 308, 420], "label": "宿主原生文件树", "label_pos": "bottom"},
            {"t0": 8.5, "t1": 10.6, "box": [326, 108, 1280, 940], "label": "多标签工作台", "label_pos": "top"},
            {"t0": 10.7, "t1": 12.4, "box": [1304, 108, 1906, 955], "label": "DSH 原生对话", "label_pos": "top"},
            {"t0": 19.8, "t1": 24.3, "box": [1340, 770, 1875, 825], "label": "⭐ 标星固定重点", "label_pos": "top"},
            {"t0": 20.5, "t1": 24.3, "box": [1880, 520, 1916, 610], "label": "边缘导航 ★", "label_pos": "left", "color": "amber"},
        ],
        "ripples": [
            {"t": 19.7, "x": 1510, "y": 795},
        ],
    },
    # seg_03 (audio 14.52s, total 15.27s)
    # 精确切变：clip_03 1.9s 弹窗出现，20.4s 弹窗关闭
    {
        "id": "seg_03",
        "pad_pre": 0.30, "pad_post": 0.45,
        "sub_times": [(0.0, 3.6), (3.6, 6.2), (6.2, 10.2), (10.2, 14.52)],
        "parts": [
            {"file": "clip_03.mp4", "start": 0.5, "end": 4.0, "out_dur": 2.8},    # 0-2.8s (1.1s 弹出弹窗)
            {"file": "clip_03.mp4", "start": 18.0, "end": 20.3, "out_dur": 3.4},  # 2.8-6.2s 弹窗全程稳稳可见直到发送前！
            {"file": "clip_03.mp4", "start": 20.5, "end": 44.5, "out_dur": 4.0, "speed_label": "平行分支生成 · 4x 加速"},
            {"file": "clip_03.mp4", "start": 77.5, "end": 85.0, "out_dur": 5.07}, # 10.2-15.27s 双分支整理居中
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (1.6, 1.18, 0.50, 0.52),
            (6.0, 1.18, 0.50, 0.52),
            (7.0, 1.0, 0.5, 0.5),
            (10.8, 1.16, 0.42, 0.66),
            (14.8, 1.16, 0.42, 0.66),
        ],
        "callouts": [
            {"t0": 1.6, "t1": 6.0, "box": [612, 315, 1300, 792], "label": "改写历史提问并开启新分支", "label_pos": "top"},
            {"t0": 10.6, "t1": 14.8, "box": [380, 560, 1235, 835], "label": "双分支并行 · 原主线完好保留", "label_pos": "top"},
        ],
        "ripples": [
            {"t": 5.8, "x": 1205, "y": 742},
        ],
    },
    # seg_04 (audio 21.48s, total 22.23s)
    {
        "id": "seg_04",
        "pad_pre": 0.30, "pad_post": 0.45,
        "sub_times": [(0.0, 3.6), (3.6, 9.2), (9.2, 15.8), (15.8, 21.48)],
        "parts": [
            {"file": "clip_04.mp4", "start": 96.0, "end": 102.0, "out_dur": 9.2},  # 0-9.2s 原文档
            {"file": "clip_04.mp4", "start": 104.9, "end": 116.5, "out_dur": 6.8}, # 9.2-16.0s 橙色同步条
            {"file": "clip_04.mp4", "start": 117.8, "end": 119.9, "out_dur": 2.3}, # 16.0-18.3s 红绿 Diff
            {"file": "clip_05.mp4", "start": 0.3, "end": 3.5, "out_dur": 3.93},    # 18.3-22.23s 存为 v2（同步）
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (9.2, 1.0, 0.5, 0.5),
            (10.3, 1.20, 0.42, 0.36),
            (18.1, 1.20, 0.42, 0.36),
            (19.0, 1.15, 0.42, 0.36),
            (21.8, 1.15, 0.42, 0.36),
        ],
        "callouts": [
            {"t0": 9.5, "t1": 15.8, "box": [58, 252, 304, 304], "label": "磁盘已变更", "label_pos": "top", "color": "amber"},
            {"t0": 9.5, "t1": 18.1, "box": [346, 266, 1267, 371], "label": "外部改盘检测：先看 Diff 再显式升版", "label_pos": "top_right", "color": "amber"},
            {"t0": 18.6, "t1": 21.8, "box": [346, 249, 1267, 419], "label": "已存为 v2 · 仅更新当前分支锁", "label_pos": "top_right"},
        ],
        "ripples": [
            {"t": 16.0, "x": 510, "y": 338},
            {"t": 18.3, "x": 395, "y": 338},
        ],
    },
    # seg_05 (audio 21.62s, total 22.37s) —— 全面修复图 3 (1:35)！
    # 精确切变：clip_05 66.2s 才真正切入「分支详情」，所以第二段直接从 66.3s 起切，零旧页残留！
    {
        "id": "seg_05",
        "pad_pre": 0.30, "pad_post": 0.45,
        "sub_times": [(0.0, 6.0), (6.0, 12.8), (12.8, 17.6), (17.6, 21.62)],
        "parts": [
            {"file": "clip_05.mp4", "start": 3.5, "end": 19.5, "out_dur": 12.8, "speed_label": "AI 工具整理 · 1.25x"},
            {"file": "clip_05.mp4", "start": 66.3, "end": 75.5, "out_dur": 9.57}, # 12.8s 准时切出已完全渲染的「分支详情」！
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (2.8, 1.18, 0.80, 0.48),
            (12.2, 1.18, 0.80, 0.48),
            (13.0, 1.0, 0.5, 0.5),
            (14.0, 1.15, 0.44, 0.62),
            (21.8, 1.15, 0.44, 0.62),
        ],
        "callouts": [
            {"t0": 3.2, "t1": 12.4, "box": [1326, 296, 1870, 622], "label": "AI 自动落盘升版 + 标星 + 更新摘要", "label_pos": "top"},
            {"t0": 13.3, "t1": 17.8, "box": [656, 360, 956, 868], "label": "文档原地迭代 (v1→v2→v3)", "label_pos": "top"},
            {"t0": 18.0, "t1": 21.9, "box": [346, 894, 1260, 1045], "label": "⭐ 标星重点自动汇集", "label_pos": "top", "color": "amber"},
        ],
        "ripples": [
            {"t": 12.7, "x": 1810, "y": 145},
        ],
    },
    # seg_06 (audio 15.40s, total 16.15s) —— 全面修复图 4 (1:49)！
    # 精确切变：clip_06 2.0s 切分支 A，4.6s 切进座位规则 v1 [346,266,1267,385]，20.3s 展开 Diff
    {
        "id": "seg_06",
        "pad_pre": 0.30, "pad_post": 0.45,
        "sub_times": [(0.0, 2.5), (2.5, 10.5), (10.5, 15.40)],
        "parts": [
            {"file": "clip_06.mp4", "start": 0.5, "end": 4.4, "out_dur": 2.7},   # 0-2.7s 切回分支 A
            {"file": "clip_06.mp4", "start": 4.8, "end": 9.8, "out_dur": 7.9},   # 2.7-10.6s 完整锁定 v1 提示条
            {"file": "clip_06.mp4", "start": 20.5, "end": 26.0, "out_dur": 5.55},# 10.6-16.15s 已展开的逐行 Diff
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (2.8, 1.0, 0.5, 0.5),
            (4.0, 1.20, 0.42, 0.36),
            (10.5, 1.20, 0.42, 0.36),
            (11.4, 1.12, 0.44, 0.58),
            (15.6, 1.12, 0.44, 0.58),
        ],
        "callouts": [
            {"t0": 3.1, "t1": 10.3, "box": [58, 250, 304, 358], "label": "分支锁 ≠ 磁盘", "label_pos": "top", "color": "amber"},
            {"t0": 3.1, "t1": 10.3, "box": [346, 266, 1267, 385], "label": "锁定 v1 · 绝不静默覆盖硬盘", "label_pos": "top_right", "color": "amber"},
            {"t0": 10.9, "t1": 15.6, "box": [346, 520, 1267, 920], "label": "v1 ↔ 磁盘最新版逐行 Diff", "label_pos": "top"},
        ],
        "ripples": [
            {"t": 1.3, "x": 550, "y": 600},
            {"t": 10.5, "x": 580, "y": 350},
        ],
    },
    # seg_07 (audio 16.33s, total 17.08s)
    # 精确切变：clip_07 5.2s 切进对比页，22.1s 展开 Diff
    {
        "id": "seg_07",
        "pad_pre": 0.30, "pad_post": 0.45,
        "sub_times": [(0.0, 5.4), (5.4, 11.6), (11.6, 16.33)],
        "parts": [
            {"file": "clip_07.mp4", "start": 0.5, "end": 5.5, "out_dur": 5.4},    # 0-5.4s 勾选双分支点对比
            {"file": "clip_07.mp4", "start": 6.0, "end": 9.6, "out_dur": 3.6},    # 5.4-9.0s 对比页矩阵
            {"file": "clip_07.mp4", "start": 22.3, "end": 25.5, "out_dur": 2.9},  # 9.0-11.9s 已展开的逐行 Diff
            {"file": "clip_07.mp4", "start": 7.5, "end": 12.5, "out_dur": 5.18},  # 11.9-17.08s 回到对比页标星对照
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (5.4, 1.0, 0.5, 0.5),
            (6.4, 1.18, 0.44, 0.36),
            (8.8, 1.18, 0.44, 0.36),
            (9.4, 1.12, 0.44, 0.58),
            (11.6, 1.12, 0.44, 0.58),
            (12.6, 1.18, 0.44, 0.62),
            (16.6, 1.18, 0.44, 0.62),
        ],
        "callouts": [
            {"t0": 5.7, "t1": 8.8, "box": [346, 238, 1267, 452], "label": "① 文档版本差异矩阵", "label_pos": "top_right"},
            {"t0": 12.2, "t1": 16.6, "box": [346, 474, 1267, 770], "label": "② 双方 ⭐ 标星重点并排对照", "label_pos": "top_right", "color": "amber"},
        ],
        "ripples": [
            {"t": 4.2, "x": 640, "y": 238},
            {"t": 8.9, "x": 1060, "y": 415},
        ],
    },
    # seg_08 (audio 21.40s, total 22.15s)
    # 精确切变：clip_08 0.5-3.9s 干净输入框蓝色胶囊（4.2s 弹窗未出），62.5-69.5s 综合结果，57.5-61.8s 居中预览弹窗
    {
        "id": "seg_08",
        "pad_pre": 0.30, "pad_post": 0.45,
        "sub_times": [(0.0, 3.6), (3.6, 9.6), (9.6, 16.5), (16.5, 21.40)],
        "parts": [
            {"file": "clip_08.mp4", "start": 0.5, "end": 3.9, "out_dur": 9.6},   # 0-9.6s 干净插入原生蓝色胶囊
            {"file": "clip_08.mp4", "start": 62.5, "end": 69.5, "out_dur": 7.0}, # 9.6-16.6s AI 综合新建最终方案 v1
            {"file": "clip_08.mp4", "start": 57.5, "end": 61.8, "out_dur": 5.55},# 16.6-22.15s 居中弹出 @ 引用预览窗
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (4.0, 1.22, 0.72, 0.80),
            (9.2, 1.22, 0.72, 0.80),
            (10.4, 1.15, 0.78, 0.52),
            (16.0, 1.15, 0.78, 0.52),
            (17.2, 1.20, 0.50, 0.52),
            (21.7, 1.20, 0.50, 0.52),
        ],
        "callouts": [
            {"t0": 4.4, "t1": 9.2, "box": [1336, 906, 1848, 956], "label": "原生蓝色 @ 胶囊", "label_pos": "top"},
            {"t0": 10.2, "t1": 16.2, "box": [1326, 515, 1875, 748], "label": "AI 综合新建《最终方案.md》v1", "label_pos": "top"},
            {"t0": 16.9, "t1": 21.6, "box": [626, 282, 1292, 796], "label": "点击胶囊就地预览 · 不打断对话", "label_pos": "top"},
        ],
        "ripples": [
            {"t": 3.4, "x": 710, "y": 608},
            {"t": 16.5, "x": 1620, "y": 156},
        ],
    },
    # seg_09 (audio 16.27s, total 17.12s) —— 全面修复图 5 (2:38)！
    # 精确切变：clip_09 12.1s 才切到《最终方案.md》，15.0s 切回画布！直接从 12.2s 起切，零对比页残留！
    {
        "id": "seg_09",
        "pad_pre": 0.30, "pad_post": 0.55,
        "sub_times": [(0.0, 4.9), (4.9, 9.1), (9.1, 16.27)],
        "parts": [
            {"file": "clip_09.mp4", "start": 12.2, "end": 14.9, "out_dur": 5.0},  # 0-5.0s 一开场就是完整《最终方案.md》！
            {"file": "clip_09.mp4", "start": 15.2, "end": 17.5, "out_dur": 1.6},  # 5.0-6.6s 切回画布
            {"file": "clip_09.mp4", "start": 39.2, "end": 46.5, "out_dur": 10.52},# 6.6-17.12s 标记已采纳 + 居中定格完整画布
        ],
        "zoom_kf": [
            (0.0, 1.0, 0.5, 0.5),
            (0.8, 1.18, 0.44, 0.36),
            (4.7, 1.18, 0.44, 0.36),
            (5.5, 1.0, 0.5, 0.5),
            (9.8, 1.18, 0.42, 0.65),
            (16.6, 1.18, 0.42, 0.65),
        ],
        "callouts": [
            {"t0": 0.4, "t1": 4.7, "box": [346, 266, 1267, 405], "label": "自动演进链 · 可追溯来源", "label_pos": "top_right"},
            {"t0": 9.8, "t1": 16.6, "box": [380, 560, 1235, 862], "label": "已采纳 · 分叉、引用与决策全景", "label_pos": "top"},
        ],
        "ripples": [
            {"t": 7.0, "x": 1166, "y": 599},
        ],
    },
    # seg_10 (audio 3.46s, total 5.91s)
    {
        "id": "seg_10",
        "pad_pre": 0.45, "pad_post": 2.0,
        "static_image": str(OUTRO_PATH),
        "zoom_kf": [(0.0, 1.02, 0.5, 0.5), (2.2, 1.0, 0.5, 0.5), (6.0, 1.0, 0.5, 0.5)],
        "callouts": [],
        "ripples": [],
    },
]

def main():
    t_start = time.time()
    reuse_existing = "--reuse" in sys.argv
    force_ids = set()
    for arg in sys.argv[1:]:
        if arg.startswith("--force="):
            force_ids.update(x.strip() for x in arg.split("=", 1)[1].split(",") if x.strip())

    WORK_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    narration = json.loads(SCRIPT_PATH.read_text(encoding="utf-8"))
    nar_map = {s["id"]: s for s in narration["segments"]}
    manifest = json.loads((AUDIO_DIR / "manifest.json").read_text(encoding="utf-8"))
    aud_map = {m["id"]: m for m in manifest}

    tasks = []
    reused = {}
    for sc in SEGMENTS_PLAN:
        sid = sc["id"]
        vpath = WORK_DIR / f"{sid}.mp4"
        pad_pre = sc.get("pad_pre", 0.30)
        pad_post = sc.get("pad_post", 0.45)
        expected_dur = pad_pre + aud_map[sid]["duration"] + pad_post
        if reuse_existing and sid not in force_ids and vpath.exists():
            reused[sid] = (expected_dur, pad_pre)
            print(f"[REUSE]  {sid}: {expected_dur:.2f}s", flush=True)
        else:
            tasks.append((sc, aud_map[sid], nar_map[sid], str(vpath)))

    if tasks:
        with concurrent.futures.ProcessPoolExecutor(max_workers=5) as ex:
            for sid, dur, pad_pre in ex.map(render_segment_worker, tasks):
                reused[sid] = (dur, pad_pre)

    seg_videos, seg_durs, audio_events = [], [], []
    timeline_cursor = 0.0
    for idx, sc in enumerate(SEGMENTS_PLAN):
        sid = sc["id"]
        dur, pad_pre = reused[sid]
        seg_videos.append(WORK_DIR / f"{sid}.mp4")
        seg_durs.append(dur)
        start_in_final = timeline_cursor if idx == 0 else timeline_cursor - XFADE
        audio_events.append((start_in_final + pad_pre, aud_map[sid]["file"]))
        timeline_cursor = start_in_final + dur

    total_final_dur = timeline_cursor
    print(f"FINAL_TIMELINE_DUR: {total_final_dur:.2f}s", flush=True)

    merged_video = WORK_DIR / "video_merged.mp4"
    v_inputs = []
    for vp in seg_videos:
        v_inputs += ["-i", str(vp)]

    fc_lines = []
    cur_label = "[0:v]"
    offset = seg_durs[0] - XFADE
    for i in range(1, len(seg_videos)):
        nxt = f"[{i}:v]"
        out_lbl = f"[v{i}]" if i < len(seg_videos) - 1 else "[vout]"
        fc_lines.append(f"{cur_label}{nxt}xfade=transition=fade:duration={XFADE:.3f}:offset={offset:.3f}{out_lbl}")
        cur_label = out_lbl
        offset += seg_durs[i] - XFADE

    subprocess.run(
        ["ffmpeg", "-y", "-v", "error"] + v_inputs + [
            "-filter_complex", ";".join(fc_lines),
            "-map", "[vout]",
        ] + get_enc_args(is_final=True) + [str(merged_video)],
        check=True,
    )

    a_inputs, a_fc = [], []
    for idx, (st, wavp) in enumerate(audio_events):
        a_inputs += ["-i", str(wavp)]
        delay_ms = int(round(st * 1000))
        a_fc.append(f"[{idx}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={delay_ms}|{delay_ms}[a{idx}]")
    mix_in = "".join(f"[a{i}]" for i in range(len(audio_events)))
    a_fc.append(f"{mix_in}amix=inputs={len(audio_events)}:duration=longest:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,apad=whole_dur={total_final_dur:.3f}[aout]")

    merged_audio = WORK_DIR / "audio_merged.m4a"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error"] + a_inputs + [
            "-filter_complex", ";".join(a_fc),
            "-map", "[aout]",
            "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
            str(merged_audio),
        ],
        check=True,
    )

    final_mp4 = OUT_DIR / "TraceSpace_HW3_演示视频.mp4"
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", str(merged_video),
            "-i", str(merged_audio),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "copy",
            "-shortest", "-movflags", "+faststart",
            str(final_mp4),
        ],
        check=True,
    )
    elapsed = time.time() - t_start
    print(f"[FINAL_DONE] {final_mp4} size={final_mp4.stat().st_size} bytes elapsed={elapsed:.1f}s", flush=True)

if __name__ == "__main__":
    main()
