from datetime import datetime
from pathlib import Path

from PIL import Image
from pil_utils import BuildImage

from meme_generator import MemeArgsModel, add_meme
from meme_generator.tags import MemeTags
from meme_generator.utils import make_png_or_gif

img_dir = Path(__file__).parent / "images"

# 模板中两个镂空头像区域的位置 (x, y, w, h)，左边为第一张图，右边为第二张图
HOLES = [
    (96, 405, 180, 159),
    (441, 362, 167, 167),
]


def zhihui_yiji(images: list[BuildImage], texts: list[str], args: MemeArgsModel):
    frame = BuildImage.open(img_dir / "0.png").convert("RGBA")
    # 镂空区域在模板中为全透明，取反后即为头像的填充蒙版
    hole_mask = frame.image.split()[3].point(lambda v: 255 - v)

    def make(imgs: list[BuildImage]) -> BuildImage:
        layer = Image.new("RGBA", frame.image.size, (0, 0, 0, 0))
        for img, (x, y, w, h) in zip(imgs, HOLES):
            avatar = img.convert("RGBA").circle().resize((w, h)).image
            layer.paste(avatar, (x, y), hole_mask.crop((x, y, x + w, y + h)))
        # 头像在模板下层，保证模板中的头发、轮廓线压在头像之上
        return BuildImage(Image.alpha_composite(frame.image, layer))

    return make_png_or_gif(images, make)


add_meme(
    "zhihui_yiji",
    zhihui_yiji,
    min_images=2,
    max_images=2,
    keywords=["智慧一击"],
    tags=MemeTags.genshin,
    date_created=datetime(2026, 11, 27),
    date_modified=datetime(2026, 11, 27),
)
