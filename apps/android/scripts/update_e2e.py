#!/usr/bin/env python3
"""The whole upgrade on an emulator, with release packages signed by a key made for this run.

    python3 update_e2e.py <packages> <folder for pictures>

<packages> holds old.apk (2.5.59), new.apk (2.5.60, same key), other-key.apk (2.5.60, another key) and
cert.txt, the SHA-256 of the key old.apk and new.apk are signed with. Both were built to look for releases
and to sign in at this machine, so nothing here reaches a real server.
"""
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET

sys.path.insert(0, str(pathlib.Path(__file__).parents[2] / 'shared/PinkieUpdate'))
import stand_in

packages, shots = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
shots.mkdir(parents=True, exist_ok=True)
APP = 'cv.cle0726.pinkie'
HOME = f'{APP}/ai.openclaw.app.MainActivity'
DATA = f'/data/data/{APP}'
PREFS = f'{DATA}/shared_prefs/pinkie.update.xml'
CERT = (packages / 'cert.txt').read_text().strip()
NOTES = ['首页和聊天更顺手', '课表会自己刷新', '修好了几处闪退']
SAID = 'before-the-update'
COMPOSER = '(和 Pinkie 聊聊…|让 Pinkie 做点什么)'

release = pathlib.Path(tempfile.mkdtemp())
stand = stand_in.Stand(release)


def adb(*args, check=True, binary=False):
    done = subprocess.run(['adb', *args], capture_output=True, timeout=180)
    if check and done.returncode:
        raise SystemExit(f"adb {' '.join(args)}: {done.stderr.decode(errors='replace')}")
    return done.stdout if binary else done.stdout.decode(errors='replace')


def sh(*args, **kw):
    return adb('shell', *args, **kw)


