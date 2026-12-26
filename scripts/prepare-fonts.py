#!/usr/bin/env python3
"""Prepare pinned Fusion Pixel font assets without vendoring the upstream ZIP.

Requirements: fonttools[woff]==4.61.1, brotli==1.2.0
Override the archive location via FUSION_PIXEL_ARCHIVE (the SHA is still checked).
The brand subset is intentionally tiny; the complete Chinese font stays separate.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import time
import urllib.request
from zipfile import ZipFile

try:
    from fontTools import subset
    from fontTools.ttLib import TTFont
    import brotli  # noqa: F401; needed to read/write WOFF2
except ImportError as exc:
    raise SystemExit(
        "Install font dependencies: python -m pip install "
        "'fonttools[woff]==4.61.1' brotli==1.2.0"
    ) from exc

ROOT = Path(__file__).resolve().parents[1]
VERSION = "2026.11.10"
ARCHIVE = f"fusion-pixel-font-12px-proportional-otf.woff2-v{VERSION}.zip"
URL = f"https://github.com/TakWolf/fusion-pixel-font/releases/download/{VERSION}/{ARCHIVE}"
ARCHIVE_SHA256 = "4a0bab32ebb6ca0525f87024f3adbacf409a74b0fc8373d5345c93b1b7cbb075"
LATIN_ENTRY = "fusion-pixel-12px-proportional-latin.otf.woff2"
CHINESE_ENTRY = "fusion-pixel-12px-proportional-zh_hans.otf.woff2"
BRAND_TEXT = "AnimaleseMemeHub."
BRAND_FAMILY = "Animalese Pixel Brand"
FULL_FAMILY = "Fusion Pixel 12px"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def read_archive() -> bytes:
    override = os.environ.get("FUSION_PIXEL_ARCHIVE")
    if override:
        data = Path(override).read_bytes()
    else:
        # GitHub Release downloads sometimes redirect to a short-lived URL.
        for attempt in range(3):
            try:
                with urllib.request.urlopen(
                    urllib.request.Request(URL, headers={"User-Agent": "AnimaleseMemeHub-FontBuild/1"}),
                    timeout=90,
                ) as response:
                    data = response.read(8 * 1024 * 1024)
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
    actual = sha256(data)
    if actual != ARCHIVE_SHA256:
        raise ValueError(f"Fusion Pixel release archive failed SHA256: {actual}")
    return data


def make_brand_subset(data: bytes) -> bytes:
    font = TTFont(io.BytesIO(data), recalcTimestamp=False)
    options = subset.Options()
    options.recalc_timestamp = False
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    sub = subset.Subsetter(options=options)
    sub.populate(text=BRAND_TEXT)
    sub.subset(font)
    # Subset is a derivative, use its own family/PostScript name. Preserve all
    # copyright and license name records.
    new_names = {
        1: BRAND_FAMILY,
        2: "Regular",
        3: f"{BRAND_FAMILY} Regular {VERSION}",
        4: f"{BRAND_FAMILY} Regular",
        6: "AnimalesePixelBrand-Regular",
        16: BRAND_FAMILY,
        17: "Regular",
        21: BRAND_FAMILY,
        22: "Regular",
    }
    names = font["name"]
    for record in list(names.names):
        if record.nameID in new_names:
            names.setName(
                new_names[record.nameID], record.nameID, record.platformID, record.platEncID, record.langID
            )
    if "CFF " in font:
        cff = font["CFF "].cff
        cff.fontNames[0] = "AnimalesePixelBrand-Regular"
        top = cff.topDictIndex[0]
        if hasattr(top, "FullName"):
            top.FullName = f"{BRAND_FAMILY} Regular"
        if hasattr(top, "FamilyName"):
            top.FamilyName = BRAND_FAMILY
    font.flavor = "woff2"
    result = io.BytesIO()
    font.save(result)
    return result.getvalue()


def ensure_cmap_has(font_bytes: bytes, text: str, label: str) -> None:
    font = TTFont(io.BytesIO(font_bytes), lazy=True)
    try:
        cmap = font.getBestCmap()
        missing = {ch for ch in text if ord(ch) not in cmap}
        if missing:
            raise ValueError(f"{label} missing glyphs: {sorted(missing)}")
    finally:
        font.close()


def main() -> None:
    output = ROOT / "dist" / "fonts"
    output.mkdir(parents=True, exist_ok=True)
    archive = read_archive()
    with ZipFile(io.BytesIO(archive)) as zf:
        chinese = zf.read(CHINESE_ENTRY)
        brand = make_brand_subset(zf.read(LATIN_ENTRY))
        ensure_cmap_has(chinese, "AnimaleseMemeHub.你好世界拟动物森友会！", "Fusion Pixel Chinese")
        ensure_cmap_has(brand, BRAND_TEXT, "Brand subset")
        if len(brand) > 16 * 1024:
            raise ValueError(f"Unexpectedly large branding subset: {len(brand)} bytes")
        licenses = ["OFL.txt"] + [
            name for name in zf.namelist() if name.startswith("LICENSES/") and name.endswith(".txt")
        ]
        prepared = {
            "brand.woff2": brand,
            "fusion-pixel.woff2": chinese,
            **{name: zf.read(name) for name in licenses},
        }
    for name, data in prepared.items():
        dest = output / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
            tmp.write(data)
            temp = Path(tmp.name)
        os.replace(temp, dest)
    manifest = {
        "source": URL,
        "archive_sha256": ARCHIVE_SHA256,
        "version": VERSION,
        "license": "OFL-1.1",
        "brand_family": BRAND_FAMILY,
        "brand_modification": f"Latin subset of {LATIN_ENTRY} for {BRAND_TEXT!r}; renamed",
        "full_family": FULL_FAMILY,
        "files": {name: {"bytes": len(data), "sha256": sha256(data)} for name, data in prepared.items()},
    }
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared {FULL_FAMILY}: full {len(chinese):,} bytes; brand {len(brand):,} bytes")


if __name__ == "__main__":
    main()
