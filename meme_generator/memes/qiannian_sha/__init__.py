import re
from datetime import datetime
from pathlib import Path

from PIL import Image, ImageDraw
from pil_utils import BuildImage

from meme_generator import add_meme
from meme_generator.exception import TextOverLength
from meme_generator.utils import save_gif

img_dir = Path(__file__).parent / "images"

# 原帧 240x240，放大两倍再贴脸/画字
SCALE = 2
FRAME_SIZE = 240 * SCALE
SUBTITLE_HEIGHT = 96
FRAME_DURATION = 0.08

# 贴脸椭圆相对上面坐标的收缩比例（1.0 = 贴图边缘正好压在线条中线上）
FIT_RATIO = 1.0

# 每帧的贴图位置：(主角脸, 第二个小人脸)，第二个为 None 表示该帧画面里没有他
# 坐标为原图 240x240 下的 (中心 x, 中心 y, 横半径, 纵半径)，顺序对应 images/0.png ~ 13.png
FACE_OVALS = [
    ((82, 149, 75, 71), (166, 44, 43, 43)),  # 0.png
    ((84, 152, 73, 69), (166, 44, 43, 43)),  # 1.png
    ((85, 153, 70, 67), (166, 44, 43, 43)),  # 2.png
    ((86, 151, 68, 64), (167, 44, 43, 43)),  # 3.png
    ((94, 142, 74, 70), (166, 44, 43, 43)),  # 4.png
    ((91, 140, 80, 67), (170, 45, 44, 44)),  # 5.png
    ((93, 139, 78, 67), None),  # 6.png
    ((92, 140, 79, 67), None),  # 7.png
    ((91, 154, 75, 67), None),  # 8.png
    ((89, 155, 72, 65), None),  # 9.png
    ((85, 145, 77, 73), None),  # 10.png
    ((85, 127, 83, 80), None),  # 11.png
    ((88, 114, 81, 75), None),  # 12.png
    ((88, 114, 81, 75), None),  # 13.png
]


def frame_files() -> list[Path]:
    """images 目录下的所有帧，按文件名里的数字排序"""
    return sorted(img_dir.glob("*.png"), key=lambda p: int(re.sub(r"\D", "", p.stem) or 0))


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


def qiannian_sha(images: list[BuildImage], texts, args):
    text = texts[0] if texts else ""
    # 没有文字时不加字幕条
    height = FRAME_SIZE + (SUBTITLE_HEIGHT if text else 0)

    # 传一张图时两个小人都用它，传两张时依次对应左右两个小人；不传图则输出原始动画
    faces = images[:2]
    if len(faces) == 1:
        faces = [faces[0], faces[0]]

    frames = []
    for index, path in enumerate(frame_files()):
        source = Image.open(path).convert("RGBA")
        # 原帧是透明底，先压到白底上
        canvas = Image.new("RGB", source.size, "white")
        canvas.paste(source, mask=source.split()[3])
        frame = BuildImage(canvas).resize((FRAME_SIZE, FRAME_SIZE))

        for slot, oval in enumerate(FACE_OVALS[min(index, len(FACE_OVALS) - 1)]):
            if oval is None or slot >= len(faces):
                continue
            cx, cy, rx, ry = oval
            w = int(rx * 2 * SCALE * FIT_RATIO)
            h = int(ry * 2 * SCALE * FIT_RATIO)
            frame.paste(
                ellipse_face(faces[slot], (w, h)),
                (int(cx * SCALE - w / 2), int(cy * SCALE - h / 2)),
                alpha=True,
            )

        if text:
            frame = frame.resize_canvas((FRAME_SIZE, height), "north", "white")
            try:
                frame.draw_text(
                    (16, FRAME_SIZE, FRAME_SIZE - 16, height - 8),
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

        frames.append(frame.image)

    return save_gif(frames, FRAME_DURATION)


add_meme(
    "qiannian_sha",
    qiannian_sha,
    min_images=0,
    max_images=2,
    min_texts=0,
    max_texts=1,
    default_texts=["千年杀！"],
    keywords=["千年杀", "千年杀接招"],
    date_created=datetime(2026, 11, 10),
    date_modified=datetime(2026, 11, 10),
)
