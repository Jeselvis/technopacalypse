#!/usr/bin/env python3
"""
Frame extraction tool for mob sprites.

USAGE:
  python3 tools/extract_frames.py analyze   # detect boundaries → write configs to raw/frame_configs/
  python3 tools/extract_frames.py export    # read configs → write PNGs to raw/frames/<mob_id>/
  python3 tools/extract_frames.py all       # analyze then export in one pass

After 'analyze', open raw/frame_configs/*.json and check the 'boundaries' array.
Edit any boundary that looks wrong, then run 'export'.

Each exported frame: raw/frames/<mob_id>/<anim>_<dir>_NNN.png
Drag the whole folder into TexturePacker, Phaser 3 format.
"""
import sys, os, json
import numpy as np
from PIL import Image, ImageDraw

ROOT       = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_ROOT   = os.path.join(ROOT, 'raw')
RAW_MOBS   = os.path.join(ROOT, 'raw', 'trash mobs')
CONFIGS    = os.path.join(ROOT, 'raw', 'frame_configs')
FRAMES_OUT = os.path.join(ROOT, 'raw', 'frames')

SMOOTH_WIN = 15   # base smoothing window — scales with frame width at detection time
ALPHA_SNAP = 128  # post-resize alpha snap threshold

# ── Sheet definitions ──────────────────────────────────────────────────────
# bg: 'white' | 'dark' | 'gray' | 'dual'
# layout: '4x2' (pre-split rows, then find 4 peaks per row) | '1xN' (single row, find N peaks)
SHEETS = [
    # mob_margaret — single row, gray bg. Frames are variable-width (tongue extends on attack).
    # Uses gap detection with higher gray tolerance (40) so inter-frame gaps go fully transparent.
    { 'mob_id': 'mob_margaret', 'anim': 'walk',   'dir': 'right', 'src_dir': RAW_MOBS,
      'source': 'margaret walk right.png',   'layout': '1x6', 'n_frames': 6, 'bg': 'gray', 'bg_tol': 40, 'target_h': 400 },
    { 'mob_id': 'mob_margaret', 'anim': 'walk',   'dir': 'left',  'src_dir': RAW_MOBS,
      'source': 'margaret walk left.png',    'layout': '1x6', 'n_frames': 6, 'bg': 'gray', 'bg_tol': 40, 'target_h': 400 },
    { 'mob_id': 'mob_margaret', 'anim': 'attack', 'dir': 'right', 'src_dir': RAW_MOBS,
      'source': 'margaret attack right.png', 'layout': '1x6', 'n_frames': 6, 'bg': 'gray', 'bg_tol': 40, 'target_h': 400 },
    { 'mob_id': 'mob_margaret', 'anim': 'attack', 'dir': 'left',  'src_dir': RAW_MOBS,
      'source': 'margaret attack left.png',  'layout': '1x6', 'n_frames': 6, 'bg': 'gray', 'bg_tol': 40, 'target_h': 400 },
    { 'mob_id': 'mob_margaret', 'anim': 'dead',   'dir': 'right', 'src_dir': RAW_MOBS,
      'source': 'margaret dead.png',         'layout': '1x6', 'n_frames': 6, 'bg': 'gray', 'bg_tol': 40, 'target_h': 400 },

    # mob_maureen — single-row sources, mixed bgs
    { 'mob_id': 'mob_maureen', 'anim': 'walk',   'dir': 'right', 'src_dir': RAW_ROOT,
      'source': 'maureen p walk right.png',   'layout': '1x6', 'n_frames': 6, 'bg': 'white', 'target_h': 400 },
    { 'mob_id': 'mob_maureen', 'anim': 'walk',   'dir': 'left',  'src_dir': RAW_ROOT,
      'source': 'maureen p walk left.png',    'layout': '1x6', 'n_frames': 6, 'bg': 'dark',  'target_h': 400 },
    { 'mob_id': 'mob_maureen', 'anim': 'attack', 'dir': 'right', 'src_dir': RAW_ROOT,
      'source': 'maureen p attack right.png', 'layout': '1x7', 'n_frames': 7, 'bg': 'white', 'target_h': 400 },
    { 'mob_id': 'mob_maureen', 'anim': 'attack', 'dir': 'left',  'src_dir': RAW_ROOT,
      'source': 'maureen p attack left.png',  'layout': '1x7', 'n_frames': 7, 'bg': 'dark',  'target_h': 400 },
    { 'mob_id': 'mob_maureen', 'anim': 'dead',   'dir': 'right', 'src_dir': RAW_ROOT,
      'source': 'maureen p die right.png',    'layout': '1x6', 'n_frames': 6, 'bg': 'dark',  'target_h': 400 },
    { 'mob_id': 'mob_maureen', 'anim': 'dead',   'dir': 'left',  'src_dir': RAW_ROOT,
      'source': 'maureen p die left.png',     'layout': '1x6', 'n_frames': 6, 'bg': 'white', 'target_h': 400 },

    # mob_lepercorn — single-row, dual bg (black header + white below)
    { 'mob_id': 'mob_lepercorn', 'anim': 'walk',   'dir': 'right', 'src_dir': RAW_MOBS,
      'source': 'lepercorn walk right.png',   'layout': '1x6', 'n_frames': 6, 'bg': 'dual', 'target_h': 280 },
    { 'mob_id': 'mob_lepercorn', 'anim': 'walk',   'dir': 'left',  'src_dir': RAW_MOBS,
      'source': 'lepercorn walk left.png',    'layout': '1x6', 'n_frames': 6, 'bg': 'dual', 'target_h': 280 },
    { 'mob_id': 'mob_lepercorn', 'anim': 'attack', 'dir': 'right', 'src_dir': RAW_MOBS,
      'source': 'lepercorn attack right.png', 'layout': '1x6', 'n_frames': 6, 'bg': 'dual', 'target_h': 280 },
    { 'mob_id': 'mob_lepercorn', 'anim': 'attack', 'dir': 'left',  'src_dir': RAW_MOBS,
      'source': 'lepercorn attack left.png',  'layout': '1x6', 'n_frames': 6, 'bg': 'dual', 'target_h': 280 },
    { 'mob_id': 'mob_lepercorn', 'anim': 'dead',   'dir': 'right', 'src_dir': RAW_MOBS,
      'source': 'lepercorn dead.png',         'layout': '1x6', 'n_frames': 6, 'bg': 'dual', 'target_h': 280 },

    # mob_rickety — single-row, white bg
    { 'mob_id': 'mob_rickety', 'anim': 'walk',   'dir': 'right', 'src_dir': RAW_ROOT,
      'source': 'rickety walk right.png',   'layout': '1x6', 'n_frames': 6, 'bg': 'white', 'target_h': 400 },
    { 'mob_id': 'mob_rickety', 'anim': 'walk',   'dir': 'left',  'src_dir': RAW_ROOT,
      'source': 'rickety walk left.png',    'layout': '1x6', 'n_frames': 6, 'bg': 'white', 'target_h': 400 },
    { 'mob_id': 'mob_rickety', 'anim': 'attack', 'dir': 'right', 'src_dir': RAW_ROOT,
      'source': 'rickety attack right.png', 'layout': '1x6', 'n_frames': 6, 'bg': 'white', 'target_h': 400 },
    { 'mob_id': 'mob_rickety', 'anim': 'attack', 'dir': 'left',  'src_dir': RAW_ROOT,
      'source': 'rickety attack left.png',  'layout': '1x6', 'n_frames': 6, 'bg': 'white', 'target_h': 400 },
    { 'mob_id': 'mob_rickety', 'anim': 'dead',   'dir': 'right', 'src_dir': RAW_ROOT,
      'source': 'rickety dead.png',         'layout': '1x6', 'n_frames': 6, 'bg': 'white', 'target_h': 400 },
]


