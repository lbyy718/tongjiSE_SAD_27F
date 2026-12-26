"""生成 TraceSpace HW3 1080P 品牌片尾图（2x 超采样抗锯齿，严格对齐 TraceSpace 视觉规范）"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1920, 1080
S = 2  # 2x 超采样消除锯齿
SW, SH = W * S, H * S
ROOT = Path(__file__).resolve().parents[1]
ICON_PATH = ROOT.parents[1] / "code" / "src" / "client" / "assets" / "tracespace-icon.png"
OUT_PATH = ROOT / "assets" / "outro_1080p.png"

def load_font(candidates, size):
    for p in candidates:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def remove_white_bg(icon: Image.Image) -> Image.Image:
    arr = np.array(icon.convert("RGBA"), dtype=np.float32)
    # 与纯白的距离越大越不透明
    dist = np.sqrt(((255.0 - arr[..., :3]) ** 2).sum(axis=-1))
    alpha = np.clip((dist - 10.0) / 38.0, 0.0, 1.0) * arr[..., 3]
    arr[..., 3] = alpha
    return Image.fromarray(arr.astype(np.uint8), "RGBA")

def draw_centered_text(draw, box, text, font, fill):
    x1, y1, x2, y2 = box
    tb = draw.textbbox((0, 0), text, font=font)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    tx = x1 + (x2 - x1 - tw) / 2 - tb[0]
    ty = y1 + (y2 - y1 - th) / 2 - tb[1]
    draw.text((tx, ty), text, font=font, fill=fill)

def make_outro():
    # 白底 + 柔和青绿光晕
    img = Image.new("RGBA", (SW, SH), (255, 255, 255, 255))
    glow = Image.new("RGBA", (SW, SH), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((SW - 780 * S, -300 * S, SW + 340 * S, 760 * S), fill=(22, 135, 121, 24))
    gd.ellipse((-280 * S, SH - 560 * S, 700 * S, SH + 300 * S), fill=(22, 135, 121, 18))
    glow = glow.filter(ImageFilter.GaussianBlur(150 * S))
    img = Image.alpha_composite(img, glow)

    # 独立透明层绘制极淡同心圆环（确保正确 alpha 混合且抗锯齿）
    rings = Image.new("RGBA", (SW, SH), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rings)
    cx, cy = SW // 2, SH // 2 - 30 * S
    for rad, alpha in [(350 * S, 26), (480 * S, 18), (610 * S, 12)]:
        rd.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), outline=(22, 135, 121, alpha), width=2 * S)
    img = Image.alpha_composite(img, rings)

    # 点阵背景纹理（呼应 TraceSpace 探索画布点阵）
    dots = Image.new("RGBA", (SW, SH), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dots)
    step = 36 * S
    for gx in range(step, SW, step):
        for gy in range(step, SH, step):
            dd.ellipse((gx - S, gy - S, gx + S, gy + S), fill=(180, 205, 198, 42))
    img = Image.alpha_composite(img, dots)

    overlay = Image.new("RGBA", (SW, SH), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    # 右上角轻标签
    font_tag = load_font([r"C:\Windows\Fonts\msyh.ttc"], 23 * S)
    tag_text = "实机演示 · DeepSeek Harness 插件"
    tb = draw.textbbox((0, 0), tag_text, font=font_tag)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    rx2, ry1 = SW - 72 * S, 50 * S
    rx1, ry2 = rx2 - tw - 44 * S, ry1 + th + 22 * S
    draw.rounded_rectangle((rx1, ry1, rx2, ry2), radius=24 * S, fill=(241, 246, 243, 245), outline=(216, 226, 221, 255), width=2 * S)
    draw_centered_text(draw, (rx1, ry1, rx2, ry2), tag_text, font_tag, (77, 117, 107, 255))

    # Logo + TraceSpace 标题
    icon_raw = remove_white_bg(Image.open(ICON_PATH))
    icon = icon_raw.resize((126 * S, 126 * S), Image.Resampling.LANCZOS)
    font_brand = load_font([r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\segoeuib.ttf"], 114 * S)
    brand_text = "TraceSpace"
    bb = draw.textbbox((0, 0), brand_text, font=font_brand)
    bw, bh = bb[2] - bb[0], bb[3] - bb[1]

    gap = 30 * S
    total_w = icon.width + gap + bw
    start_x = (SW - total_w) // 2
    brand_y = 248 * S
    overlay.alpha_composite(icon, (start_x, brand_y))
    draw.text(
        (start_x + icon.width + gap - bb[0], brand_y + (icon.height - bh) / 2 - bb[1] - 4 * S),
        brand_text,
        font=font_brand,
        fill=(41, 58, 56, 255),
    )

    # HW3 新定位副标题
    font_sub = load_font([r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc"], 36 * S)
    sub_text = "分支式对话与文档版本化工作空间"
    draw_centered_text(draw, (0, brand_y + 150 * S, SW, brand_y + 210 * S), sub_text, font_sub, (22, 135, 121, 255))

    # 标语卡片
    card_w, card_h = 1100 * S, 224 * S
    cx1, cy1 = (SW - card_w) // 2, 505 * S
    cx2, cy2 = cx1 + card_w, cy1 + card_h
    # 柔和卡片投影
    shadow = Image.new("RGBA", (SW, SH), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle((cx1, cy1 + 8 * S, cx2, cy2 + 8 * S), radius=28 * S, fill=(22, 56, 49, 16))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18 * S))
    img = Image.alpha_composite(img, shadow)

    draw.rounded_rectangle((cx1, cy1, cx2, cy2), radius=28 * S, fill=(241, 246, 243, 248), outline=(216, 226, 221, 255), width=2 * S)
    draw.rounded_rectangle((cx1 + 28 * S, cy1 + 42 * S, cx1 + 38 * S, cy2 - 42 * S), radius=5 * S, fill=(22, 135, 121, 255))

    font_s1 = load_font([r"C:\Windows\Fonts\msyhbd.ttc"], 48 * S)
    font_s2 = load_font([r"C:\Windows\Fonts\msyhbd.ttc"], 64 * S)
    draw_centered_text(draw, (cx1, cy1 + 26 * S, cx2, cy1 + 102 * S), "让你的每一次尝试，", font_s1, (41, 58, 56, 255))
    draw_centered_text(draw, (cx1, cy1 + 106 * S, cx2, cy2 - 20 * S), "都有迹可循。", font_s2, (22, 135, 121, 255))

    # 底部四枚核心能力胶囊
    pills = ["对话分支拓扑", "本地文档快照隔离", "跨分支 @ 胶囊引用", "AI 协作与自动整理"]
    font_pill = load_font([r"C:\Windows\Fonts\msyh.ttc"], 23 * S)
    pill_boxes = []
    for p in pills:
        pb = draw.textbbox((0, 0), p, font=font_pill)
        pill_boxes.append((p, pb[2] - pb[0] + 46 * S, 48 * S))
    total_pw = sum(x[1] for x in pill_boxes) + 22 * S * (len(pills) - 1)
    px = (SW - total_pw) // 2
    py = 782 * S
    for text, pw, ph in pill_boxes:
        draw.rounded_rectangle((px, py, px + pw, py + ph), radius=24 * S, fill=(255, 255, 255, 248), outline=(216, 226, 221, 255), width=2 * S)
        draw_centered_text(draw, (px, py, px + pw, py + ph), text, font_pill, (77, 117, 107, 255))
        px += pw + 22 * S

    # 页脚
    font_foot = load_font([r"C:\Windows\Fonts\msyh.ttc"], 24 * S)
    draw_centered_text(draw, (0, SH - 105 * S, SW, SH - 55 * S), "TraceSpace  ·  系统分析与设计（第 20 组）", font_foot, (100, 115, 110, 255))

    img = Image.alpha_composite(img, overlay)
    final = img.convert("RGB").resize((W, H), Image.Resampling.LANCZOS)
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    final.save(OUT_PATH, "PNG")
    print("SAVED:", OUT_PATH)

if __name__ == "__main__":
    make_outro()