def publish(version, code, apk, certs=(CERT,)):
    """What the release page offers from now on."""
    for old in release.iterdir():
        old.unlink()
    name = f'super-pinkie-android-{version}.apk'
    shutil.copy(packages / apk, release / name)
    data = (release / name).read_bytes()
    android = {'versionCode': code, 'file': name, 'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'certs': list(certs)}
    (release / 'phone-latest.json').write_text(json.dumps({'schema': 1, 'version': version, 'notes': NOTES, 'android': android}, ensure_ascii=False))
    return len(data)


def nodes():
    sh('uiautomator', 'dump', '/sdcard/ui.xml', check=False)
    raw = sh('cat', '/sdcard/ui.xml', check=False)
    sh('rm', '-f', '/sdcard/ui.xml', check=False)
    try:
        return list(ET.fromstring(raw[raw.index('<?xml'):]).iter('node'))
    except (ValueError, ET.ParseError):
        return []


def label(node):
    return node.get('text') or node.get('content-desc') or ''


def bounds(node):
    return [int(n) for n in re.findall(r'\d+', node.get('bounds'))]


def shot(name):
    (shots / f'{name}.png').write_bytes(adb('exec-out', 'screencap', '-p', binary=True))
    print('shot', name, flush=True)


filming = None


def film(name):
    """One film a part: the recorder stops by itself after three minutes."""
    global filming
    filming = name, subprocess.Popen(['adb', 'shell', 'screenrecord', '--size', '720x1600', '--bit-rate', '3000000',
                                      '--time-limit', '175', f'/sdcard/{name}.mp4'])
    time.sleep(1)


def cut():
    global filming
    if not filming:
        return
    name, recorder = filming
    filming = None
    sh('pkill', '-2', 'screenrecord', check=False)
    recorder.wait(timeout=30)
    adb('pull', f'/sdcard/{name}.mp4', str(shots / f'{name}.mp4'), check=False)


def fail(why):
    shot('failed')
    cut()
    print('on the page:', [label(n) for n in nodes() if label(n)])
    crash = adb('logcat', '-d', '-b', 'crash', '-v', 'raw', check=False).strip()
    if crash:
        print('crash log:\n' + crash[-6000:])
    print(adb('logcat', '-d', '-s', 'AndroidRuntime:E', 'ActivityTaskManager:W', check=False)[-4000:])
    print(adb('logcat', '-d', '-t', '250', '*:W', check=False)[-9000:])
    raise SystemExit(why)


def wait(match, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        seen = nodes()
        # The emulator's own launcher hangs now and then and puts its dialog over the app.
        if any("isn't responding" in label(n) for n in seen):
            stuck = [n for n in seen if label(n) == 'Wait']
            if stuck:
                tap(stuck[-1])
            continue
        found = [n for n in seen if re.search(match, label(n))]
        if found:
            return found[-1]
        time.sleep(1)
    fail(f'did not appear: {match}')


def absent(match, seconds=6):
    end = time.time() + seconds
    while time.time() < end:
        seen = [label(n) for n in nodes()]
        if any(re.search(match, one) for one in seen):
            fail(f'should not be there: {match}')
        time.sleep(1)


def until(check, what, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return
        time.sleep(.5)
    fail(f'never happened: {what}')


def tap(node):
    x0, y0, x1, y1 = bounds(node)
    sh('input', 'tap', str((x0 + x1) // 2), str((y0 + y1) // 2))
    time.sleep(.8)


def press(match, **kw):
    tap(wait(match, **kw))


def start():
    sh('am', 'start', '-W', '-n', HOME)


def stop():
    sh('am', 'force-stop', APP)


def forget_updates():
    """As if the app had never looked: the next launch asks again."""
    stop()
    sh('rm', '-rf', PREFS, f'{DATA}/cache/updates')


def version():
    found = re.search(r'versionName=(\S+)', sh('dumpsys', 'package', APP))
    return found.group(1) if found else ''


def notices():
    return sh('dumpsys', 'notification', '--noredact')


stand.serve()
adb('root')
adb('wait-for-device')
sh('settings', 'put', 'secure', 'autofill_service', 'null', check=False)
sh('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
sh('settings', 'put', 'global', 'hide_error_dialogs', '1', check=False)
adb('uninstall', APP, check=False)
adb('install', '-g', str(packages / 'old.apk'))
assert version() == '2.5.59', version()

def nothing_newer(shown):
    """The app looks, finds nothing to offer, and says nothing."""
    forget_updates()
    before = stand.looked
    start()
    wait(SAID, 60)
    until(lambda: stand.looked > before, 'the app looking for a new version')
    absent('^新版本', 6)
    shot(shown)


# The first package on offer is changed on the way down.
size = publish('2.5.60', 2032005060, 'new.apk')
stand.tamper = True
start()
first = wait('^(跳过|账号或邮箱)$', 90)
if label(first) == '跳过':
    absent('^新版本', 3)  # the welcome is never covered
    tap(first)
press('^账号或邮箱$')
sh('input', 'text', 'studio')
wait('^studio$')
# A tap made while the page is still settling can leave the cursor where it was.
for attempt in range(3):
    press('^密码$')
    sh('input', 'text', stand_in.PASSWORD)
    time.sleep(1)
    if any(label(n) == 'studio' for n in nodes()):
        break
    print('the password went into the name field, taking it out again', flush=True)
    sh('input', 'keyevent', *['KEYCODE_DEL'] * len(stand_in.PASSWORD))
sh('input', 'keyevent', 'KEYCODE_ESCAPE')
press('^登录$')
# Out of the way of the conversation: what the reminder covers cannot be read from the page.
press('^以后再说$', seconds=90)
press(f'^{COMPOSER}$', seconds=90)
sh('input', 'text', SAID)
press('^发送$')
wait('这句话升级以后')
sh('input', 'keyevent', 'KEYCODE_ESCAPE')
print('signed in and said something', flush=True)

forget_updates()  # as if it had not been put off
start()
wait('^新版本 2.5.60$', 60)
film('permission')
shot('1-reminder-day')
press('^更新$')
wait('^去设置$')
shot('2-needs-permission')
press('^去设置$')
wait('Allow from this source', 30)
shot('2b-system-permission')
sh('input', 'keyevent', 'KEYCODE_BACK')  # back without allowing it
wait('^去设置$')
wait('先允许 Pinkie 安装应用')
assert not stand.asked, 'it fetched before it was allowed to install'
shot('2c-still-not-allowed')
press('^去设置$')
toggle = wait('Allow from this source', 30)
tap(toggle)
time.sleep(1)
sh('input', 'keyevent', 'KEYCODE_BACK')
found = wait('校验没通过|^更新$', 90)
if label(found) == '更新':  # the system restarted the app when the permission changed
    print('the app was restarted by the permission change', flush=True)
    tap(found)
    wait('校验没通过', 90)
shot('3-tampered-refused')
cut()
assert not sh('ls', f'{DATA}/cache/updates', check=False).strip(), 'the damaged package was kept'
assert version() == '2.5.59'
print('a changed package is refused', flush=True)

# Right bytes, wrong key.
forget_updates()
stand.tamper = False
publish('2.5.60', 2032005060, 'other-key.apk')
start()
wait('^新版本 2.5.60$', 60)
press('^更新$')
wait('签名和当前 App 不一致', 90)
shot('4-other-key-refused')
assert version() == '2.5.59'
print('a package signed with another key is refused', flush=True)

# A release signed with a key this phone's app was not: what the old test builds will meet.
forget_updates()
publish('2.5.60', 2032005060, 'new.apk', certs=('ab' * 32,))
stand.asked.clear()
start()
wait('^新版本 2.5.60$', 60)
press('^更新$')
wait('要先卸载再装新版', 30)
shot('4b-old-signature')
assert not stand.asked, 'it fetched a package that could never install'
print('an old signature is said before anything is fetched', flush=True)

# What the system itself says to a package signed with another key: nothing goes over the installed app.
said = subprocess.run(['adb', 'install', '-r', str(packages / 'other-key.apk')], capture_output=True, timeout=180)
said = (said.stdout + said.stderr).decode(errors='replace')
print(said.strip(), flush=True)
assert 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' in said, said
assert version() == '2.5.59'

# The real upgrade, in the dark, filmed.
forget_updates()
size = publish('2.5.60', 2032005060, 'new.apk')
sh('cmd', 'uimode', 'night', 'yes')
stand.rate = size // 9
stand.stop_at = size * 2 // 5
stand.sent = 0
stand.asked.clear()
film('download')
start()
wait('^新版本 2.5.60$', 60)
time.sleep(1)
shot('5-reminder-night')
press('^更新$')
until(lambda: stand.sent >= stand.stop_at, 'the download reaching two fifths')
time.sleep(1)
shot('6-progress-night')
press('^取消$', seconds=15)
shot('7-cancelled')
stand.stop_at = size * 7 // 10
press('^更新$')
until(lambda: len(stand.asked) >= 2 and stand.sent >= stand.stop_at, 'the download going on')
assert (stand.asked[-1][1] or '').startswith('bytes='), f'it started over: {stand.asked}'
time.sleep(1)
shot('8-resumed-night')

# The network goes away with the sheet closed: the reminder stays and says so.
sh('input', 'keyevent', 'KEYCODE_BACK')
wait('^正在下载 2.5.60')
shot('8b-behind-the-page')
stand.drop_at = size * 85 // 100
stand.stop_at = 0
interrupted = wait('^下载中断', 60)
time.sleep(1)
shot('8c-interrupted')
tap(interrupted)
wait('^重试$')
shot('8d-interrupted-sheet')
stand.drop_at = 0
fetches = len(stand.asked)
press('^重试$')
until(lambda: len(stand.asked) > fetches, 'the retry')
assert (stand.asked[-1][1] or '').startswith('bytes='), f'it started over: {stand.asked}'
wait('^(Update|UPDATE|Install|INSTALL)$', 120)
cut()

# The system's own dialog: walked away from, asked for again, refused, asked for again, accepted.
film('install')
sh('input', 'keyevent', 'KEYCODE_HOME')
time.sleep(2)
start()
press('^重新打开安装$')
wait('^(Update|UPDATE|Install|INSTALL)$', 60)
shot('9-system-dialog')
press('^(Cancel|CANCEL)$')
wait('^安装已取消$', 60)
shot('9b-install-cancelled')
press('^重试$')
confirm = wait('^(Update|UPDATE|Install|INSTALL)$', 120)
assert version() == '2.5.59'
tap(confirm)
until(lambda: version() == '2.5.60', 'the new version installed', 120)
until(lambda: '已更新到 2.5.60' in notices(), 'the new version saying so', 60)
sh('cmd', 'statusbar', 'expand-notifications')
time.sleep(2)
shot('10-updated-notice')
press('已更新到 2.5.60', seconds=20)
wait(SAID, 60)
wait('这句话升级以后')
absent('^账号或邮箱$', 3)
absent('^新版本', 3)
time.sleep(1)
shot('11-after-night')
cut()
assert not sh('ls', f'{DATA}/cache/updates', check=False).strip(), 'the used package was left behind'
sh('cmd', 'uimode', 'night', 'no')
stop()
start()
wait(SAID, 60)
shot('12-after-day')
print('upgraded: still signed in, the conversation is still there', flush=True)

# No newer version: the same one on offer, then a release with no phone package at all.
publish('2.5.60', 2032005060, 'new.apk')
nothing_newer('12b-nothing-newer')
(release / 'phone-latest.json').unlink()
nothing_newer('12c-no-phone-package')
print('nothing newer is not mentioned', flush=True)

# Put off means put off, for that version.
forget_updates()
publish('2.5.61', 2032005061, 'new.apk')
start()
wait('^新版本 2.5.61$', 60)
press('^以后再说$')
absent('^新版本', 4)
stop()
# Written back in place, so the file stays the app's own.
kept = ''.join(line for line in sh('cat', PREFS).splitlines(keepends=True) if 'checkedAt' not in line and 'triedAt' not in line)
subprocess.run(['adb', 'shell', f'cat > {PREFS}'], input=kept.encode(), check=True, timeout=60)
start()
wait(SAID, 60)
absent('^新版本', 8)
print('a version put off stays away', flush=True)

# A later one is offered again, and can be swept away upwards.
forget_updates()
publish('2.5.62', 2032005062, 'new.apk')
start()
wait('^新版本 2.5.62$', 60)
time.sleep(2)  # it slides in: a swipe aimed at where it was on the way down misses it
x0, y0, x1, y1 = bounds(wait('^新版本 2.5.62$'))
print('swiping from', (x0 + x1) // 2, (y0 + y1) // 2, flush=True)
sh('input', 'swipe', str((x0 + x1) // 2), str((y0 + y1) // 2), str((x0 + x1) // 2), str(max(0, y0 - 600)), '220')
absent('^新版本', 4)
print('swiped away', flush=True)

# The app is closed: the daily job says it in a notification.
forget_updates()
publish('2.5.63', 2032005063, 'new.apk')
start()
wait('^新版本 2.5.63$', 60)
sh('input', 'keyevent', 'KEYCODE_HOME')
time.sleep(2)
sh('am', 'kill', APP)
time.sleep(1)
sh('cmd', 'jobscheduler', 'run', '-f', APP, '41021')
until(lambda: '有新版本 2.5.63' in notices(), 'the notification about the new version', 60)
sh('cmd', 'statusbar', 'expand-notifications')
time.sleep(2)
shot('13-new-version-notice')
print('all passed', flush=True)