# ── Background removal ─────────────────────────────────────────────────────
def auto_bg_color(arr):
    """Sample corners to estimate background color."""
    h, w = arr.shape[:2]
    s = 8
    corners = np.vstack([
        arr[:s, :s, :3].reshape(-1, 3),
        arr[:s, w-s:, :3].reshape(-1, 3),
        arr[h-s:, :s, :3].reshape(-1, 3),
        arr[h-s:, w-s:, :3].reshape(-1, 3),
    ])
    return np.median(corners, axis=0).astype(np.int32)

def remove_bg(arr, bg_type, tol=28, gray_tol=None):
    out = arr.copy()
    rgb = arr[:, :, :3].astype(np.int32)
    if bg_type == 'white':
        dist = np.max(np.abs(rgb - 255), axis=2)
    elif bg_type == 'dark':
        dist = np.max(np.abs(rgb - 0), axis=2)
    elif bg_type == 'gray':
        bg = auto_bg_color(arr)
        effective_tol = gray_tol if gray_tol is not None else tol
        dist = np.max(np.abs(rgb - bg), axis=2)
        out[:, :, 3] = np.where(dist <= effective_tol, 0, 255).astype(np.uint8)
        return out
    elif bg_type == 'dual':
        # Find where black header ends, remove header + white below
        for hy in range(arr.shape[0]):
            if np.any(np.max(arr[hy, :, :3], axis=1) > 35):
                break
        out[:hy, :, 3] = 0
        dist_white = np.max(np.abs(rgb[hy:] - 255), axis=2)
        out[hy:, :, 3] = np.where(dist_white <= tol, 0, 255).astype(np.uint8)
        return out
    else:
        dist = np.max(np.abs(rgb - 255), axis=2)
    out[:, :, 3] = np.where(dist <= tol, 0, 255).astype(np.uint8)
    return out


