"""临时量测：真装好的碧琪（2.5.59 / 2.5.60）在 Windows 上打开要多久、长对话多久出来。

只在 GitHub 的 Windows 测试机上跑，用隔离的空白用户目录，不配任何模型密钥。
复用 super-pinkie 的 tools/windows-smoke/smoke.py 里启动和清理进程的办法。
用法：python real_app.py <2.5.59 解压目录> <2.5.60 解压目录> <工作目录>
"""

import json
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path("sp").resolve()))
sys.path.insert(0, str(Path("sp/tools/windows-smoke").resolve()))
import smoke  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

LONG_KEY = "agent:main:dashboard:perf0001"
TURNS = 150
OTHERS = 40


def say(*parts):
    print(*parts, flush=True)


def iso(moment):
    return moment.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def transcript(path, session_id, turns, bulk):
    start = datetime.now(timezone.utc) - timedelta(minutes=turns + 5)
    lines = [{"type": "session", "version": 3, "id": session_id, "timestamp": iso(start), "cwd": str(path.parent)}]
    parent = None

    def add(message, moment):
        nonlocal parent
        entry_id = uuid.uuid4().hex[:8]
        message = {**message, "timestamp": int(moment.timestamp() * 1000)}
        lines.append({"type": "message", "id": entry_id, "parentId": parent, "timestamp": iso(moment), "message": message})
        parent = entry_id

    usage = {"input": 1000, "output": 200, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 1200,
             "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
    model = {"api": "openai-completions", "provider": "perf", "model": "perf-model", "usage": usage}
    for i in range(1, turns + 1):
        at = start + timedelta(minutes=i)
        add({"role": "user", "content": [{"type": "text", "text": f"第 {i} 轮：帮我看看这个模块还有什么问题，顺手整理一下。"}]}, at)
        add({"role": "assistant", "stopReason": "toolUse", **model, "content": [
            {"type": "thinking", "thinking": f"先看第 {i} 个模块的入口，再跑一遍检查。"},
            {"type": "text", "text": "我先读一下代码。"},
            {"type": "toolCall", "id": f"call_{i}", "name": "read", "arguments": {"path": f"src/module-{i}.mjs"}},
        ]}, at + timedelta(seconds=1))
        body = "\n".join(f'export const value{n} = compute({n}, "module-{i}");' for n in range(bulk))
        add({"role": "toolResult", "toolCallId": f"call_{i}", "toolName": "read", "isError": False,
             "content": [{"type": "text", "text": body}]}, at + timedelta(seconds=2))
        add({"role": "assistant", "stopReason": "stop", **model, "content": [{"type": "text", "text":
             f"第 {i} 轮看完了。\n\n## 结论\n\n- 入口没有问题\n- 有两处重复计算\n\n```js\nfunction total(list) {{\n  return list.reduce((sum, item) => sum + item.value, 0);\n}}\n```\n\n下一步可以把重复计算挪到一个地方。"}]},
            at + timedelta(seconds=3))
    path.write_text("".join(json.dumps(line, ensure_ascii=False) + "\n" for line in lines), encoding="utf-8")
    return path.stat().st_size


def seed(profile):
    sessions = profile / "home/.openclaw/agents/main/sessions"
    sessions.mkdir(parents=True, exist_ok=True)
    store_path = sessions / "sessions.json"
    store = json.loads(store_path.read_text(encoding="utf-8")) if store_path.exists() else {}
    now = int(time.time() * 1000)
    total = 0
    for index in range(OTHERS + 1):
        key = LONG_KEY if index == 0 else f"agent:main:dashboard:other{index:04d}"
        session_id = str(uuid.uuid4())
        path = sessions / f"{session_id}.jsonl"
        size = transcript(path, session_id, TURNS if index == 0 else 12, 60 if index == 0 else 30)
        total += size
        label = "长对话" if index == 0 else f"别的对话 {index}"
        store[key] = {"sessionId": session_id, "sessionFile": str(path), "updatedAt": now - index * 60_000,
                      "label": label, "displayName": label}
    store_path.write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
    say("SEEDED", json.dumps({"sessions": OTHERS + 1, "megabytes": round(total / 1e6, 1)}))


def launch(exe, env):
    started = time.monotonic()
    process = subprocess.Popen([str(exe)], env=env, cwd=str(exe.parent))
    while time.monotonic() - started < 420:
        if smoke.http_ready():
            return process, started, round(time.monotonic() - started, 1)
        if process.poll() is not None:
            raise RuntimeError(f"exe exited with {process.returncode}")
        time.sleep(0.3)
    raise RuntimeError("gateway not ready in 420s")


def app_page(playwright, env, deadline=180):
    started = time.monotonic()
    browser = None
    while time.monotonic() - started < deadline:
        try:
            browser = browser or playwright.chromium.connect_over_cdp(env["PINKIE_SMOKE_WEBVIEW_CDP"], timeout=5000)
            for context in browser.contexts:
                for page in context.pages:
                    if page.url.startswith(smoke.GATEWAY):
                        return browser, page
        except Exception:
            browser = None
        time.sleep(0.3)
    raise RuntimeError("app window never showed the chat page")


def wait_js(page, script, seconds, arg=None):
    started = time.monotonic()
    while time.monotonic() - started < seconds:
        try:
            if page.evaluate(script, arg):
                return True
        except Exception:
            pass
        time.sleep(0.2)
    return False


RPC = """async ([method, params]) => {
  const at = performance.now();
  try {
    const res = await window.__laolaoSidebar.gwRequest(method, params, 90000);
    return {ms: Math.round(performance.now() - at), bytes: JSON.stringify(res || {}).length,
            count: (res && (res.messages || res.sessions) || []).length};
  } catch (error) { return {ms: Math.round(performance.now() - at), error: String(error && error.message || error)}; }
}"""


def measure(playwright, label, run, exe, env):
    process, started, ready = launch(exe, env)
    since = lambda: round(time.monotonic() - started, 1)  # noqa: E731
    result = {"label": label, "run": run, "gateway_ready_s": ready}
    try:
        browser, page = app_page(playwright, env)
        result["page_s"] = since()
        if wait_js(page, "() => !!window.__laolaoSidebar && !!document.querySelector('.laolao-mode-switcher')", 180):
            result["shell_s"] = since()
        row = f"#laolao-session-manager [data-session-key='{LONG_KEY}']"
        if wait_js(page, "(s) => !!document.querySelector(s)", 180, row):
            result["list_s"] = since()
            auto = page.evaluate("() => document.querySelectorAll('.chat-thread .chat-group').length")
            clicked = time.monotonic()
            if not auto:
                page.evaluate("(s) => document.querySelector(s).click()", row)
            if wait_js(page, "() => document.querySelectorAll('.chat-thread .chat-group').length > 0", 180):
                result["history_s"] = since()
                result["click_to_history_s"] = round(time.monotonic() - clicked, 1)
                result["auto_shown"] = bool(auto)
        result["state"] = page.evaluate("""() => ({
          groups: document.querySelectorAll('.chat-thread .chat-group').length,
          rows: document.querySelectorAll('#laolao-session-manager [data-session-key]').length,
          text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 200)})""")
        time.sleep(8)
        for name, method, params in (
            ("history100", "chat.history", {"sessionKey": LONG_KEY, "limit": 100}),
            ("history128", "chat.history", {"sessionKey": LONG_KEY, "limit": 128, "offset": 128}),
            ("sessions", "sessions.list", {"limit": 1000}),
        ):
            result[name] = [page.evaluate(RPC, [method, params]) for _ in range(3)]
        try:
            browser.close()
        except Exception:
            pass
    except Exception as error:
        result["error"] = repr(error)[:300]
    finally:
        say("APP", json.dumps(result, ensure_ascii=False))
        smoke.kill_app(exe.parent)
        try:
            process.wait(timeout=30)
        except Exception:
            pass
        time.sleep(5)


def first_start(playwright, label, exe, env):
    process, started, ready = launch(exe, env)
    say("FIRST", json.dumps({"label": label, "gateway_ready_s": ready}))
    try:
        browser, page = app_page(playwright, env)
        wait_js(page, "() => !!document.querySelector('.laolao-mode-switcher')", 180)
        time.sleep(30)
        browser.close()
    except Exception as error:
        say("FIRSTERR", label, repr(error)[:300])
    finally:
        smoke.kill_app(exe.parent)
        try:
            process.wait(timeout=30)
        except Exception:
            pass
        time.sleep(5)


def tail_logs(label, profile):
    for path in sorted((profile / "local/SuperPinkie/logs").glob("*.log")):
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        say(f"LOG {label} {path.name} lines={len(lines)}")
        for line in lines[-45:]:
            say("  |", line[:220])


def main():
    builds = {"2.5.59": Path(sys.argv[1]), "2.5.60": Path(sys.argv[2])}
    work = Path(sys.argv[3]).resolve()
    with sync_playwright() as playwright:
        setups = {}
        for label, folder in builds.items():
            exe = smoke.find_exe(str(folder))
            env = smoke.profile_env(work / label)
            setups[label] = (exe, env)
            first_start(playwright, label, exe, env)
            seed(work / label)
        for run in (1, 2, 3):
            for label, (exe, env) in setups.items():
                measure(playwright, label, run, exe, env)
        for label in setups:
            tail_logs(label, work / label)


if __name__ == "__main__":
    main()
