"""Generate assets/sabboura.ico locally using Pillow (no external downloads)."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "sabboura.ico"
OUT.parent.mkdir(parents=True, exist_ok=True)


def make_icon(size: int = 256) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    pad = int(size * 0.06)
    r = int(size * 0.22)
    # Warm paper rounded tile with ink border
    draw.rounded_rectangle(
        (pad, pad, size - pad, size - pad),
        radius=r,
        fill=(250, 247, 242, 255),
        outline=(41, 56, 72, 255),
        width=max(4, size // 28),
    )
    # Simple blue board underline stroke
    draw.line(
        [(size * 0.24, size * 0.72), (size * 0.76, size * 0.72)],
        fill=(27, 108, 150, 255),
        width=max(6, size // 18),
    )
    # Diagonal orange marker nib drawing on the board
    draw.polygon(
        [
            (size * 0.30, size * 0.66),
            (size * 0.42, size * 0.56),
            (size * 0.36, size * 0.48),
        ],
        fill=(185, 78, 34, 255),
    )
    draw.polygon(
        [
            (size * 0.36, size * 0.48),
            (size * 0.42, size * 0.56),
            (size * 0.70, size * 0.30),
            (size * 0.64, size * 0.22),
        ],
        fill=(41, 56, 72, 255),
    )
    return img


if __name__ == "__main__":
    base = make_icon(256)
    base.save(OUT, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    print(f"Created icon: {OUT}")
