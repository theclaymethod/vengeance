"""Compose six panels from live Chrome game captures. No simulated portal views."""

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

root = Path(".scratch")
data = json.loads(Path("results.json").read_text())
net = data["neural"]
gap = 12
header = 120
width = 1920 + gap + 500
half = (width - gap) // 2
height = round(half * 9 / 16)
paper = Image.new("RGB", (width, header + 1080 + (height + gap) * 2), "#090e14")
pen = ImageDraw.Draw(paper)


def write(x, y, text, size, face="Georgia", color="#fcfaf5", anchor="lm"):
    font = ImageFont.truetype(
        "/System/Library/Fonts/Supplemental/" + face + ".ttf", size
    )
    pen.text((x, y), text, font=font, fill=color, anchor=anchor)


def panel(path, x, y, w, h, title=None):
    capture = Image.open(root / path).convert("RGB")
    frame = capture.resize((w, h), Image.Resampling.LANCZOS)
    if title:
        mask = Image.new("L", (1, h))
        mask.putdata(
            [round(234 * max(0, 1 - (h - row) / 135) ** 1.35) for row in range(h)]
        )
        frame.paste((4, 8, 14), (0, 0, w, h), mask.resize((w, h)))
    paper.paste(frame, (x, y))
    if title:
        write(x + 35, y + h - 42, title, 39)


write(34, 56, "Singularity", 67)
write(
    width - 34,
    61,
    f"Chrome WebGPU   ·   {net['fps']:.1f} fps at 1920 × 1080   ·   One live destination",
    34,
    "Arial",
    "#ccdce6",
    "rm",
)
panel("horizon.png", 0, header, 1920, 1080, "Approaching Tokyo from Kyoto")
panel("mobile.png", 1920 + gap, header, 500, 1080)
for i, label in enumerate(
    [
        "Kyoto Moss Shrine with lantern",
        "Tokyo Rain Alley",
        "Limestone Grotto",
        "Concrete Pantheon",
    ]
):
    panel(
        f"world{i}.png",
        i % 2 * (half + gap),
        header + 1080 + gap + i // 2 * (height + gap),
        half,
        height,
        label,
    )
paper.save(root / "singularity-continuous-proof.png")
