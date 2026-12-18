"""Remove the leftover white matte around Flip.

The cutout left near-white pixels along the fur edge and in enclosed
gaps between the legs. Edge-connected white is flooded away. Light,
low-saturation specks that sit in those gaps, and are not the eye
highlights or the pink cheeks, are cleared too. Orange and black fur
stay.

Overwrites assets/flip.png at the same pixel size. The source photo stays
at assets/flip-original.png. Run from the repo root:

    python scripts/defringe_sprite.py
"""

from __future__ import annotations

from collections import deque
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SPRITE = ROOT / "assets" / "flip.png"
TRAY = ROOT / "assets" / "tray.png"
NEIGHBORS = ((-1, 0), (1, 0), (0, -1), (0, 1))
NEIGHBORS_8 = (
    (-1, -1), (-1, 0), (-1, 1),
    (0, -1), (0, 1),
    (1, -1), (1, 0), (1, 1),
)
# Catchlights sit next to the two big eye highlights. Gap specks do not.
EYE_PROTECT_RADIUS = 80


def luminance(r: int, g: int, b: int) -> float:
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def chroma(r: int, g: int, b: int) -> int:
    return max(r, g, b) - min(r, g, b)


def is_orange(r: int, g: int, b: int) -> bool:
    # Pale warm-gray slivers in the leg gaps are not fur. Real orange
    # has a clear gap between red and the other channels.
    if chroma(r, g, b) < 60:
        return False
    return r > 90 and r > g + 12 and r > b + 22


def is_near_white(r: int, g: int, b: int) -> bool:
    if is_orange(r, g, b):
        return False
    return luminance(r, g, b) >= 168 and chroma(r, g, b) <= 58


def is_pink(r: int, g: int, b: int) -> bool:
    """Cheek blush. Pale gap slivers are much less red than this."""
    return r > 180 and (r - g) > 60 and chroma(r, g, b) > 70


def is_gap_speck(r: int, g: int, b: int) -> bool:
    """Light and low-saturation, and not orange fur or cheek blush."""
    if is_orange(r, g, b) or is_pink(r, g, b):
        return False
    peak = max(r, g, b)
    if peak < 175:
        return False
    saturation = 0 if peak == 0 else (peak - min(r, g, b)) / peak
    return saturation <= 0.25


def is_white_matte(r: int, g: int, b: int) -> bool:
    if is_orange(r, g, b):
        return False
    return chroma(r, g, b) <= 62 and luminance(r, g, b) >= 128


def clear_outside_white(pixels, width: int, height: int) -> int:
    """Flood from the edges through transparency into connected near-white."""
    seen = bytearray(width * height)
    queue: deque[tuple[int, int]] = deque()

    def consider(x: int, y: int) -> None:
        index = y * width + x
        if seen[index]:
            return
        red, green, blue, alpha = pixels[x, y]
        outside = alpha == 0 or is_near_white(red, green, blue)
        if not outside:
            return
        seen[index] = 1
        queue.append((x, y))

    for y in range(height):
        for x in range(width):
            if pixels[x, y][3] == 0:
                consider(x, y)
    for x in range(width):
        consider(x, 0)
        consider(x, height - 1)
    for y in range(height):
        consider(0, y)
        consider(width - 1, y)

    cleared = 0
    while queue:
        x, y = queue.popleft()
        red, green, blue, alpha = pixels[x, y]
        if alpha and is_near_white(red, green, blue):
            pixels[x, y] = (0, 0, 0, 0)
            cleared += 1
        for dx, dy in NEIGHBORS:
            nx, ny = x + dx, y + dy
            if 0 <= nx < width and 0 <= ny < height:
                consider(nx, ny)
    return cleared


def clear_enclosed_gaps(pixels, width: int, height: int) -> int:
    """Clear light specks in leg gaps. The eye catchlights stay."""
    speck = bytearray(width * height)
    for y in range(height):
        for x in range(width):
            red, green, blue, alpha = pixels[x, y]
            if alpha and is_gap_speck(red, green, blue):
                speck[y * width + x] = 1

    seen = bytearray(width * height)
    components: list[list[tuple[int, int]]] = []
    for y in range(height):
        for x in range(width):
            index = y * width + x
            if not speck[index] or seen[index]:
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
                    if speck[neighbor] and not seen[neighbor]:
                        seen[neighbor] = 1
                        queue.append((nx, ny))
                        cells.append((nx, ny))
            components.append(cells)

    ranked = sorted(components, key=len, reverse=True)
    eyes = []
    for cells in ranked[:2]:
        if len(cells) < 40:
            break
        eyes.append((
            sum(x for x, _y in cells) / len(cells),
            sum(y for _x, y in cells) / len(cells),
        ))

    def near_eye(x: float, y: float) -> bool:
        return any((x - ex) ** 2 + (y - ey) ** 2 <= EYE_PROTECT_RADIUS ** 2 for ex, ey in eyes)

    cleared = 0
    for cells in components:
        for x, y in cells:
            if near_eye(x, y):
                continue
            pixels[x, y] = (0, 0, 0, 0)
            cleared += 1
    return cleared


