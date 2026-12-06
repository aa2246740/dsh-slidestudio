#!/usr/bin/env python3
import json
import pathlib
import shutil
from PIL import Image

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
THEMES_DIR = REPO_ROOT / "themes"
OUTPUT_DIR = REPO_ROOT / "apps/native-web/public/theme-slices"

TARGET_WIDTH = 960
TARGET_HEIGHT = 540
QUALITY = 90


def sync_theme_slices(theme_dir: pathlib.Path, out_style_dir: pathlib.Path, category: str, slug: str) -> list[str]:
    """Prefer pre-rendered slices-zh / slices WebP assets; fall back to slicing preview-strip.jpg."""
    for candidate_name in ("slices-zh", "slices"):
        candidate_dir = theme_dir / candidate_name
        if candidate_dir.is_dir():
            webp_files = sorted(candidate_dir.glob("*.webp"), key=lambda p: int(p.stem) if p.stem.isdigit() else 9999)
            if webp_files:
                out_style_dir.mkdir(parents=True, exist_ok=True)
                pages: list[str] = []
                for idx, src in enumerate(webp_files):
                    dst = out_style_dir / f"{idx}.webp"
                    shutil.copy2(src, dst)
                    pages.append(f"./theme-slices/{category}/{slug}/{idx}.webp")
                return pages

    strip_path = theme_dir / "preview-strip.jpg"
    out_style_dir.mkdir(parents=True, exist_ok=True)
    pages = []
    with Image.open(strip_path) as img:
        w, h = img.size
        tile_h = round(w * 9 / 16)
        page_count = max(1, round(h / tile_h))
        for i in range(page_count):
            top = i * tile_h
            bottom = h if i == page_count - 1 else min(h, top + tile_h)
            resized = img.crop((0, top, w, bottom)).resize((TARGET_WIDTH, TARGET_HEIGHT), Image.Resampling.LANCZOS)
            resized.save(out_style_dir / f"{i}.webp", "WEBP", quality=QUALITY)
            pages.append(f"./theme-slices/{category}/{slug}/{i}.webp")
    return pages


def main():
    if OUTPUT_DIR.exists():
        shutil.rmtree(OUTPUT_DIR)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    manifest = {}
    total_slices = 0

    theme_dirs = sorted(
        p.parent for p in THEMES_DIR.glob("*/*/preview-strip.jpg") if p.is_file()
    )
    print(f"Found {len(theme_dirs)} clean-room themes in {THEMES_DIR}")

    for theme_dir in theme_dirs:
        category = theme_dir.parent.name
        slug = theme_dir.name
        style_id = f"{category}/{slug}"
        out_style_dir = OUTPUT_DIR / category / slug

        pages = sync_theme_slices(theme_dir, out_style_dir, category, slug)
        total_slices += len(pages)
        manifest[style_id] = {
            "styleId": style_id,
            "category": category,
            "slug": slug,
            "pageCount": len(pages),
            "width": TARGET_WIDTH,
            "height": TARGET_HEIGHT,
            "cover": pages[0] if pages else "",
            "pages": pages,
        }
        print(f"OK [{style_id}] {len(pages)} slices")

    manifest_file = OUTPUT_DIR / "manifest.json"
    with open(manifest_file, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"\nCompleted. Generated {total_slices} slices for {len(manifest)} styles -> {manifest_file}")


if __name__ == "__main__":
    main()
