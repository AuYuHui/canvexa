import argparse
import hashlib
import json
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont


BENCHMARK = Path(__file__).resolve().parents[1]
SOURCES = {
    "arabic": ("Arabic", "63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e"),
    "devanagari": ("Devanagari", "14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e"),
    "emoji": ("Emoji", "0ae57fe58645638523ba35f388d93739d292539a9acb84df5700c81b1e1a28d2"),
}


def font_chars(name, chars):
    if name == "arabic":
        return {char for char in chars if 0x0600 <= char <= 0x06FF}
    if name == "devanagari":
        return {char for char in chars if 0x0900 <= char <= 0x097F}
    return {char for char in chars if char >= 0x1F000 or char in (0x200D, 0xFE0F)}


def rename(font, category):
    family = "Canvexa B11 " + category
    names = {1: family, 2: "Regular", 3: family + " Regular", 4: family + " Regular",
             6: "CanvexaB11" + category + "-Regular", 16: family, 17: "Regular"}
    for identifier, entry in names.items():
        font["name"].removeNames(nameID=identifier)
        font["name"].setName(entry, identifier, 3, 1, 0x409)


def main():
    parser = argparse.ArgumentParser(description="Build the frozen B11 P1 font subsets.")
    parser.add_argument("input_dir", type=Path, help="Directory containing arabic.ttf, devanagari.ttf and emoji.ttf")
    parser.add_argument("output_dir", type=Path)
    args = parser.parse_args()
    rows = json.loads((BENCHMARK / "src/fixtures/b11-rich-text.json").read_text(encoding="utf-8"))
    chars = {ord(char) for row in rows for char in row["text"]}
    args.output_dir.mkdir(parents=True, exist_ok=True)

    for name, (category, expected) in SOURCES.items():
        source = args.input_dir / f"{name}.ttf"
        with source.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError(f"The source font hash differs for {name}")
        with TTFont(source, recalcTimestamp=False) as font:
            if "fvar" in font:
                axes = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes}
                instantiateVariableFont(font, axes, inplace=True)
            codepoints = font_chars(name, chars)
            cmap = font.getBestCmap()
            missing = codepoints - cmap.keys() - {0xFE0F}
            if missing:
                raise ValueError(f"The original {name} font lacks code points {sorted(missing)}")
            options = subset.Options()
            options.name_IDs = ["*"]
            options.layout_features = ["*"]
            subsetter = subset.Subsetter(options=options)
            subsetter.populate(unicodes=codepoints | {0x20, 0x2026})
            subsetter.subset(font)
            rename(font, category)
            font.save(args.output_dir / f"b11-{name}.ttf")


if __name__ == "__main__":
    main()
