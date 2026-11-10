from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Optional

from arclet.alconna import store_true
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from PIL.Image import Image as IMG
from pil_utils import BuildImage
from pydantic import Field

from meme_generator import MemeArgsModel, MemeArgsType, ParserOption, add_meme
from meme_generator.utils import save_gif

img_dir = Path(__file__).parent / "images"

help_text = "是否将图片变为圆形"

# 素材只有 200x197，输出放大一倍：网页预览里不至于显得很小，头像也更清楚
SCALE = 2
FRAME_DURATION = 0.05

# 素材里 alpha 低于该值的区域就是留给头像的孔洞
HOLE_ALPHA = 16
# 孔洞常和画布外的透明背景连在一起，先用这个半径腐蚀，切断窄连接
CUT_RADIUS = 8
# 头像比孔洞外接框再大一点，保证整块孔洞都贴满、不留透明缝
HEAD_COVER = 1.04
# 第一帧孔洞的大致中心，之后每帧拿上一帧的结果当种子
FIRST_SEED = (128, 148)

Box = tuple[int, int, int, int]
Center = tuple[int, int]


class Model(MemeArgsModel):
    circle: bool = Field(False, description=help_text)


args_type = MemeArgsType(
    args_model=Model,
    args_examples=[Model(circle=False), Model(circle=True)],
    parser_options=[
        ParserOption(
            names=["--circle", "圆"],
            default=False,
            action=store_true,
            help_text=help_text,
        ),
    ],
)


def _frame_paths() -> list[Path]:
    """素材帧名为「图层 1.png」~「图层 30.png」，按数字而不是字符串排序。"""
    return sorted(img_dir.glob("图层 *.png"), key=lambda path: int(path.stem.split()[-1]))


def _transparent_mask(image: IMG) -> IMG:
    """转成 255=透明（头像位置）、0=画面本身 的蒙版。"""
    alpha = image.convert("RGBA").getchannel("A")
    return alpha.point(lambda value: 255 if value < HOLE_ALPHA else 0)


def _nearest_hole_pixel(mask: IMG, center: Center) -> Optional[Center]:
    """在蒙版里找离 center 最近的孔洞像素，作为漫水填充的种子。"""
    if mask.getpixel(center) == 255:
        return center
    best: Optional[Center] = None
    best_distance = 0
    for y in range(0, mask.height, 4):
        for x in range(0, mask.width, 4):
            if mask.getpixel((x, y)) != 255:
                continue
            distance = (x - center[0]) ** 2 + (y - center[1]) ** 2
            if best is None or distance < best_distance:
                best, best_distance = (x, y), distance
    return best


def _rect_mask(size: tuple[int, int], box: Box) -> IMG:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rectangle(box, fill=255)
    return mask


def _hole_mask(image: IMG, seed: Center) -> tuple[Optional[IMG], Center]:
    """取出这一帧要贴头像的孔洞蒙版，同时返回孔洞中心。

    孔洞和画布外的透明背景是连通的，直接取透明区会把背景也一起算进去，
    所以先腐蚀切断窄连接，再从种子点漫水填充取出这一块，最后膨胀回去
    并与原始透明区求交集，得到和素材严丝合缝的孔洞。
    """
    transparent = _transparent_mask(image)
    size = 2 * CUT_RADIUS + 1
    carved = transparent.filter(ImageFilter.MinFilter(size))
    point = _nearest_hole_pixel(carved, seed)
    if point is None:
        return None, seed

    filled = carved.copy()
    ImageDraw.floodfill(filled, point, 128, thresh=0)
    part = filled.point(lambda value: 255 if value == 128 else 0)
    if part.getbbox() is None:
        return None, seed

    hole = ImageChops.darker(part.filter(ImageFilter.MaxFilter(size)), transparent)
    box = hole.getbbox()
    if box is None:
        return None, seed
    # 腐蚀没切断连通时会把整片背景都框进来，这种结果直接丢弃
    if (box[2] - box[0]) * (box[3] - box[1]) > 0.4 * image.width * image.height:
        return None, seed
    return hole, ((box[0] + box[2]) // 2, (box[1] + box[3]) // 2)


@lru_cache(maxsize=1)
def _hole_layout() -> tuple[tuple[IMG, Box], ...]:
    """逐帧算出孔洞蒙版和外接框。素材是固定的，算一次缓存起来即可。"""
    layout: list[tuple[IMG, Box]] = []
    seed: Center = FIRST_SEED
    last_box: Optional[Box] = None
    for path in _frame_paths():
        with Image.open(path) as opened:
            image = opened.convert("RGBA")
        hole, seed = _hole_mask(image, seed)
        box = hole.getbbox() if hole is not None else None
        if box is None:
            # 兜底：沿用上一帧的位置，只在该矩形内的透明区贴图
            box = last_box or (seed[0] - 70, seed[1] - 46, seed[0] + 70, seed[1] + 46)
            hole = ImageChops.darker(
                _transparent_mask(image), _rect_mask(image.size, box)
            )
        last_box = box
        layout.append((hole, box))
    return tuple(layout)


def palujue(images: list[BuildImage], texts: list[str], args: Model):
    head = images[0].convert("RGBA").square()
    if args.circle:
        head = head.circle()
    head = head.image

    paths = _frame_paths()
    # 各帧裁剪尺寸略有差异，统一补到同一张画布上，避免导出 GIF 时被裁掉边缘
    canvas_size = (0, 0)
    for path in paths:
        with Image.open(path) as opened:
            canvas_size = (
                max(canvas_size[0], opened.width),
                max(canvas_size[1], opened.height),
            )

    frames: list[IMG] = []
    for path, (hole, box) in zip(paths, _hole_layout()):
        with Image.open(path) as opened:
            image = opened.convert("RGBA")

        # 头像铺满整个孔洞，位置随孔洞逐帧变化
        left, top, right, bottom = box
        side = round(max(right - left, bottom - top) * HEAD_COVER)
        avatar = head.resize((side, side), Image.LANCZOS)
        layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
        layer.paste(avatar, ((left + right - side) // 2, (top + bottom - side) // 2))

        # 只在孔洞里露出头像，边缘沿用素材自身的 alpha 渐变，不会盖住画好的身体
        soft = ImageChops.subtract(Image.new("L", image.size, 255), image.getchannel("A"))
        clip = ImageChops.darker(soft, hole)
        frame = Image.composite(layer, image, clip)
        if frame.size != canvas_size:
            padded = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
            padded.paste(frame, (0, 0))
            frame = padded
        frames.append(
            frame.resize(
                (canvas_size[0] * SCALE, canvas_size[1] * SCALE), Image.LANCZOS
            )
        )

    return save_gif(frames, FRAME_DURATION)


add_meme(
    "palujue",
    palujue,
    min_images=1,
    max_images=1,
    args_type=args_type,
    tags={"帕鲁"},
    keywords=["帕鲁撅"],
    date_created=datetime(2026, 4, 23),
    date_modified=datetime(2026, 11, 9),
)
