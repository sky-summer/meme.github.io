"""生成「小熊打气球」表情所需的逐帧数据（气球蒙版 + 小熊脸部锚点）。

用法（需要 numpy / scipy）：
    python tools/build_bear_balloon_assets.py [--debug]

产物（写入 meme_generator/memes/bear_balloon/images/）：
    balloon_mask.png  逐帧气球蒙版竖排拼接图（L 模式，第 i 帧占 195 行）
    frames.json       每帧小熊脸部锚点 [顶部中心 x, 头顶 y]
"""

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

img_dir = (
    Path(__file__).resolve().parents[1] / "meme_generator" / "memes" / "bear_balloon" / "images"
)
src_path = img_dir / "0.gif"
mask_path = img_dir / "balloon_mask.png"
json_path = img_dir / "frames.json"

W, H = 300, 195
# 气球检测窗口，避免把左侧静态心形抱枕算进去
BALLOON_ROI = (42, 176, 84, 216)  # y0, y1, x0, x1


def load_frames():
    im = Image.open(src_path)
    frames = []
    durations = []
    for i in range(im.n_frames):
        im.seek(i)
        frames.append(np.array(im.convert("RGB")).astype(np.int16))
        durations.append(im.info.get("duration", 40))
    return np.stack(frames), durations


def head_anchor(a):
    """小熊头顶锚点：返回 (头顶中心 x, 头顶 y)"""
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    peach = (r > 240) & (g > 185) & (g < 250) & (b > 135) & (b < 230) & ((r - b) > 40)
    region = np.zeros_like(peach)
    region[25:145, 185:295] = True
    mask = ndimage.binary_opening(peach & region, np.ones((3, 3)))
    if mask.sum() < 300:
        return None
    rows = mask.sum(axis=1)
    ys = np.where(rows >= 6)[0]
    if not len(ys):
        return None
    ymin = int(ys[0])
    band = mask[ymin : ymin + 4]
    xs = np.where(band.any(axis=0))[0]
    return [round(float(xs.mean()), 1), ymin]


def balloon_mask(a, bg):
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    pink = (
        (r >= 248)
        & (g >= 185)
        & (g <= 228)
        & (b >= 180)
        & (b <= 228)
        & (np.abs(g - b) <= 22)
        & ((r - g) >= 25)
    )
    diff = np.abs(a - bg).max(axis=2) > 30
    region = np.zeros_like(pink)
    y0, y1, x0, x1 = BALLOON_ROI
    region[y0:y1, x0:x1] = True
    mask = ndimage.binary_opening(pink & diff & region, np.ones((3, 3)))
    if mask.sum() < 40:
        return None
    lab, k = ndimage.label(mask)
    sizes = ndimage.sum(mask, lab, range(1, k + 1))
    comp = lab == (int(np.argmax(sizes)) + 1)
    comp = ndimage.binary_closing(ndimage.binary_fill_holes(comp), np.ones((3, 3)))
    return comp


def build(debug: bool = False):
    arr, durations = load_frames()
    n = len(arr)
    bg = np.median(arr, axis=0)

    raw = [balloon_mask(arr[i], bg) for i in range(n)]

    # 气球爆炸后会留下粉色星芒，属于同一段连续检测结果；
    # 只在每段的最大面积帧之前保留气球，之后的星芒帧丢弃。
    masks = [None] * n
    segments = []
    i = 0
    while i < n:
        if raw[i] is None:
            i += 1
            continue
        j = i
        while j < n and raw[j] is not None:
            j += 1
        seg = list(range(i, j))
        areas = [int(raw[k].sum()) for k in seg]
        peak = seg[int(np.argmax(areas))]
        peak_area = int(raw[peak].sum())
        # 气球爆破后会留下粉色星芒，同样能被颜色检测到；
        # 面积保持在峰值 85% 以上的帧仍算气球，之后的一律丢弃。
        end = peak
        while end + 1 < j and int(raw[end + 1].sum()) >= peak_area * 0.85:
            end += 1
        segments.append((seg[0], end))
        for k in range(seg[0], end + 1):
            masks[k] = raw[k]
        i = j

    # 蒙版向内收缩 1px，让气球原有的描边保留下来
    sheet = Image.new("L", (W, H * n), 0)
    for i in range(n):
        if masks[i] is None:
            continue
        m = ndimage.binary_erosion(masks[i], np.ones((3, 3)), iterations=1)
        if not m.any():
            continue
        sheet.paste(Image.fromarray((m * 255).astype(np.uint8)), (0, i * H))
    sheet.save(mask_path, optimize=True)

    anchors = []
    for i in range(n):
        a = head_anchor(arr[i])
        if a is None:
            a = anchors[-1] if anchors else [217.5, 73]
        anchors.append(a)

    json_path.write_text(
        json.dumps(
            {
                "size": [W, H],
                "duration": round(float(np.mean(durations)) / 1000, 4),
                "anchors": anchors,
            },
            ensure_ascii=False,
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )

    print("frames:", n)
    print("segments (first, peak):", segments)
    print("mask sheet:", mask_path, mask_path.stat().st_size, "bytes")
    print("frames.json:", json_path, json_path.stat().st_size, "bytes")

    if debug:
        cols, rows = 8, 8
        tw, th = W, H
        sample = list(range(0, n, max(1, n // 40)))[: cols * rows]
        dbg = Image.new("RGB", (cols * tw, rows * th), "white")
        d = ImageDraw.Draw(dbg)
        for k, i in enumerate(sample):
            f = Image.fromarray(arr[i].astype(np.uint8))
            dd = ImageDraw.Draw(f)
            cx, top = anchors[i]
            fx, fy = cx + 9, top + 17
            dd.ellipse([fx - 23, fy - 20, fx + 23, fy + 20], outline="red", width=2)
            if masks[i] is not None:
                ys, xs = np.where(masks[i])
                dd.rectangle([xs.min(), ys.min(), xs.max(), ys.max()], outline="blue", width=2)
            x, y = (k % cols) * tw, (k // cols) * th
            dbg.paste(f, (x, y))
            d.text((x + 3, y + 2), str(i), fill="green")
        dbg.save(img_dir.parent / "_debug.png")
        print("debug:", img_dir.parent / "_debug.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--debug", action="store_true")
    build(**vars(parser.parse_args()))
