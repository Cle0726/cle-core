"""临时量测：同一个 2.5.60 安装包，改前/改后的启动代码轮流开，记各步时间。"""
import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path("sp-base").resolve()))
sys.path.insert(0, str(Path("sp-base/tools/windows-smoke").resolve()))
import smoke  # noqa: E402

package = smoke.find_exe("app").parent
work = Path("work").resolve()
sources = {"before": Path("sp-base"), "after": Path("sp-fix")}


def run(name, label):
    env = smoke.profile_env(work / name)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    logs = work / name / "local/SuperPinkie/logs"
    for old in ("launcher.log", "guard.log"):
        (logs / old).unlink(missing_ok=True)
    out = open(f"{name}-{label}.txt", "w", encoding="utf-8")
    started = time.monotonic()
    process = subprocess.Popen([sys.executable, str(Path("probe/tmp-probe/from_source.py").resolve()),
                                str(sources[name].resolve()), str(package / "_internal")],
                               env=env, stdout=out, stderr=subprocess.STDOUT)
    ready = None
    while time.monotonic() - started < 240:
        if smoke.http_ready():
            ready = round(time.monotonic() - started, 1)
            break
        if process.poll() is not None:
            break
        time.sleep(0.3)
    time.sleep(15)
    result = {"code": name, "run": label, "ready_s": ready, "exit": process.poll()}
    for file in ("launcher.log", "guard.log"):
        path = logs / file
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines() if path.exists() else []
        keep = [line[22:] for line in lines if "startup timing" in line or "package" in line or "blocked" in line or "failed" in line]
        result[file.split(".")[0]] = [line.replace("startup timing: ", "") for line in keep][:12]
    print("RESULT", json.dumps(result, ensure_ascii=False), flush=True)
    subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)], capture_output=True)
    smoke.kill_app(package)
    out.close()
    if ready is None:
        print(Path(f"{name}-{label}.txt").read_text(encoding="utf-8", errors="replace")[-3000:], flush=True)
    time.sleep(8)


for name in sources:
    run(name, "warmup")
for index in range(1, 5):
    for name in sources:
        run(name, str(index))
