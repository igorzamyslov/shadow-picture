import sys, json, os, time
sys.path.insert(0, '/private/tmp/claude-501/s/623332395749/scratchpad/grill-proto')
from proto import *
OUT = '/private/tmp/claude-501/s/623332395749/scratchpad/grill-proto/'
LAMPS = {'blob': (198.5, 198.5), 'head': (216.5, 186.5), 'bird': (192.5, 240.5)}
def run(nm, rho, tag='', emit=(8, 4), save=True, **kw):
    raw = target(nm); rep = {}
    s = Solver(raw, rho, lamp=LAMPS[nm], report=rep, **kw).solve()
    dark = simulate(s.H, s.lx, s.ly, LZ, *emit, 32)
    m, Rsh = metrics(s, dark); rep.update(m)
    rep['kinds'] = {k: sum(p['kind'] == k for p in s.pieces) for k in ['rim', 'inner', 'stray']}
    if save:
        render(s, dark, raw, f'{OUT}{nm}_rho{int(rho*100)}{tag}.png',
               f'{nm}{tag} rho={rho} pieces={len(s.pieces)} err={m["err_mean"]}/{m["err_p95"]}mm cov={m["coverage"]} spill={m["spill"]}')
    keys = ['pieces', 'kinds', 'infeasible_bins', 'uncovered_bins', 'tallest', 'worst_h_over_w', 'err_mean', 'err_p95', 'bins_err_gt10', 'coverage', 'spill', 'iou', 'inner_leak', 'lit_holes_gt4mm2', 'lit_hole_area_mm2', 'strays', 'seam_bins', 'seam_bins_cov2']
    print(nm, rho, tag, json.dumps({k: rep.get(k) for k in keys}), flush=True)
    return s, dark, rep
if __name__ == '__main__':
    cfg = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {}
    tag = sys.argv[4] if len(sys.argv) > 4 else ''
    for nm in sys.argv[1].split(','):
        for rho in sys.argv[2].split(','):
            run(nm, float(rho), tag, **cfg)
