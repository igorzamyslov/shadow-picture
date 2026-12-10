import sys, json, time
sys.path.insert(0, '/private/tmp/claude-501/s/623332395749/scratchpad/grill-proto')
from proto import *

OUT = '/private/tmp/claude-501/s/623332395749/scratchpad/grill-proto/'
names = sys.argv[1].split(',') if len(sys.argv) > 1 else ['blob', 'head', 'bird']
rhos = [float(x) for x in sys.argv[2].split(',')] if len(sys.argv) > 2 else [0.45, 0.55, 0.65]
import os; FIX = os.environ.get("FIX") == "1"; SUF = "_fix" if FIX else ""
seam = (sys.argv[3] != 'noseam') if len(sys.argv) > 3 else True
res = {}
for nm in names:
    raw = target(nm)
    lamp = None
    for rho in rhos:
        rep = {}
        t0 = time.time()
        s = Solver(raw, rho, lamp=lamp, report=rep, seam_pass=seam, rclamp=FIX, stray_fix=FIX).solve()
        lamp = (s.lx, s.ly)
        dark = simulate(s.H, s.lx, s.ly, LZ, 8, 4, 32)
        m, Rsh = metrics(s, dark)
        rep.update(m)
        rep['lamp'] = (round(s.lx, 1), round(s.ly, 1))
        rep['t'] = round(time.time() - t0, 1)
        rep['kinds'] = {k: sum(p['kind'] == k for p in s.pieces) for k in ['rim', 'inner', 'stray']}
        print(nm, rho, json.dumps(rep, default=str), flush=True)
        render(s, dark, raw, f'{OUT}{nm}_rho{int(rho*100)}{"" if seam else "_noseam"}{SUF}.png',
               f'{nm} rho={rho} pieces={len(s.pieces)} err={m["err_mean"]}/{m["err_p95"]}mm cov={m["coverage"]}')
        np.savez_compressed(f'{OUT}{nm}_rho{int(rho*100)}.npz', H=s.H, ID=s.ID, lx=s.lx, ly=s.ly)
