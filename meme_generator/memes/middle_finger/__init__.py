from datetime import datetime
from pathlib import Path

from PIL import Image, ImageDraw
from pil_utils import BuildImage

from meme_generator import add_meme
from meme_generator.exception import TextOverLength

img_dir = Path(__file__).parent / "images"

# 素材原图 1080x805，缩放后再贴脸/加字幕
IMG_WIDTH = 1080
WIDTH = 640
SCALE = WIDTH / IMG_WIDTH
SUBTITLE_HEIGHT = 96

# 贴脸椭圆（素材原图坐标）：(中心 x, 中心 y, 横半径, 纵半径)
# 两眼中点约 (273, 315)，脸部范围约 x 157~365、y 240~450，椭圆略放大以包住整张脸
FACE_OVAL = (265, 348, 115, 115)
FIT_RATIO = 1.0


def cover(img: BuildImage, size: tuple[int, int]) -> BuildImage:
    """等比缩放并居中裁剪到目标尺寸"""
    w, h = size
    img = img.resize_width(w)
    if img.height < h:
        img = img.resize_height(h)
    left = (img.width - w) // 2
    top = (img.height - h) // 2
    return img.crop((left, top, left + w, top + h))


def ellipse_face(img: BuildImage, size: tuple[int, int]) -> Image.Image:
    """把图片裁成椭圆形"""
    w, h = size
    face = cover(img, size).convert("RGBA").image
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, w - 1, h - 1), fill=255)
    face.putalpha(mask)
    return face


def middle_finger(images: list[BuildImage], texts, args):
    text = texts[0] if texts else ""

    img = BuildImage.open(img_dir / "0.jpg").resize_width(WIDTH)

    # 传图则用它替换角色的脸
    if images:
        cx, cy, rx, ry = FACE_OVAL
        w = int(rx * 2 * SCALE * FIT_RATIO)
        h = int(ry * 2 * SCALE * FIT_RATIO)
        img.paste(
            ellipse_face(images[0], (w, h)),
            (int(cx * SCALE - w / 2), int(cy * SCALE - h / 2)),
            alpha=True,
        )

    # 没有文字时直接输出图片，不加字幕条
    if not text:
        return img.save_png()

    height = img.height + SUBTITLE_HEIGHT
    frame = img.resize_canvas((WIDTH, height), "north", "white")
    try:
        frame.draw_text(
            (16, img.height, WIDTH - 16, height - 8),
            text,
            fill=(0, 0, 0),
            allow_wrap=True,
            max_fontsize=72,
            min_fontsize=24,
            lines_align="center",
            font_families=["FZSJ-QINGCRJ"],
        )
    except ValueError:
        raise TextOverLength(text)

    return frame.save_png()


add_meme(
    "middle_finger",
    middle_finger,
    min_images=0,
    max_images=1,
    min_texts=0,
    max_texts=1,
    default_texts=["闭嘴"],
    keywords=["竖中指", "中指", "闭嘴"],
    date_created=datetime(2026, 11, 11),
    date_modified=datetime(2026, 11, 11),
)
