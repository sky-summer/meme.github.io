from datetime import datetime
from pathlib import Path

from pil_utils import BuildImage

from meme_generator import add_meme
from meme_generator.utils import make_jpg_or_gif

img_dir = Path(__file__).parent / "images"

# 牌子内部的空白区域
sign_area = (284, 672, 768, 946)


def cover(img: BuildImage, size: tuple[int, int]) -> BuildImage:
    """等比缩放并居中裁剪，填满目标尺寸"""
    w, h = size
    img = img.resize_width(w)
    if img.height < h:
        img = img.resize_height(h)
    left = (img.width - w) // 2
    top = (img.height - h) // 2
    return img.crop((left, top, left + w, top + h))


def ocean_girl_holdsign(images: list[BuildImage], texts, args):
    frame = BuildImage.open(img_dir / "0.png")
    left, top, right, bottom = sign_area
    size = (right - left, bottom - top)

    def make(imgs: list[BuildImage]) -> BuildImage:
        img = cover(imgs[0].convert("RGBA"), size)
        return frame.copy().paste(img, (left, top), alpha=True)

    return make_jpg_or_gif(images, make)


add_meme(
    "ocean_girl_holdsign",
    ocean_girl_holdsign,
    min_images=1,
    max_images=1,
    keywords=["朵力亚举牌"],
    date_created=datetime(2026, 11, 10),
    date_modified=datetime(2026, 11, 10),
)
