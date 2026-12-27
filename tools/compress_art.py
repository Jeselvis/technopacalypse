#!/usr/bin/env python3
"""Turn the full-size originals in art/ into the small .webp files the game loads.

    pip install pillow
    python3 tools/compress_art.py              # everything new or changed
    python3 tools/compress_art.py bg_mall      # just files starting with bg_mall

art/ is never shipped. public/assets/ is what players download, so only
generated files belong there. Spritesheets keep their exact size (frame sizes in
sprites.json still match); pictures are shrunk to the largest size the game shows.
"""
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC  = ROOT / 'art'
OUT  = ROOT / 'public' / 'assets'

# (name prefix, longest side in px). First match wins, no match = keep the size.
MAX_SIDE = [
    ('bg-map',     1792),  # the map zooms in, so it stays big
    ('bg_battle_', 1280),
    ('bg_victory', 1280),
    ('bg_defeat',  1280),
    ('bg-',        1280),
    ('bg_',        1344),  # location pages, 2:3 portrait
    ('shop_',      1280),
    ('portrait_',  512),
    ('icon_',      192),
]


def convert(src):
    out = OUT / (src.stem + '.webp')
    im = Image.open(src)
    im = im.convert('RGBA' if 'A' in im.getbands() or 'transparency' in im.info else 'RGB')
    limit = next((side for prefix, side in MAX_SIDE if src.name.startswith(prefix)), None)
    if limit and max(im.size) > limit:
        im.thumbnail((limit, limit), Image.LANCZOS)
    im.save(out, 'WEBP', quality=80, alpha_quality=60, method=4)
    # Same timestamp as the original, so the next run can tell it's up to date
    os.utime(out, (src.stat().st_atime, src.stat().st_mtime))
    return src.stat().st_size, out.stat().st_size


def stale(src):
    out = OUT / (src.stem + '.webp')
    return not out.exists() or out.stat().st_mtime < src.stat().st_mtime


if __name__ == '__main__':
    only = tuple(sys.argv[1:])
    files = [f for f in sorted(SRC.iterdir()) if f.suffix in ('.png', '.webp')]
    files = [f for f in files if (f.name.startswith(only) if only else stale(f))]
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor() as pool:
        sizes = list(pool.map(convert, files))
    print(f'{len(files)} files: {sum(a for a, _ in sizes) / 1e6:.1f} MB -> {sum(b for _, b in sizes) / 1e6:.1f} MB')
