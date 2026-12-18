"""Cut Flip out of the sticker photo.

The source picture is a cartoon tarantula on a dark rock, with a white
sticker outline around the character. This script:

1. Flood-fills the rock, starting at the image edges. The bright outline
   stops the fill, so the black fur (which is a similar color to the rock)
   is not eaten.
2. Peels that outline inward. Eye highlights are white too. They stay
   because fur sits between them and the outline.
3. Drops leftover specks that are not connected to the spider.
4. Crops to the character and writes a transparent PNG, plus a tray icon.

Run from the repo root if you ever replace the source art:

    python scripts/cutout_sprite.py path/to/source.png

Requires Pillow. The PNGs already in assets/ are the result, so you do
not need to run this just to start Flip.
"""

from __future__ import annotations

import sys
from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
NEIGHBORS_4 = ((-1, 0), (1, 0), (0, -1), (0, 1))
NEIGHBORS_8 = (
    (-1, -1), (-1, 0), (-1, 1),
    (0, -1), (0, 1),
    (1, -1), (1, 0), (1, 1),
)


def luminance(r: int, g: int, b: int) -> float:
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def chroma(r: int, g: int, b: int) -> int:
    return max(r, g, b) - min(r, g, b)


def is_orange(r: int, g: int, b: int) -> bool:
    """Fur and cheeks. These are never background and never the sticker edge."""
    return r > 90 and r > g + 12 and r > b + 22


def is_rock(r: int, g: int, b: int) -> bool:
    if is_orange(r, g, b):
        return False
    # The outline is brighter than this, so the fill stops there.
    return luminance(r, g, b) < 145 and chroma(r, g, b) < 55


def is_sticker_edge(r: int, g: int, b: int) -> bool:
    if is_orange(r, g, b):
        return False
    return luminance(r, g, b) >= 160 and chroma(r, g, b) <= 55


def is_gray_fringe(r: int, g: int, b: int) -> bool:
    """Pixels where the white outline blended into the rock."""
    if is_orange(r, g, b):
        return False
    lum = luminance(r, g, b)
    return 100 <= lum < 160 and chroma(r, g, b) <= 48


def flood(pixels, width: int, height: int, predicate) -> None:
    seen = bytearray(width * height)
    queue: deque[tuple[int, int]] = deque()

    def push(x: int, y: int) -> None:
        index = y * width + x
        if seen[index]:
            return
        red, green, blue, alpha = pixels[x, y]
        if alpha == 0 or not predicate(red, green, blue):
            return
        seen[index] = 1
        queue.append((x, y))

    for x in range(width):
        push(x, 0)
        push(x, height - 1)
    for y in range(height):
        push(0, y)
        push(width - 1, y)

    while queue:
        x, y = queue.popleft()
        pixels[x, y] = (0, 0, 0, 0)
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < width and 0 <= ny < height:
                push(nx, ny)


def peel(pixels, width: int, height: int, predicate, passes: int) -> None:
    """Remove matching pixels that touch transparency, one layer at a time."""
    for _ in range(passes):
        doomed: list[tuple[int, int]] = []
        for y in range(height):
            for x in range(width):
                red, green, blue, alpha = pixels[x, y]
                if alpha == 0 or not predicate(red, green, blue):
                    continue
                for dx, dy in NEIGHBORS_4:
                    nx, ny = x + dx, y + dy
                    if nx < 0 or ny < 0 or nx >= width or ny >= height or pixels[nx, ny][3] == 0:
                        doomed.append((x, y))
                        break
        if not doomed:
            return
        for x, y in doomed:
            pixels[x, y] = (0, 0, 0, 0)


def keep_largest(pixels, width: int, height: int) -> None:
    """Drop dust and rock specks. The spider is the biggest solid shape."""
    seen = bytearray(width * height)
    best: list[tuple[int, int]] = []

    for y in range(height):
        for x in range(width):
            index = y * width + x
            if seen[index] or pixels[x, y][3] == 0:
                continue
            queue = deque([(x, y)])
            seen[index] = 1
            cells = [(x, y)]
            while queue:
                cx, cy = queue.popleft()
                for dx, dy in NEIGHBORS_8:
                    nx, ny = cx + dx, cy + dy
                    if nx < 0 or ny < 0 or nx >= width or ny >= height:
                        continue
                    neighbor = ny * width + nx
                    if seen[neighbor] or pixels[nx, ny][3] == 0:
                        continue
                    seen[neighbor] = 1
                    queue.append((nx, ny))
                    cells.append((nx, ny))
            if len(cells) > len(best):
                best = cells

    keep = bytearray(width * height)
    for x, y in best:
        keep[y * width + x] = 1
    for y in range(height):
        for x in range(width):
            if pixels[x, y][3] and not keep[y * width + x]:
                pixels[x, y] = (0, 0, 0, 0)


def crop_to_opaque(image: Image.Image, pad: int = 6) -> Image.Image:
    mask = image.getchannel("A").point(lambda value: 255 if value > 16 else 0)
    bbox = mask.getbbox()
    if bbox is None:
        return image
    left = max(0, bbox[0] - pad)
    top = max(0, bbox[1] - pad)
    right = min(image.width, bbox[2] + pad)
    bottom = min(image.height, bbox[3] + pad)
    return image.crop((left, top, right, bottom))


def make_tray_icon(sprite: Image.Image, size: int = 64) -> Image.Image:
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    fitted = sprite.copy()
    fitted.thumbnail((size - 6, size - 6), Image.Resampling.LANCZOS)
    icon.alpha_composite(fitted, ((size - fitted.width) // 2, (size - fitted.height) // 2))
    return icon


def cutout(source: Path) -> Image.Image:
    image = Image.open(source).convert("RGBA")
    pixels = image.load()
    width, height = image.size
    flood(pixels, width, height, is_rock)
    peel(pixels, width, height, is_sticker_edge, passes=64)
    peel(pixels, width, height, is_gray_fringe, passes=8)
    keep_largest(pixels, width, height)
    # A second peel catches outline that was hiding behind specks.
    peel(pixels, width, height, is_sticker_edge, passes=16)
    return crop_to_opaque(image)


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    original = ASSETS / "flip-original.png"
    if len(sys.argv) > 1:
        source = Path(sys.argv[1]).resolve()
        if not source.is_file():
            raise SystemExit(f"Source image not found: {source}")
        if source != original.resolve():
            original.write_bytes(source.read_bytes())
    elif not original.is_file():
        raise SystemExit(f"No source image. Pass a path, or put one at {original}")

    sprite = cutout(original)
    sprite_path = ASSETS / "flip.png"
    tray_path = ASSETS / "tray.png"
    sprite.save(sprite_path, "PNG", optimize=True)
    make_tray_icon(sprite).save(tray_path, "PNG", optimize=True)
    print(f"wrote {sprite_path} size={sprite.size}")
    print(f"wrote {tray_path}")
    print(f"kept original at {original}")


if __name__ == "__main__":
    main()
