import json
from datetime import datetime
from pathlib import Path

from PIL import Image
from pil_utils import BuildImage

from meme_generator import MemeArgsModel, add_meme
from meme_generator.utils import save_gif

img_dir = Path(__file__).parent / "images"

# frames.json 与 balloon_mask.png 由 tools/build_bear_balloon_assets.py 生成
_meta = json.loads((img_dir / "frames.json").read_text("utf-8"))
_WIDTH, _HEIGHT = _meta["size"]
_DURATION = _meta["duration"]
_ANCHORS = _meta["anchors"]

# 小熊脸部头像相对头顶锚点的偏移，以及头像尺寸
FACE_OFFSET = (8, 19)
FACE_SIZE = (44, 38)
# 气球头像相对气球包围盒的放大倍数，保证心形气球被填满
BALLOON_SCALE = 1.3


def bear_balloon(images: list[BuildImage], texts: list[str], args: MemeArgsModel):
    face = images[0].convert("RGBA").circle().resize(FACE_SIZE).image
    balloon = images[1].convert("RGBA").circle().image

    gif = Image.open(img_dir / "0.gif")
    mask_sheet = Image.open(img_dir / "balloon_mask.png")

    frames = []
    for i in range(gif.n_frames):
        gif.seek(i)
        frame = gif.convert("RGBA")

        # 1. 第一张头像替换小熊的脸
        if i < len(_ANCHORS):
            cx, top = _ANCHORS[i]
            pos = (
                round(cx + FACE_OFFSET[0] - FACE_SIZE[0] / 2),
                round(top + FACE_OFFSET[1] - FACE_SIZE[1] / 2),
            )
            frame.paste(face, pos, face)

        # 2. 第二张头像按气球大小缩放后填进气球（气球消失/爆炸时蒙版为空）
        mask = mask_sheet.crop((0, i * _HEIGHT, _WIDTH, (i + 1) * _HEIGHT))
        if box := mask.getbbox():
            size = (
                round((box[2] - box[0]) * BALLOON_SCALE),
                round((box[3] - box[1]) * BALLOON_SCALE),
            )
            avatar = balloon.resize(size)
            layer = Image.new("RGBA", frame.size, (0, 0, 0, 0))
            layer.paste(
                avatar,
                (
                    round((box[0] + box[2] - size[0]) / 2),
                    round((box[1] + box[3] - size[1]) / 2),
                ),
            )
            # 用气球自身的形状裁剪头像，只保留气球内部的部分
            clipped = Image.new("RGBA", frame.size, (0, 0, 0, 0))
            clipped.paste(layer, (0, 0), mask)
            frame = Image.alpha_composite(frame, clipped)

        frames.append(frame.convert("RGB"))

    return save_gif(frames, _DURATION)


add_meme(
    "bear_balloon",
    bear_balloon,
    min_images=2,
    max_images=2,
    keywords=["打气球", "吹气球"],
    date_created=datetime(2026, 11, 27),
    date_modified=datetime(2026, 11, 27),
)