# ── Peak-based frame boundary detection ───────────────────────────────────
def smooth(arr, window=SMOOTH_WIN):
    kernel = np.ones(window) / window
    return np.convolve(arr.astype(float), kernel, mode='same')

def find_boundaries_1row(clean_arr, n_frames):
    """
    Primary: find columns that are 100% transparent (pure background gap between frames).
    Locates every contiguous run of fully-empty columns, takes the centre of each run
    as the frame boundary. If exactly n_frames-1 inner gaps are found, done.
    Fallback: peak detection if the gap count doesn't match (effects bridge the gap).
    """
    alpha       = clean_arr[:, :, 3]
    W           = clean_arr.shape[1]
    expected_fw = W / n_frames
    min_gap_w   = max(8, int(expected_fw * 0.03))   # real gaps are at least 3% of a frame wide
    is_bg       = np.all(alpha == 0, axis=0)

    # Find contiguous runs of fully-transparent columns
    gaps = []
    in_gap, gap_start = False, 0
    for x in range(W):
        if is_bg[x]:
            if not in_gap:
                gap_start = x
                in_gap = True
        else:
            if in_gap:
                gaps.append((gap_start, x))
                in_gap = False
    if in_gap:
        gaps.append((gap_start, W))

    # Discard leading/trailing outer edge gaps, and noise gaps below min width
    inner = [(s, e) for s, e in gaps if s > 0 and e < W and (e - s) >= min_gap_w]

    if len(inner) == n_frames - 1:
        # Clean gap detection — use centre of each gap as boundary
        boundaries = [0] + [(s + e) // 2 for s, e in inner] + [W]
        peaks = [(boundaries[i] + boundaries[i+1]) // 2 for i in range(n_frames)]
        return boundaries, peaks

    # Fallback: peak detection (for sheets where effects bridge gaps)
    density     = np.sum(alpha > 0, axis=0).astype(float)
    expected_fw = W / n_frames
    win         = max(15, int(expected_fw // 6))
    smoothed    = smooth(density, win)
    margin      = max(1, int(expected_fw * 0.10))
    min_dist    = int(expected_fw * 0.5)

    peaks = []
    for i in range(n_frames):
        lo = int(i * W / n_frames) + (margin if i > 0 else 0)
        hi = int((i + 1) * W / n_frames) - (margin if i < n_frames - 1 else 0)
        lo = max(0, lo); hi = min(W, hi)
        segment = smoothed[lo:hi]
        candidate = (lo + int(np.argmax(segment))) if len(segment) else int((i + 0.5) * W / n_frames)
        if peaks and (candidate - peaks[-1]) < min_dist:
            mid = int((i + 0.5) * W / n_frames)
            seg2 = smoothed[max(lo, mid):hi]
            if len(seg2):
                candidate = max(lo, mid) + int(np.argmax(seg2))
        peaks.append(candidate)

    boundaries = [0] + [(peaks[i] + peaks[i+1]) // 2 for i in range(n_frames-1)] + [W]
    return boundaries, peaks

def find_boundaries_4x2(clean_arr, n_per_row=4):
    """
    For 4×2 source grids: split at H//2, then find 4 peaks per row.
    Returns list of (row_start, row_end, [boundaries], [peaks]) per row.
    """
    H, W = clean_arr.shape[:2]
    mid  = H // 2
    rows = [(0, mid), (mid, H)]
    result = []
    for (r0, r1) in rows:
        row_arr   = clean_arr[r0:r1, :, :]
        boundaries, peaks = find_boundaries_1row(row_arr, n_per_row)
        result.append({'row_start': r0, 'row_end': r1,
                       'boundaries': boundaries, 'peaks': peaks})
    return result

def config_key(sheet):
    return f"{sheet['mob_id']}_{sheet['anim']}_{sheet['dir']}"

def config_path(sheet):
    return os.path.join(CONFIGS, config_key(sheet) + '.json')


# ── Analyze ────────────────────────────────────────────────────────────────
def analyze():
    os.makedirs(CONFIGS, exist_ok=True)
    for sheet in SHEETS:
        src = os.path.join(sheet['src_dir'], sheet['source'])
        if not os.path.exists(src):
            print(f'  MISSING: {src}'); continue

        arr      = np.array(Image.open(src).convert('RGBA'))
        gray_tol = sheet.get('bg_tol')
        clean    = remove_bg(arr, sheet['bg'], gray_tol=gray_tol)
        key      = config_key(sheet)
        cfg   = {k: sheet[k] for k in ('mob_id','anim','dir','source','layout',
                                        'n_frames','bg','target_h')}
        cfg['source_path'] = src

        if sheet.get('detect') == 'uniform' or cfg.get('detect') == 'uniform':
            # Uniform split — divide source width evenly by frame count
            n = sheet['n_frames']
            W = arr.shape[1]
            boundaries = [int(i * W / n) for i in range(n + 1)]
            peaks = [(boundaries[i] + boundaries[i+1]) // 2 for i in range(n)]
            cfg['boundaries'] = boundaries
            cfg['peaks'] = peaks
            widths = [boundaries[i+1]-boundaries[i] for i in range(n)]
            print(f'  {key}: uniform/{n} → widths={widths}')
        elif sheet['layout'] == '4x2':
            # Fixed grid — Margaret's source is exactly 4×2 cells, no peak detection needed
            H, W = arr.shape[:2]
            fw, fh = W // 4, H // 2
            rows = []
            for row_idx in range(2):
                r0, r1 = row_idx * fh, (row_idx + 1) * fh
                bounds = [col * fw for col in range(5)]  # 0, fw, 2fw, 3fw, W
                rows.append({'row_start': r0, 'row_end': r1,
                             'boundaries': bounds, 'peaks': [b + fw//2 for b in bounds[:-1]]})
            cfg['rows'] = rows
            print(f'  {key}: 4x2 fixed grid {fw}x{fh} per cell')
        else:
            n = sheet['n_frames']
            boundaries, peaks = find_boundaries_1row(clean, n)
            cfg['boundaries'] = boundaries
            cfg['peaks']      = peaks
            widths = [boundaries[i+1]-boundaries[i] for i in range(n)]
            print(f'  {key}: peaks={peaks}')
            print(f'    boundaries={boundaries}')
            print(f'    widths={widths}')

        # Write visual debug image: source with boundary lines overlaid
        debug = Image.fromarray(arr).convert('RGBA')
        draw  = ImageDraw.Draw(debug)
        if sheet['layout'] == '4x2':
            for row in rows:
                for b in row['boundaries'][1:-1]:
                    draw.line([(b, row['row_start']), (b, row['row_end'])],
                              fill=(255, 0, 0, 200), width=3)
                for p in row['peaks']:
                    draw.line([(p, row['row_start']), (p, row['row_end'])],
                              fill=(0, 255, 0, 200), width=2)
        else:
            H = arr.shape[0]
            for b in cfg['boundaries'][1:-1]:
                draw.line([(b, 0), (b, H)], fill=(255, 0, 0, 200), width=3)
            for p in cfg['peaks']:
                draw.line([(p, 0), (p, H)], fill=(0, 255, 0, 200), width=2)
        debug_path = os.path.join(CONFIGS, key + '_debug.png')
        debug.save(debug_path)
        print(f'    debug → {os.path.basename(debug_path)}')

        with open(config_path(sheet), 'w') as f:
            json.dump(cfg, f, indent=2)

    print(f'\nConfigs written to {CONFIGS}')
    print('Open *_debug.png files: RED=boundaries, GREEN=peaks.')
    print('Edit any boundaries that look wrong, then run: export')


# ── Export ─────────────────────────────────────────────────────────────────
def snap_alpha(arr):
    out = arr.copy()
    out[:, :, 3] = np.where(arr[:, :, 3] >= ALPHA_SNAP, 255, 0).astype(np.uint8)
    return out

def export_frame(frame_arr, target_h, out_path):
    """Scale frame to target_h, snap alpha, save as transparent PNG."""
    bbox_rows = np.any(frame_arr[:, :, 3] > 20, axis=1)
    bbox_cols = np.any(frame_arr[:, :, 3] > 20, axis=0)
    if not bbox_rows.any():
        return False
    r0, r1 = np.where(bbox_rows)[0][[0, -1]]
    c0, c1 = np.where(bbox_cols)[0][[0, -1]]
    char = frame_arr[r0:r1+1, c0:c1+1]

    orig_h = char.shape[0]
    orig_w = char.shape[1]
    new_h  = target_h
    new_w  = max(1, int(orig_w * target_h / orig_h + 0.5))

    resized = Image.fromarray(char).resize((new_w, new_h), Image.BICUBIC)
    final   = snap_alpha(np.array(resized))
    Image.fromarray(final).save(out_path, optimize=True)
    return True

def export():
    for sheet in SHEETS:
        cfg_file = config_path(sheet)
        if not os.path.exists(cfg_file):
            print(f'  NO CONFIG: {config_key(sheet)} — run analyze first'); continue

        with open(cfg_file) as f:
            cfg = json.load(f)

        src = cfg['source_path']
        if not os.path.exists(src):
            print(f'  MISSING SOURCE: {src}'); continue

        arr      = np.array(Image.open(src).convert('RGBA'))
        gray_tol = cfg.get('bg_tol')
        clean    = remove_bg(arr, cfg['bg'], gray_tol=gray_tol)
        mob_dir  = os.path.join(FRAMES_OUT, cfg['mob_id'])
        os.makedirs(mob_dir, exist_ok=True)
        target_h = cfg['target_h']
        key      = config_key(sheet)
        prefix   = f"{cfg['anim']}_{cfg['dir']}"
        count    = 0

        if cfg['layout'] == '4x2':
            frame_idx = 0
            for row in cfg['rows']:
                r0, r1  = row['row_start'], row['row_end']
                bounds  = row['boundaries']
                for i in range(len(bounds) - 1):
                    x0, x1 = bounds[i], bounds[i + 1]
                    frame   = clean[r0:r1, x0:x1, :]
                    out     = os.path.join(mob_dir, f'{prefix}_{frame_idx:03d}.png')
                    if export_frame(frame, target_h, out): count += 1
                    frame_idx += 1
        else:
            bounds = cfg['boundaries']
            for i in range(len(bounds) - 1):
                x0, x1 = bounds[i], bounds[i + 1]
                frame   = clean[:, x0:x1, :]
                out     = os.path.join(mob_dir, f'{prefix}_{i:03d}.png')
                if export_frame(frame, target_h, out): count += 1

        print(f'  {key}: {count} frames → {mob_dir}')

    print(f'\nFrames written to {FRAMES_OUT}')
    print('Drag each mob folder into TexturePacker → Phaser 3 format → publish.')


# ── Entry ──────────────────────────────────────────────────────────────────
if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if mode in ('analyze', 'all'):
        print('=== ANALYZE ===')
        analyze()
    if mode in ('export', 'all'):
        print('\n=== EXPORT ===')
        export()
