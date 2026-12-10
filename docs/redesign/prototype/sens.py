import sys, json
sys.path.insert(0, '/private/tmp/claude-501/s/623332395749/scratchpad/grill-proto')
from proto import *
from run2 import LAMPS
import os; CFG = dict(rclamp=True, stray_chips=True, straddle=True, merge_gap=10, maxratio=float(os.environ.get("MR", "0")))

def pen_width(s, dark):
    rs = np.arange(0, 566, 0.25); w = []
    for b in np.where(s.need)[0][::4]:
        t = (b + 0.5) * DTH; b1 = s.b1[b]
        X, Y = s.lx + np.cos(t) * rs, s.ly + np.sin(t) * rs
        inb = (X >= 0) & (X < W) & (Y >= 0) & (Y < W)
        sel = inb & (rs > b1 - 30) & (rs < b1 + 30)
        if sel.sum() < 200 or not inb[min(int((b1 + 30) / 0.25), len(rs) - 1)]:
            continue
        ix = (X[sel] / PX).astype(int); iy = (Y[sel] / PX).astype(int)
        d = dark[iy, ix]; r = rs[sel]
        if s.ID[iy, ix].max() >= 0 or d[0] < 0.9 or d[-1] > 0.1:
            continue
        r90 = r[np.where(d >= 0.9)[0][-1]]; r10 = r[np.where(d > 0.1)[0][-1]]
        w.append(r10 - r90)
    w = np.array(w)
    return round(float(np.median(w)), 1), round(float(np.percentile(w, 90)), 1)

mode = sys.argv[1]
for nm in sys.argv[2].split(','):
    raw = target(nm); rep = {}
    s = Solver(raw, 0.55, lamp=LAMPS[nm], report=rep, **CFG).solve()
    if mode == 'sens':
        d0 = simulate(s.H, s.lx, s.ly, LZ, 8, 4, 32); m0, R0 = metrics(s, d0)
        print(nm, 'base', m0['err_mean'], m0['err_p95'], 'pen10-90 median/p90', pen_width(s, d0))
        for lab, (dx, dy, dz) in {'Lz-2': (0, 0, -2), 'Lz+2': (0, 0, 2), 'x+2': (2, 0, 0), 'y+2': (0, 2, 0), 'xy-2': (-1.41, -1.41, 0)}.items():
            d = simulate(s.H, s.lx + dx, s.ly + dy, LZ + dz, 8, 4, 32); m, R = metrics(s, d)
            ok = ~np.isnan(R0) & ~np.isnan(R) & (np.abs(R0 - s.b1) < 5) & (R0 < 0.98 * np.nanmax(R0))
            D = R[ok] - R0[ok]
            sc = (R[ok] @ R0[ok]) / (R0[ok] @ R0[ok]); res = R[ok] - sc * R0[ok]
            print(nm, lab, 'move mean %.1f p95 %.1f | scale %.3f resid p95 %.1f | vs target err %.1f/%.1f cov %.3f' % (
                np.abs(D).mean(), np.percentile(np.abs(D), 95), sc, np.percentile(np.abs(res), 95), m['err_mean'], m['err_p95'], m['coverage']), flush=True)
    else:
        for lat, ax in [(0, 0), (2, 1), (4, 2), (4, 4), (8, 0), (8, 2), (8, 4), (8, 8), (12, 4), (12, 6), (16, 8)]:
            d = simulate(s.H, s.lx, s.ly, LZ, lat, ax, 1 if lat == 0 else 48); m, R = metrics(s, d)
            print(nm, 'emit', lat, ax, 'err %.1f/%.1f cov %.3f holes %d mm2 %d pen %s' % (m['err_mean'], m['err_p95'], m['coverage'], m['lit_holes_gt4mm2'], m['lit_hole_area_mm2'], pen_width(s, d)), flush=True)
