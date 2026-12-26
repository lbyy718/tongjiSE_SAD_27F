"""精准控制 ffmpeg gdigrab 录制副屏 DSH 16:9 窗口，通过标志文件优雅停止避免 mp4 损坏。"""
import subprocess
import sys
import time
from pathlib import Path

OFFSET_X = 2560
OFFSET_Y = 44
SRC_W = 2400
SRC_H = 1350

def main():
    if len(sys.argv) < 2:
        raise SystemExit("Usage: record_clip.py <out_mp4> [max_seconds]")
    out_mp4 = Path(sys.argv[1]).resolve()
    max_sec = float(sys.argv[2]) if len(sys.argv) >= 3 else 180.0
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    stop_flag = out_mp4.parent / ".stop_rec"
    ready_flag = out_mp4.parent / ".rec_ready"
    if stop_flag.exists():
        stop_flag.unlink()
    if ready_flag.exists():
        ready_flag.unlink()

    cmd = [
        "ffmpeg", "-y", "-loglevel", "warning",
        "-f", "gdigrab",
        "-framerate", "30",
        "-draw_mouse", "1",
        "-offset_x", str(OFFSET_X),
        "-offset_y", str(OFFSET_Y),
        "-video_size", f"{SRC_W}x{SRC_H}",
        "-i", "desktop",
        "-vf", "scale=1920:1080:flags=lanczos",
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(out_mp4),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    t0 = time.time()
    time.sleep(0.4)
    ready_flag.write_text(f"{t0:.3f}", encoding="utf-8")
    print(f"REC_STARTED: {out_mp4.name}", flush=True)

    try:
        while proc.poll() is None:
            if stop_flag.exists() or (time.time() - t0) >= max_sec:
                try:
                    proc.stdin.write(b"q\n")
                    proc.stdin.flush()
                except Exception:
                    pass
                break
            time.sleep(0.1)
        proc.wait(timeout=15)
    finally:
        if ready_flag.exists():
            ready_flag.unlink()
        if stop_flag.exists():
            stop_flag.unlink()

    dur = time.time() - t0
    size = out_mp4.stat().st_size if out_mp4.exists() else 0
    err = proc.stderr.read().decode("utf-8", "ignore").strip()
    print(f"REC_STOPPED: {out_mp4.name} dur={dur:.2f}s size={size} rc={proc.returncode} {err}", flush=True)

if __name__ == "__main__":
    main()
