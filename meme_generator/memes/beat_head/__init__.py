from datetime import datetime
from pathlib import Path

from PIL.Image import Image as IMG
from pil_utils import BuildImage

from meme_generator import add_meme
from meme_generator.exception import TextOverLength
from meme_generator.utils import save_gif

img_dir = Path(__file__).parent / "images"

default_text = "怎么说话的你"

# 素材里左边人物的脸是画死的，只能贴在它上面盖住，所以尺寸固定、逐帧微调位置
attacker_size = 120
# fmt: off
attacker_locs = [
    (76, 88),
    (77, 86),
    (79, 87),
]
# 右边被拍的人，素材里留了透明孔洞，按帧贴到对应位置和大小
victim_locs = [
    (160, 121, 76, 76),
    (172, 124, 69, 69),
    (208, 166, 52, 52),
]
# fmt: on


def beat_head(images: list[BuildImage], texts: list[str], args):
    text = texts[0] if texts else default_text
    # 图片顺序：第 1 张是拍头的人（左），第 2 张是被拍的人（右）
    attacker = images[0].convert("RGBA").circle()
    victim = images[1].convert("RGBA")

    attacker_head = attacker.resize(
        (attacker_size, attacker_size), keep_ratio=True
    )
    frames: list[IMG] = []
    for i in range(3):
        frame = BuildImage.open(img_dir / f"{i}.png")

        # 左：盖住素材里原有的人脸
        cx, cy = attacker_locs[i]
        frame.paste(
            attacker_head,
            (cx - attacker_size // 2, cy - attacker_size // 2),
            alpha=True,
        )
        # 右：素材是透明孔洞，头像垫在底下
        x, y, w, h = victim_locs[i]
        frame.paste(
            victim.resize((w, h), keep_ratio=True).circle(), (x, y), below=True
        )

        try:
            frame.draw_text(
                (175, 28, 316, 82),
                text,
                max_fontsize=50,
                min_fontsize=10,
                allow_wrap=True,
            )
        except ValueError:
            raise TextOverLength(text)

        frames.append(frame.image)
    return save_gif(frames, 0.05)


add_meme(
    "beat_head",
    beat_head,
    min_images=2,
    max_images=2,
    min_texts=0,
    max_texts=1,
    default_texts=[default_text],
    keywords=["拍头"],
    date_created=datetime(2023, 3, 8),
    date_modified=datetime(2026, 11, 9),
)
