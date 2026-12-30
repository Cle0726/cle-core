# 临时量测：2.5.60 正式版启动时的安装文件核对要多久。用已发布的便携包，不改任何东西。
import os, sys, time, json

package = sys.argv[1]
sys.path.insert(0, sys.argv[2])
from package_integrity import PackageCheck

check = PackageCheck(package)
def timed(name, fn):
    started = time.monotonic()
    fn()
    print(f"INTEGRITY {name} {time.monotonic() - started:.1f}s", flush=True)

timed("load-manifest", check.load)
groups = {n: check._group(n) for n in (0, 1, 2)}
for n, keys in groups.items():
    print(f"INTEGRITY group{n} files={len(keys)} MB={sum(check.files[k][1] for k in keys) / 1e6:.0f}")
timed("quick(before gateway)", check.quick)
timed("kernel(gateway waits up to 20s)", check.kernel)
timed("rest(background)", check.rest)
timed("quick-again(hourly, warm)", check.quick)
timed("kernel-again(hourly, warm)", check.kernel)
