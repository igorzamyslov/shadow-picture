"""Throwaway prototype of spec v2 SCATTER pipeline. Units mm. y grows downward."""
import sys, json, math, time
import numpy as np
from scipy import ndimage as ndi
from PIL import Image, ImageDraw

W = 400.0
PX = 0.5
N = int(W / PX)
LZ = 40.0
GLASS_D = 45.0
NB = 720
DTH = 2 * np.pi / NB
HMIN = 1.5
GAP = 1.0
RKEEP = 15.0  # socket hole; glassClear handles the rest
yy, xx = np.mgrid[0:N, 0:N]
XC = (xx + 0.5) * PX
YC = (yy + 0.5) * PX


def poly_mask(pts, n=N, px=PX):
    im = Image.new('L', (n, n), 0)
    ImageDraw.Draw(im).polygon([(x / px, y / px) for x, y in pts], fill=1)
    return np.array(im, bool)


def ell(cx, cy, rx, ry, rot=0.0, k=120):
    t = np.linspace(0, 2 * np.pi, k, endpoint=False)
    x, y = rx * np.cos(t), ry * np.sin(t)
    c, s = math.cos(rot), math.sin(rot)
    return list(zip(cx + c * x - s * y, cy + s * x + c * y))


def tube(ctrl, w0, w1, k=60):
    """polygon around a quadratic bezier centreline with width tapering w0->w1"""
    p0, p1, p2 = [np.array(p, float) for p in ctrl]
    t = np.linspace(0, 1, k)[:, None]
    c = (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t ** 2 * p2
    d = 2 * (1 - t) * (p1 - p0) + 2 * t * (p2 - p1)
    nrm = np.stack([-d[:, 1], d[:, 0]], 1) / np.linalg.norm(d, axis=1, keepdims=True)
    w = (w0 + (w1 - w0) * t[:, 0])[:, None] / 2
    L = c + nrm * w
    R = c - nrm * w
    return [tuple(p) for p in np.vstack([L, R[::-1]])]


def target(name):
    if name == 'blob':
        t = np.linspace(0, 2 * np.pi, 360, endpoint=False)
        r = 120 * (1 + 0.12 * np.sin(3 * t + 1) + 0.08 * np.cos(5 * t))
        return poly_mask(list(zip(200 + r * np.cos(t), 200 + r * np.sin(t))))
    if name == 'head':  # facing left, neck off bottom edge
        m = poly_mask(ell(222, 165, 98, 108))
        m |= poly_mask([(140, 110), (128, 150), (122, 170), (98, 198), (100, 206), (122, 210),
                        (114, 222), (122, 230), (118, 240), (128, 262), (150, 270), (185, 268),
                        (190, 300), (200, 180)])
        m |= poly_mask([(175, 240), (270, 240), (275, 400), (168, 400)])
        m |= poly_mask(ell(300, 150, 30, 45))  # hair bun at back
        return m
    if name == 'bird':
        m = poly_mask(ell(200, 235, 38, 62, 0.15))
        m |= poly_mask(ell(205, 165, 22, 22))
        m |= poly_mask([(222, 158), (262, 170), (224, 176)])  # beak
        m |= poly_mask(tube([(185, 215), (110, 230), (25, 50)], 46, 7))  # left wing, swept & curved
        m |= poly_mask(tube([(220, 210), (330, 260), (375, 95)], 42, 6))  # right wing
        m |= poly_mask([(188, 280), (212, 280), (250, 375), (215, 340), (200, 385), (185, 340),
                        (148, 372)])  # forked tail
        return m
    raise ValueError(name)


def disk(rpx):
    r = int(math.ceil(rpx))
    y, x = np.mgrid[-r:r + 1, -r:r + 1]
    return x * x + y * y <= rpx * rpx


def profile(mask, lx, ly, nb=NB, rstep=0.25, px=PX):
    n = mask.shape[0]
    rmax = math.hypot(W, W)
    rs = np.arange(0, rmax, rstep)
    th = (np.arange(nb) + 0.5) * 2 * np.pi / nb
    X = lx + np.cos(th)[:, None] * rs[None]
    Y = ly + np.sin(th)[:, None] * rs[None]
    inb = (X >= 0) & (X < W) & (Y >= 0) & (Y < W)
    ix = np.clip((X / px).astype(int), 0, n - 1)
    iy = np.clip((Y / px).astype(int), 0, n - 1)
    d = mask[iy, ix] & inb
    runs = []
    for b in range(nb):
        row = d[b]
        e = np.diff(np.concatenate([[0], row.astype(np.int8), [0]]))
        st = np.where(e == 1)[0]
        en = np.where(e == -1)[0]
        rr = [(rs[s], rs[min(t, len(rs) - 1)]) for s, t in zip(st, en) if rs[min(t, len(rs) - 1)] - rs[s] >= 1.0]
        # edge clamp: run ending because ray left board -> b = edge (already, since inb False)
        runs.append(rr)
    return runs


def runs_arrays(runs, kmax=6):
    A = np.full((len(runs), kmax), np.nan)
    B = np.full((len(runs), kmax), np.nan)
    for i, rr in enumerate(runs):
        for k, (a, b) in enumerate(rr[:kmax]):
            A[i, k], B[i, k] = a, b
    return A, B


def lamp_place(mask, report):
    m1 = mask[::2, ::2]  # 1 mm
    edt = ndi.distance_transform_edt(m1)
    cand = np.argwhere(edt >= GLASS_D / 2 + 6)
    cand = cand[(cand[:, 0] % 6 == 0) & (cand[:, 1] % 6 == 0)]
    if len(cand) == 0:
        report['lamp'] = 'NO CANDIDATE'
        cand = np.argwhere(edt == edt.max())[:1]
    best = None
    for iy, ix in cand:
        lx, ly = ix + 0.5, iy + 0.5
        runs = profile(m1, lx, ly, nb=180, rstep=1.0, px=1.0)
        A, B = runs_arrays(runs)
        area = np.nansum((B ** 2 - A ** 2) / 2) * (2 * np.pi / 180)
        if not (A[:, 0] == 0).all():
            continue
        a1 = np.nansum(B[:, 0] ** 2 / 2) * (2 * np.pi / 180)
        frac = a1 / area
        later_bins = np.mean(~np.isnan(B[:, 1]))
        cv = np.std(B[:, 0]) / np.mean(B[:, 0])
        sc = frac - 0.3 * later_bins - 0.2 * cv
        if best is None or sc > best[0]:
            best = (sc, lx, ly, frac, later_bins, cv)
    report['lamp_score'] = dict(score=best[0], visible_frac=best[3], later_bins=best[4], cv_b1=best[5])
    return best[1], best[2]


class Solver:
    def __init__(self, raw, rho, seed=1, lz=LZ, lamp=None, emit=(8, 4), npieces=45, seam_pass=True,
                 report=None, rclamp=False, stray_fix=False, merge_gap=0.0, stray_chips=False, straddle=False, tight_first=False, maxratio=0.0, orient_rand=False, sticks=False):
        self.stray_chips = stray_chips
        self.straddle = straddle
        self.tight_first = tight_first
        self.maxratio = maxratio
        self.orient_rand = orient_rand
        self.sticks = sticks
        self.rclamp, self.stray_fix = rclamp, stray_fix
        self.rho, self.lz, self.rng = rho, lz, np.random.default_rng(seed)
        self.report = report if report is not None else {}
        lat, ax = emit
        m = 1 / rho
        pen = lat * (m - 1)
        rad = max(pen / 2, 1.5) / PX
        self.report['morph_radius_mm'] = rad * PX
        t = ndi.binary_closing(ndi.binary_opening(raw, disk(rad)), disk(rad))
        self.tgt0 = t
        self.lx, self.ly = lamp if lamp else lamp_place(t, self.report)
        self.runs = profile(t, self.lx, self.ly)
        if merge_gap > 0:
            mr = []
            for rr in self.runs:
                o = []
                for a, b in rr:
                    if o and a - o[-1][1] <= merge_gap:
                        o[-1] = (o[-1][0], b)
                    else:
                        o.append((a, b))
                mr.append(o)
            self.runs = mr
        self.A, self.B = runs_arrays(self.runs)
        dx, dy = XC - self.lx, YC - self.ly
        self.R = np.hypot(dx, dy)
        self.TH = np.mod(np.arctan2(dy, dx), 2 * np.pi)
        self.BIN = np.minimum((self.TH / DTH).astype(int), NB - 1)
        Ap, Bp = self.A[self.BIN], self.B[self.BIN]
        inrun = (self.R[..., None] >= Ap) & (self.R[..., None] < Bp)
        self.K = np.where(inrun.any(-1), inrun.argmax(-1) + 1, 0)
        bk = np.take_along_axis(Bp, np.maximum(self.K - 1, 0)[..., None], -1)[..., 0]
        self.bk = np.where(self.K > 0, bk, np.nan)
        self.cone = np.where(self.K > 0, lz * (1 - self.R / np.where(self.K > 0, bk, 1)), 0.0)
        rg = GLASS_D / 2 + 6
        self.gclear = np.where(self.R < rg, lz - np.sqrt(np.maximum(rg ** 2 - self.R ** 2, 0)), np.inf)
        self.b1 = self.B[:, 0]
        self.need = ~np.isnan(self.b1)
        self.zone_out = rho * self.b1 * 1.15
        self.blocked = np.zeros((N, N), bool)
        self.H = np.zeros((N, N))
        self.ID = np.full((N, N), -1)
        self.pieces = []
        self.cov = np.zeros(NB, int)
        self.infeasible = np.zeros(NB, bool)
        self.npieces = npieces
        self.seam_pass = seam_pass

    # ---- chips
    def chip(self, cx, cy, ang, L, w=None):
        a = self.rng.uniform(1.5, 3.0)
        w = max(L / a, 4.5) if w is None else w
        top = L * self.rng.uniform(0.55, 1.0)
        off = self.rng.uniform(-(L - top) / 2, (L - top) / 2)
        pts = [(-L / 2, -w / 2), (L / 2, -w / 2), (off + top / 2, w / 2), (off - top / 2, w / 2)]
        if self.rng.random() < 0.35:  # cut a corner -> pentagon
            c = self.rng.uniform(0.2, 0.4)
            p0, p1, p2 = np.array(pts[1]), np.array(pts[2]), np.array(pts[0])
            pts = [pts[0], tuple(p0 + (p2 - p0) * c), tuple(p0 + (p1 - p0) * c), pts[2], pts[3]]
        c, s = math.cos(ang), math.sin(ang)
        out = []
        for x, y in pts:
            x += self.rng.uniform(-1.5, 1.5)
            y += self.rng.uniform(-1.5, 1.5)
            out.append((cx + c * x - s * y, cy + s * x + c * y))
        return out

    def size(self, scale=1.0):
        return float(np.clip(25 * math.exp(self.rng.normal(0, 0.3)), 12, 45)) * scale

    def eval_piece(self, pts, kind, plane=None, allow_k=(1,)):
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        x0, x1 = int(max(min(xs) / PX - 3, 0)), int(min(max(xs) / PX + 4, N))
        y0, y1 = int(max(min(ys) / PX - 3, 0)), int(min(max(ys) / PX + 4, N))
        if x1 - x0 < 3 or y1 - y0 < 3:
            self.why = 1; return None
        im = Image.new('L', (x1 - x0, y1 - y0), 0)
        ImageDraw.Draw(im).polygon([(x / PX - x0, y / PX - y0) for x, y in pts], fill=1)
        m = np.array(im, bool)
        if m.sum() * PX * PX < 25:
            self.why = 2; return None
        if min(xs) < 0 or min(ys) < 0 or max(xs) >= W or max(ys) >= W:
            self.why = 3; return None
        sl = (slice(y0, y1), slice(x0, x1))
        if (self.blocked[sl] & m).any():
            self.why = 4; return None
        if (self.R[sl][m] < RKEEP).any():
            self.why = 5; return None
        if kind == 'rim' and self.maxratio and self.R[sl][m].max() / max(self.R[sl][m].min(), 1) > self.maxratio:
            self.why = 10; return None
        K = self.K[sl][m]
        if not (np.isin(K, allow_k).all() if not self.straddle else (K > 0).all()):
            self.why = 6; return None
        cone = self.cone[sl]
        if (cone[m] < HMIN).any():
            self.why = 7; return None
        edt = ndi.distance_transform_edt(np.pad(m, 1))[1:-1, 1:-1]
        if edt.max() * PX < 2.0:
            self.why = 8; return None
        h = np.minimum(cone, self.gclear[sl])
        if plane is not None:
            h = np.minimum(h, plane(XC[sl], YC[sl]))
        h = np.maximum(h, HMIN)
        hm = h[m].max()
        mw = min_width(pts)
        if hm > self.lz - 8 or hm > 3 * mw:
            self.why = 9; return None
        inset = ndi.binary_erosion(m, iterations=1)
        exact = inset & (np.abs(h - cone) < 1e-6) & (self.K[sl] == allow_k[0])
        bins = np.unique(self.BIN[sl][exact])
        return dict(pts=pts, sl=sl, m=m, h=np.where(m, h, 0), bins=bins, kind=kind, hmax=hm, minw=mw,
                    area=m.sum() * PX * PX)

    def place(self, p):
        p['id'] = len(self.pieces)
        self.pieces.append(p)
        sl, m = p['sl'], p['m']
        self.H[sl] = np.where(m, p['h'], self.H[sl])
        self.ID[sl][m] = p['id']
        g = int(math.ceil(GAP / PX)) + 1
        y0, x0 = max(sl[0].start - g, 0), max(sl[1].start - g, 0)
        mm = np.zeros((N, N), bool)
        mm[sl][m] = True
        sl2 = (slice(y0, min(sl[0].stop + g, N)), slice(x0, min(sl[1].stop + g, N)))
        self.blocked[sl2] |= ndi.binary_dilation(mm[sl2], disk(GAP / PX + 0.01))
        self.cov[p['bins']] += 1

    def rim_candidates(self, th, scale, rfac=None):
        out = []
        b = np.searchsorted
        for _ in range(16):
            t = th + self.rng.normal(0, 1.5 * DTH)
            bi = int(np.mod(t, 2 * np.pi) / DTH) % NB
            if np.isnan(self.b1[bi]):
                continue
            rf = rfac if rfac is not None else self.rng.uniform(0.85, 1.15)
            rc = self.rho * self.b1[bi] * rf
            if self.rclamp:
                rc = min(max(rc, RKEEP + 12 + self.rng.uniform(0, 6)), self.b1[bi] - 6)
            cx, cy = self.lx + rc * math.cos(t), self.ly + rc * math.sin(t)
            ang = t + math.pi / 2 + self.rng.uniform(-math.pi / 6, math.pi / 6) * (3 if self.orient_rand else 1)
            if self.sticks and scale < 1 and self.rng.random() < 0.5:
                ang = t + self.rng.uniform(-0.15, 0.15)
                p = self.eval_piece(self.chip(cx, cy, ang, self.rng.uniform(12, 24), w=self.rng.uniform(4.5, 6.5)), 'rim')
            else:
                p = self.eval_piece(self.chip(cx, cy, ang, self.size(scale)), 'rim')
            if p is not None:
                out.append(p)
        return out

    def rim_cover(self):
        passes = 0
        while passes < 720 + 200:
            passes += 1
            unc = self.need & (self.cov == 0) & ~self.infeasible
            if not unc.any():
                break
            if self.tight_first:
                lab, n = ndi.label(unc)
                bi = int(np.nanargmin(np.where(unc, self.b1, np.nan)))
                idx = np.where(lab == lab[bi])[0]
                s0, ln = idx[0], len(idx)
            else:
                s0, ln = widest_span(unc)
            thc = (s0 + ln / 2) * DTH
            best = None
            for scale in [1, 0.8, 0.64, 0.51]:
                for p in self.rim_candidates(thc, scale):
                    nb = np.isin(p['bins'], np.where(unc)[0]).sum()
                    if nb > 0 and (best is None or nb > best[0]):
                        best = (nb, p)
                if best:
                    break
            if not best:
                for rf in [0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.3]:
                    for p in self.rim_candidates(thc, 0.51, rf):
                        nb = np.isin(p['bins'], np.where(unc)[0]).sum()
                        if nb > 0 and (best is None or nb > best[0]):
                            best = (nb, p)
            if best:
                self.place(best[1])
            else:
                self.infeasible[int(s0 + ln // 2) % NB] = True
        self.report['rim_passes'] = passes

    def seams(self, maxp=55):
        # seam bins: coverage==1 bins at the angular edge of their only covering chip
        owner = {}
        for p in self.pieces:
            for b in p['bins']:
                owner.setdefault(b, []).append(p['id'])
        seam = np.zeros(NB, bool)
        for b in range(NB):
            if self.cov[b] == 1:
                for nb_ in ((b - 1) % NB, (b + 1) % NB):
                    if self.need[nb_] and owner.get(nb_, [None])[0] != owner[b][0]:
                        seam[b] = seam[nb_] = True
        added = 0
        idx = np.where(seam)[0]
        tried = set()
        for b in idx:
            if len(self.pieces) >= maxp or self.cov[b] >= 2 or b in tried:
                continue
            tried.add(b)
            best = None
            for rf in [0.7, 1.3, 0.8, 1.2]:
                for p in self.rim_candidates(b * DTH, 0.8, rf):
                    nb = np.isin(p['bins'], np.where(seam & (self.cov < 2))[0]).sum()
                    if nb > 0 and (best is None or nb > best[0]):
                        best = (nb, p)
                if best:
                    break
            if best:
                self.place(best[1])
                added += 1
        self.report['seam_bins'] = int(seam.sum())
        self.report['seam_bins_cov2'] = int((seam & (self.cov >= 2)).sum())
        self.report['seam_pieces'] = added

    def inner(self):
        tries = 0
        n_in_core = sum(1 for p in self.pieces if p['kind'] == 'inner_core')
        while len(self.pieces) < self.npieces and tries < 600:
            tries += 1
            bi = self.rng.choice(np.where(self.need)[0])
            core = self.rng.random() < 0.3
            rmax = self.rho * self.b1[bi] * (0.5 if core else 0.95)
            rmin = RKEEP + 4 if core else max(RKEEP + 4, 0.5 * self.rho * self.b1[bi])
            if rmax <= rmin:
                continue
            rc = self.rng.uniform(rmin, rmax)
            t = (bi + 0.5) * DTH
            cx, cy = self.lx + rc * math.cos(t), self.ly + rc * math.sin(t)
            h0 = self.rng.uniform(4, 12)
            ta = math.radians(self.rng.uniform(0, 15))
            tp = self.rng.uniform(0, 2 * math.pi)
            gx, gy = math.tan(ta) * math.cos(tp), math.tan(ta) * math.sin(tp)
            plane = lambda X, Y, cx=cx, cy=cy, h0=h0, gx=gx, gy=gy: h0 + gx * (X - cx) + gy * (Y - cy)
            p = self.eval_piece(self.chip(cx, cy, self.rng.uniform(0, math.pi), self.size(0.8)),
                                'inner', plane=plane, allow_k=(1,))
            if p is not None:
                self.place(p)

    def strays(self, budget_mm2=700):
        dropped, made = [], 0
        for k in range(1, self.A.shape[1]):
            has = ~np.isnan(self.A[:, k])
            if self.stray_fix:
                has &= (self.B[:, k] - self.A[:, k]) >= 6
            if not has.any():
                continue
            lab, n = ndi.label(has)
            if has[0] and has[-1]:
                lab[lab == lab[-1]] = lab[0]
            for c in np.unique(lab[lab > 0]):
                bins = np.where(lab == c)[0]
                bins = bins[np.argsort(np.mod(bins - bins[0] + NB // 2, NB))] if len(bins) > 1 else bins
                a, b = self.A[bins, k], self.B[bins, k]
                hin = self.lz * (1 - a / b)
                t = np.clip(np.maximum(hin / 3 + 0.5, 4.5), 0, (b - a) - 2.5)
                th = (bins + 0.5) * DTH
                arc = np.sum(a * DTH)
                area = arc * np.mean(t)
                if area > budget_mm2 or (t < 4).any():
                    dropped.append(dict(run=k + 1, bins=int(len(bins)), area=round(float(area)),
                                        why='budget' if area > budget_mm2 else 'too thin'))
                    continue
                # split into chunks <= 45mm of arc
                chunks, cur, acc = [], [], 0
                for i in range(len(bins)):
                    cur.append(i)
                    acc += a[i] * DTH
                    if acc > 40 or (i + 1 < len(bins) and (abs(a[i + 1] - a[i]) > 2.5 or bins[(i + 1)] != (bins[i] + 1) % NB)):
                        chunks.append(cur); cur, acc = [], 0
                if cur:
                    chunks.append(cur)
                for ch in chunks:
                    ch = np.array(ch)
                    i0, i1 = ch[0], ch[-1]
                    tt0, tt1 = th[i0] - DTH * 0.45, th[i1] + DTH * 0.45
                    inner = [(self.lx + (a[i] + 1.0) * math.cos(th[i]), self.ly + (a[i] + 1.0) * math.sin(th[i])) for i in ch]
                    outer = [(self.lx + (a[i] + t[i]) * math.cos(th[i]), self.ly + (a[i] + t[i]) * math.sin(th[i])) for i in ch[::-1]]
                    pts = inner + outer
                    if len(ch) == 1:
                        i = ch[0]
                        pts = [(self.lx + rr * math.cos(tt), self.ly + rr * math.sin(tt)) for rr, tt in
                               [(a[i] + 1.0, tt0), (a[i] + 1.0, tt1), (a[i] + t[i], tt1), (a[i] + t[i], tt0)]]
                    p = self.eval_piece(pts, 'stray', allow_k=(k + 1,))
                    if p is None:
                        dropped.append(dict(run=k + 1, bins=len(ch), why='rule%d' % self.why))
                    else:
                        self.place(p); made += 1
        self.report['strays'] = made
        self.report['dropped'] = dropped

    def solve(self):
        t0 = time.time()
        self.rim_cover()
        nrim = len(self.pieces)
        if self.seam_pass:
            self.seams()
        self.inner()
        if self.stray_chips:
            self.strays2()
        else:
            self.strays()
        self.report.update(rim=nrim, pieces=len(self.pieces), infeasible_bins=int(self.infeasible.sum()),
                           need_bins=int(self.need.sum()), uncovered_bins=int((self.need & (self.cov == 0)).sum()),
                           tallest=round(float(self.H.max()), 1),
                           worst_h_over_w=round(max(p['hmax'] / p['minw'] for p in self.pieces), 2),
                           solve_s=round(time.time() - t0, 1))
        return self


def _strays2(self):
    made, dropped = 0, []
    for k in range(1, self.A.shape[1]):
        has = ~np.isnan(self.A[:, k]) & ((self.B[:, k] - self.A[:, k]) >= 4)
        cov = np.zeros(NB, int)
        fails = np.zeros(NB, bool)
        for _ in range(400):
            unc = has & (cov == 0) & ~fails
            if not unc.any():
                break
            s0, ln = widest_span(unc)
            bi = int(s0 + ln // 2) % NB
            best = None
            for scale in [0.8, 0.6, 0.45]:
                for _ in range(24):
                    t = (bi + 0.5 + self.rng.normal(0, 1)) * DTH
                    bj = int(np.mod(t, 2 * np.pi) / DTH) % NB
                    if np.isnan(self.A[bj, k]):
                        continue
                    a, b = self.A[bj, k], self.B[bj, k]
                    L = self.size(scale)
                    rc = a + self.rng.uniform(0.25, 0.6) * min(L, b - a)
                    cx, cy = self.lx + rc * math.cos(t), self.ly + rc * math.sin(t)
                    ang = t + self.rng.uniform(-math.pi / 2, math.pi / 2)
                    p = self.eval_piece(self.chip(cx, cy, ang, L), 'stray', allow_k=(k + 1,))
                    if p is None:
                        continue
                    nb = np.isin(p['bins'], np.where(unc)[0]).sum()
                    if nb and (best is None or nb > best[0]):
                        best = (nb, p)
                if best:
                    break
            if best:
                self.place(best[1]); cov[best[1]['bins']] += 1; made += 1
            else:
                fails[bi] = True
        if has.any():
            dropped.append(dict(run=k + 1, bins=int(has.sum()), uncovered=int((has & (cov == 0)).sum())))
    self.report['strays'] = made
    self.report['dropped'] = dropped


Solver.strays2 = _strays2


def min_width(pts):
    P = np.array(pts)
    best = 1e9
    for i in range(len(P)):
        a, b = P[i], P[(i + 1) % len(P)]
        d = b - a
        n = np.array([-d[1], d[0]]) / (np.linalg.norm(d) + 1e-9)
        best = min(best, np.abs((P - a) @ n).max())
    return best


def widest_span(mask):
    n = len(mask)
    if mask.all():
        return 0, n
    start = int(np.argmin(mask))  # a False index
    best, cur, cs = (0, 0), 0, None
    for i in range(1, n + 1):
        j = (start + i) % n
        if mask[j]:
            if cur == 0:
                cs = j
            cur += 1
            if cur > best[1]:
                best = (cs, cur)
        else:
            cur = 0
    return best


# ---------------- simulator
def ellipsoid_samples(lat, ax, n=32, seed=7):
    rng = np.random.default_rng(seed)
    out = []
    while len(out) < n:
        p = rng.uniform(-1, 1, 3)
        if p @ p <= 1:
            out.append(p)
    out = np.array(out)
    if lat == 0 and ax == 0:
        return np.zeros((1, 3))
    return out * np.array([lat / 2, lat / 2, ax / 2])


def simulate(H, lx, ly, lz, lat=8, ax=4, n=32):
    NT, rstep = 2880, 0.5
    rmax = math.hypot(W, W)
    rs = np.arange(0, rmax, rstep)
    th = np.arange(NT) * 2 * np.pi / NT
    dark = np.zeros((N, N))
    S = ellipsoid_samples(lat, ax, n)
    for sx, sy, sz in S:
        ox, oy, oz = lx + sx, ly + sy, lz + sz
        X = ox + np.cos(th)[:, None] * rs[None]
        Y = oy + np.sin(th)[:, None] * rs[None]
        ix = np.clip((X / PX).astype(int), 0, N - 1)
        iy = np.clip((Y / PX).astype(int), 0, N - 1)
        inb = (X >= 0) & (X < W) & (Y >= 0) & (Y < W)
        h = np.where(inb, H[iy, ix], 0)
        with np.errstate(divide='ignore'):
            reach = np.where(h > 0, np.where(h < oz, rs[None] * oz / np.maximum(oz - h, 1e-9), 1e9), 0)
        rm = np.maximum.accumulate(reach, axis=1)
        prev = np.concatenate([np.zeros((NT, 1)), rm[:, :-1]], 1)
        d = prev >= rs[None]
        dx, dy = XC - ox, YC - oy
        ti = np.round(np.mod(np.arctan2(dy, dx), 2 * np.pi) / (2 * np.pi / NT)).astype(int) % NT
        ri = np.minimum(np.round(np.hypot(dx, dy) / rstep).astype(int), len(rs) - 1)
        dark += d[ti, ri]
    return dark / len(S)


# ---------------- metrics
def metrics(s, dark):
    foot = s.ID >= 0
    T = s.K == 1
    Tall = s.K > 0
    lit = dark < 0.5
    zone = s.R <= s.zone_out[s.BIN].clip(0) if True else None
    zone = np.where(np.isnan(s.zone_out[s.BIN]), False, s.R <= np.nan_to_num(s.zone_out[s.BIN]))
    outz = ~zone & ~foot
    D = dark >= 0.5
    cov = (D & Tall & outz).sum() / max((Tall & outz).sum(), 1)
    spill = (D & ~Tall & ~foot).sum() / max((Tall & outz).sum(), 1)
    iou = (D & Tall & outz).sum() / max(((D | Tall) & outz).sum(), 1)
    leak = (lit & Tall & zone & ~foot).sum() / max((Tall & zone & ~foot).sum(), 1)
    # outline error along lamp rays
    rs = np.arange(0, 566, 0.5)
    errs, Rsh = [], np.full(NB, np.nan)
    for b in np.where(s.need)[0]:
        t = (b + 0.5) * DTH
        X, Y = s.lx + np.cos(t) * rs, s.ly + np.sin(t) * rs
        inb = (X >= 0) & (X < W) & (Y >= 0) & (Y < W)
        ix = np.clip((X / PX).astype(int), 0, N - 1)
        iy = np.clip((Y / PX).astype(int), 0, N - 1)
        dk = np.where(inb, dark[iy, ix], -1)
        fp = np.where(inb, s.ID[iy, ix] >= 0, False)
        b1 = s.b1[b]
        inside = np.where(fp & (rs < b1))[0]
        r_out = rs[inside[-1]] if len(inside) else 0.0
        i = int((r_out + 1.0) / 0.5)
        if i >= len(rs) or not inb[i] or (dk[i] < 0.5 and not fp[i]):
            R = r_out
        else:
            while i + 1 < len(rs) and inb[i + 1] and (dk[i + 1] >= 0.5 or fp[i + 1]):
                i += 1
            R = rs[i]
        Rsh[b] = R
        errs.append(abs(R - b1))
    errs = np.array(errs)
    lab, nholes = ndi.label(lit & Tall & outz)
    sizes = ndi.sum(np.ones_like(lab), lab, range(1, nholes + 1)) * PX * PX if nholes else np.array([0])
    big = int((sizes > 4).sum())
    return dict(err_mean=round(float(errs.mean()), 1), err_p95=round(float(np.percentile(errs, 95)), 1),
                bins_err_gt10=int((errs > 10).sum()), coverage=round(float(cov), 3), spill=round(float(spill), 3),
                iou=round(float(iou), 3), inner_leak=round(float(leak), 2), lit_holes_gt4mm2=big,
                lit_hole_area_mm2=round(float(sizes[sizes > 4].sum()), 0)), Rsh


def render(s, dark, raw, path, title=''):
    from PIL import ImageFont
    sc = 0.5  # output px per board px
    n = int(N * sc)
    tgt = Image.fromarray(np.where(raw, 40, 235).astype(np.uint8)).convert('RGB')
    # lit board: falloff + ambient
    rr2 = (XC - s.lx) ** 2 + (YC - s.ly) ** 2
    fall = (s.lz ** 2 / (s.lz ** 2 + rr2)) ** 0.6
    fall = fall / fall.max()
    b = 0.12 + 0.88 * (1 - dark) * np.clip(fall * 3, 0, 1)
    img = np.stack([b * 255, b * 205, b * 140], -1)
    foot = s.ID >= 0
    hn = s.H / max(s.H.max(), 1)
    img[foot] = np.stack([150 + 100 * hn[foot], 130 + 90 * hn[foot], 60 + 40 * hn[foot]], -1)
    edge = s.tgt0 ^ ndi.binary_erosion(s.tgt0, iterations=2)
    img[edge] = [255, 0, 0]
    lit = Image.fromarray(img.clip(0, 255).astype(np.uint8))
    d = ImageDraw.Draw(lit)
    for p in s.pieces:
        d.polygon([(x / PX, y / PX) for x, y in p['pts']], outline=(0, 90, 255) if p['kind'] == 'rim' else
                  (0, 200, 0) if p['kind'] == 'inner' else (255, 0, 255))
    d.ellipse([(s.lx - GLASS_D / 2) / PX, (s.ly - GLASS_D / 2) / PX, (s.lx + GLASS_D / 2) / PX,
               (s.ly + GLASS_D / 2) / PX], outline=(200, 200, 200))
    pc = np.full((N, N, 3), 245, np.uint8)
    cm = (np.array([[0, 0, 255], [0, 255, 255], [255, 255, 0], [255, 0, 0]]))
    hv = np.clip(s.H / 30, 0, 1) * 3
    i0 = np.floor(hv).astype(int).clip(0, 2)
    f = (hv - i0)[..., None]
    col = cm[i0] * (1 - f) + cm[i0 + 1] * f
    pc[foot] = col[foot].astype(np.uint8)
    pcI = Image.fromarray(pc)
    d2 = ImageDraw.Draw(pcI)
    for p in s.pieces:
        d2.polygon([(x / PX, y / PX) for x, y in p['pts']], outline=(0, 0, 0))
    d2.ellipse([(s.lx - GLASS_D / 2) / PX, (s.ly - GLASS_D / 2) / PX, (s.lx + GLASS_D / 2) / PX,
                (s.ly + GLASS_D / 2) / PX], outline=(120, 120, 120))
    out = Image.new('RGB', (3 * n + 20, n + 24), (255, 255, 255))
    for i, im in enumerate([tgt, lit, pcI]):
        out.paste(im.resize((n, n), Image.LANCZOS), (i * (n + 10), 24))
    ImageDraw.Draw(out).text((4, 4), title + '   [pieces: H colour blue=0 .. red=30mm]', fill=(0, 0, 0))
    out.save(path)


if __name__ == '__main__':
    pass
