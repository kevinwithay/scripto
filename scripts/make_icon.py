#!/usr/bin/env python3
"""Draw the Scripto app icon (a cream page with a coral folded corner)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "icons" / "source.png"
S = 2048  # supersampled canvas, resized to 1024 at the end


def sc(v):
    return int(round(v * 2))


def rounded_mask(size, box, radius):
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    return mask


def main():
    size = (S, S)
    # Background gradient inside a squircle.
    bg = Image.new("RGB", size, "#171411")
    top = (46, 39, 33)
    bottom = (20, 17, 14)
    grad = Image.new("RGB", size)
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / (S - 1)
        gd.line([(0, y), (S, y)], fill=tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3)))
    mask = rounded_mask(size, (sc(48), sc(48), sc(976), sc(976)), sc(226))
    bg.paste(grad, (0, 0), mask)

    canvas = Image.new("RGBA", size, (0, 0, 0, 0))
    canvas.paste(bg, (0, 0), mask)

    # A faint warm rim for depth.
    rim = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(rim).rounded_rectangle(
        (sc(50), sc(50), sc(974), sc(974)), radius=sc(224), outline=(255, 228, 200, 28), width=sc(3)
    )
    canvas.alpha_composite(rim)

    # Paper layer (drawn upright, then tilted).
    paper = Image.new("RGBA", size, (0, 0, 0, 0))
    left, top_y, right, bottom_y, r = sc(292), sc(212), sc(732), sc(812), sc(34)
    fold = sc(118)
    path = [
        (left + r, top_y),
        (right - fold, top_y),
        (right, top_y + fold),
        (right, bottom_y - r),
        (right - r, bottom_y),
        (left + r, bottom_y),
        (left, bottom_y - r),
        (left, top_y + r),
    ]
    # Shadow under paper.
    shadow = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([(x, y + sc(28)) for x, y in path], fill=(0, 0, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(sc(26)))
    canvas.alpha_composite(shadow)

    pd = ImageDraw.Draw(paper)
    pd.polygon(path, fill=(255, 249, 238, 255))
    # Round the polygon corners with a subtle mask.
    pmask = Image.new("L", size, 0)
    ImageDraw.Draw(pmask).polygon(path, fill=255)
    paper.putalpha(pmask)

    # Fold: coral triangle with a soft fold line.
    fold_layer = Image.new("RGBA", size, (0, 0, 0, 0))
    fd = ImageDraw.Draw(fold_layer)
    fd.polygon(
        [(right - fold, top_y), (right, top_y + fold), (right - fold + sc(4), top_y + fold)],
        fill=(233, 89, 50, 255),
    )
    fd.line([(right - fold, top_y), (right - fold + sc(4), top_y + fold)], fill=(190, 66, 34, 190), width=sc(5))
    paper.alpha_composite(fold_layer)

    # Type on the page: a coral scene heading bar and warm ink lines.
    d = ImageDraw.Draw(paper)
    def bar(x1, y1, x2, y2, color):
        d.rounded_rectangle((sc(x1), sc(y1), sc(x2), sc(y2)), radius=sc((y2 - y1) / 2), fill=color)

    ink = (44, 37, 31, 255)
    ink_soft = (120, 108, 95, 255)
    accent = (217, 80, 42, 255)
    bar(354, 404, 548, 428, accent)
    bar(354, 486, 654, 510, ink)
    bar(354, 550, 598, 574, ink)
    bar(354, 614, 642, 638, ink)
    bar(354, 678, 476, 702, ink_soft)

    # Tilt the paper clockwise a touch.
    paper = paper.rotate(-7, resample=Image.BICUBIC, center=(S // 2, S // 2))
    canvas.alpha_composite(paper)

    # A small coral bookmark dot to the lower right, balancing the fold.
    dot = Image.new("RGBA", size, (0, 0, 0, 0))
    dd = ImageDraw.Draw(dot)
    dd.ellipse((sc(764), sc(744), sc(876), sc(856)), fill=(233, 89, 50, 255))
    dd.ellipse((sc(790), sc(770), sc(850), sc(830)), fill=(255, 249, 238, 255))
    canvas.alpha_composite(dot)

    out = canvas.resize((1024, 1024), Image.LANCZOS)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    out.save(OUT, "PNG")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
