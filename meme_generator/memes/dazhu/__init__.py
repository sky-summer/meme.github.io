from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Optional

from PIL import Image, ImageChops, ImageStat
from PIL.Image import Image as IMG
from pil_utils import BuildImage

from meme_generator import add_meme
from meme_generator.utils import save_gif

img_dir = Path(__file__).parent / "images"

# 素材帧是 240x240，输出放大一倍：头像贴图更清楚，网页预览里也不会显得又窄又小
SCALE = 2
FRAME_DURATION = 0.04
FRAME_SIZE = 240

# 素材帧里透空的区域就是头像的位置，alpha 低于阈值即视为透空
HOLE_ALPHA = 16
# 左边是 images[0]，右边是 images[1]，两块透空区在这条竖线两侧
HOLE_SPLIT_X = 112
# 头像比透空区外接框再大一圈，保证整块区域都贴满，不留透明缝
HEAD_COVER = 1.08

# 结尾几乎静止的帧会把循环拖得很闷，去掉后补几帧定格
STILL_FRAME_DIFF = 1.0
HOLD_FRAMES = 4

Box = tuple[int, int, int, int]
Center = tuple[int, int]


def _frame_paths() -> list[Path]:
    """素材帧是 1.png ~ 45.png，按数字而不是按字符串排序。"""
    return sorted(img_dir.glob("*.png"), key=lambda path: int(path.stem))


def _hole_boxes(path: Path) -> tuple[Optional[Box], Optional[Box]]:
    """取某一帧里左右两块透空区域的外接框。"""
    with Image.open(path) as image:
        hole = (
            image.convert("RGBA")
            .getchannel("A")
            .point(lambda alpha: 255 if alpha < HOLE_ALPHA else 0)
        )
    left = hole.crop((0, 0, HOLE_SPLIT_X, hole.height)).getbbox()
    right = hole.crop((HOLE_SPLIT_X, 0, hole.width, hole.height)).getbbox()
    if right is not None:
        right = (right[0] + HOLE_SPLIT_X, right[1], right[2] + HOLE_SPLIT_X, right[3])
    return left, right


def _box_center(box: Optional[Box]) -> Optional[Center]:
    if box is None:
        return None
    return ((box[0] + box[2]) // 2, (box[1] + box[3]) // 2)


@lru_cache(maxsize=1)
def _head_layout() -> list[tuple[Center, int, Center, int]]:
    """逐帧算出两个头像要贴的位置和边长：(左边中心, 左边边长, 右边中心, 右边边长)。

    原来手写的坐标表跟素材里真正的头像位置对不上，最多偏了 50 像素，
    结果就是头像被挤在孔洞一角、显得又窄又小，还会跟着人物一起抖。
    这里直接按透空区域定位，每帧都贴正。
    """
    boxes = [_hole_boxes(path) for path in _frame_paths()]
    left_size = max(
        max(box[2] - box[0], box[3] - box[1]) for box, _ in boxes if box is not None
    )
    right_size = max(
        max(box[2] - box[0], box[3] - box[1]) for _, box in boxes if box is not None
    )
    left_size = round(left_size * HEAD_COVER)
    right_size = round(right_size * HEAD_COVER)

    layout = []
    left_center: Center = (HOLE_SPLIT_X // 2, FRAME_SIZE // 2)
    right_center: Center = ((HOLE_SPLIT_X + FRAME_SIZE) // 2, FRAME_SIZE // 2)
    for left, right in boxes:
        # 理论上每帧都有两块透空区，缺了就沿用上一帧的位置
        left_center = _box_center(left) or left_center
        right_center = _box_center(right) or right_center
        layout.append((left_center, left_size, right_center, right_size))
    return layout


def _still_tail_length(frames: list[IMG]) -> int:
    """从结尾往前数，连续几乎不动的帧数，这些帧留着只会让循环显得卡顿。"""
    count = 0
    for prev, cur in zip(reversed(frames[:-1]), reversed(frames[1:])):
        diff = ImageStat.Stat(
            ImageChops.difference(prev.convert("RGB"), cur.convert("RGB"))
        ).mean[0]
        if diff >= STILL_FRAME_DIFF:
            break
        count += 1
    return count


def da_pig(images: list[BuildImage], texts, args):
    layout = _head_layout()
    _, left_size, _, right_size = layout[0]
    self_head = images[0].convert("RGBA").square()
    user_head = images[1].convert("RGBA").square()
    self_head = self_head.resize((left_size * SCALE, left_size * SCALE))
    user_head = user_head.resize((right_size * SCALE, right_size * SCALE))

    source = [BuildImage.open(path) for path in _frame_paths()]
    still_tail = _still_tail_length([frame.image for frame in source])
    keep = max(len(source) - still_tail, 1)

    frames: list[IMG] = []
    for index in range(keep):
        frame = source[index].resize(
            (source[index].width * SCALE, source[index].height * SCALE)
        )
        self_pos, _, user_pos, _ = layout[index]
        for head, pos in ((user_head, user_pos), (self_head, self_pos)):
            size = head.width
            frame.paste(
                head,
                (pos[0] * SCALE - size // 2, pos[1] * SCALE - size // 2),
                below=True,
            )
        frames.append(frame.image)

    # 末尾多留一会儿，循环回去时不会显得突然断掉
    frames.extend([frames[-1]] * (HOLD_FRAMES - 1))
    return save_gif(frames, FRAME_DURATION)


add_meme(
    "da_pig",
    da_pig,
    min_images=2,
    max_images=2,
    keywords=["打猪"],
    date_created=datetime(2026, 4, 21),
    date_modified=datetime(2026, 11, 6),
)