def defringe(pixels, width: int, height: int, passes: int = 3) -> int:
    """Unmix white from edge pixels that were blended against the old matte."""
    changed = 0
    for _ in range(passes):
        doomed: list[tuple[int, int, tuple[int, int, int, int]]] = []
        for y in range(height):
            for x in range(width):
                red, green, blue, alpha = pixels[x, y]
                if alpha == 0 or not is_white_matte(red, green, blue):
                    continue
                touches = False
                for dx, dy in NEIGHBORS:
                    nx, ny = x + dx, y + dy
                    if nx < 0 or ny < 0 or nx >= width or ny >= height or pixels[nx, ny][3] == 0:
                        touches = True
                        break
                if not touches:
                    continue
                white = min(red, green, blue)
                residual = (red - white, green - white, blue - white)
                strength = max(residual)
                if strength < 20:
                    doomed.append((x, y, (0, 0, 0, 0)))
                    continue
                scale = 255 / strength
                doomed.append((
                    x,
                    y,
                    (
                        min(255, int(residual[0] * scale)),
                        min(255, int(residual[1] * scale)),
                        min(255, int(residual[2] * scale)),
                        min(255, int(strength * 1.2)),
                    ),
                ))
        if not doomed:
            break
        for x, y, color in doomed:
            pixels[x, y] = color
        changed += len(doomed)
    return changed


def wipe_edge_matte(pixels, width: int, height: int) -> int:
    """Drop leftover light-gray edge pixels that defringe can leave behind."""
    total = 0
    while True:
        doomed: list[tuple[int, int]] = []
        for y in range(height):
            for x in range(width):
                red, green, blue, alpha = pixels[x, y]
                if alpha == 0 or is_orange(red, green, blue):
                    continue
                if luminance(red, green, blue) < 175 or chroma(red, green, blue) > 40:
                    continue
                for dx, dy in NEIGHBORS:
                    nx, ny = x + dx, y + dy
                    if nx < 0 or ny < 0 or nx >= width or ny >= height or pixels[nx, ny][3] == 0:
                        doomed.append((x, y))
                        break
        if not doomed:
            return total
        for x, y in doomed:
            pixels[x, y] = (0, 0, 0, 0)
        total += len(doomed)


def gap_speck_count(image: Image.Image) -> int:
    """Light low-saturation pixels that are not the protected eye highlights."""
    pixels = image.load()
    width, height = image.size
    speck = bytearray(width * height)
    components: list[list[tuple[int, int]]] = []
    seen = bytearray(width * height)
    for y in range(height):
        for x in range(width):
            red, green, blue, alpha = pixels[x, y]
            if alpha and is_gap_speck(red, green, blue):
                speck[y * width + x] = 1
    for y in range(height):
        for x in range(width):
            index = y * width + x
            if not speck[index] or seen[index]:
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
                    if speck[neighbor] and not seen[neighbor]:
                        seen[neighbor] = 1
                        queue.append((nx, ny))
                        cells.append((nx, ny))
            components.append(cells)
    ranked = sorted(components, key=len, reverse=True)
    eyes = []
    for cells in ranked[:2]:
        if len(cells) < 40:
            break
        eyes.append((
            sum(x for x, _y in cells) / len(cells),
            sum(y for _x, y in cells) / len(cells),
        ))
    count = 0
    for cells in components:
        for x, y in cells:
            if any((x - ex) ** 2 + (y - ey) ** 2 <= EYE_PROTECT_RADIUS ** 2 for ex, ey in eyes):
                continue
            count += 1
    return count


def halo_pixels(image: Image.Image) -> int:
    """Light pixels that still touch transparency. Eye highlights do not."""
    pixels = image.load()
    width, height = image.size
    count = 0
    for y in range(height):
        for x in range(width):
            red, green, blue, alpha = pixels[x, y]
            if alpha < 24 or is_orange(red, green, blue):
                continue
            if luminance(red, green, blue) < 190 or chroma(red, green, blue) > 45:
                continue
            for dx, dy in NEIGHBORS:
                nx, ny = x + dx, y + dy
                if nx < 0 or ny < 0 or nx >= width or ny >= height or pixels[nx, ny][3] == 0:
                    count += 1
                    break
    return count


def make_tray_icon(sprite: Image.Image, size: int = 64) -> Image.Image:
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    fitted = sprite.copy()
    fitted.thumbnail((size - 6, size - 6), Image.Resampling.LANCZOS)
    icon.alpha_composite(fitted, ((size - fitted.width) // 2, (size - fitted.height) // 2))
    return icon


def main() -> None:
    image = Image.open(SPRITE).convert("RGBA")
    before = image.size
    pixels = image.load()
    width, height = image.size
    cleared = clear_outside_white(pixels, width, height)
    gaps = clear_enclosed_gaps(pixels, width, height)
    peeled = defringe(pixels, width, height)
    peeled += wipe_edge_matte(pixels, width, height)
    if image.size != before:
        raise SystemExit(f"size changed from {before} to {image.size}")
    halo = halo_pixels(image)
    outside = gap_speck_count(image)
    image.save(SPRITE, "PNG")
    make_tray_icon(image).save(TRAY, "PNG")
    print(f"cleared {cleared} edge pixels, {gaps} gap pixels, defringed {peeled}")
    print(f"halo left {halo}, light low-saturation pixels outside the eyes {outside}")
    print(f"wrote {SPRITE} size={image.size}")


if __name__ == "__main__":
    main()
