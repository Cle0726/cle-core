#!/usr/bin/env python3
"""The timetable on an emulator: sign in to a stand-in school site, import, lose the network, get reminded; then a
school Pinkie has no script for, read by a stand-in model and kept up to date.

    python3 timetable_e2e.py <app.apk> <folder for pictures>
"""
import json
import pathlib
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

sys.path.insert(0, str(pathlib.Path(__file__).parents[2] / 'shared/PinkieTimetable'))
import fake_school

apk, shots = sys.argv[1], pathlib.Path(sys.argv[2])
shots.mkdir(parents=True, exist_ok=True)
APP = 'cv.cle0726.pinkie'
SITE = f'http://10.0.2.2:{fake_school.PORT}'


def adb(*args, check=True, binary=False):
    done = subprocess.run(['adb', *args], capture_output=True, timeout=90)
    if check and done.returncode:
        raise SystemExit(f"adb {' '.join(args)}: {done.stderr.decode(errors='replace')}")
    return done.stdout if binary else done.stdout.decode(errors='replace')


def sh(*args, **kw):
    return adb('shell', *args, **kw)


def nodes():
    sh('uiautomator', 'dump', '/sdcard/ui.xml', check=False)
    raw = sh('cat', '/sdcard/ui.xml', check=False)
    try:
        return list(ET.fromstring(raw[raw.index('<?xml'):]).iter('node'))
    except (ValueError, ET.ParseError):
        return []


def label(node):
    return node.get('text') or node.get('content-desc') or ''


def shot(name):
    (shots / f'{name}.png').write_bytes(adb('exec-out', 'screencap', '-p', binary=True))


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
    shot('failed')
    print('on the page:', [label(n) for n in nodes() if label(n)])
    print('ping:', sh('ping', '-c', '1', '-W', '2', '10.0.2.2', check=False)[-300:])
    print(adb('logcat', '-d', '-t', '200', '*:W', check=False)[-6000:])
    raise SystemExit(f'did not appear: {match}')


def tap(node):
    x0, y0, x1, y1 = map(int, re.findall(r'\d+', node.get('bounds')))
    sh('input', 'tap', str((x0 + x1) // 2), str((y0 + y1) // 2))
    time.sleep(.8)


def press(match, **kw):
    tap(wait(match, **kw))


def type_in(field, value):
    press(field)
    sh('input', 'text', value)


def open_timetable():
    sh('am', 'force-stop', APP)
    # The model is a stand-in too: there is no account on this phone.
    sh('am', 'start', '-W', '-n', f'{APP}/ai.openclaw.app.TimetableTestActivity', '--es', 'model', f'{SITE}/model')


def set_clock(stamp):
    # MMDDhhmmCCYY.ss, in the phone's own time zone.
    sh('date', stamp)


def reminders():
    text = sh('dumpsys', 'notification', '--noredact')
    return re.findall(r'android\.title=String \(([^)]*)\)', text)


def expect_reminder(title, seconds=100):
    end = time.time() + seconds
    while time.time() < end:
        if title in reminders():
            return
        time.sleep(2)
    print(sh('dumpsys', 'alarm', check=False)[-3000:])
    shot('failed')
    raise SystemExit(f'no reminder: {title}; there: {reminders()}')


def wear(light):
    # The colour set chosen in the settings, put where the app keeps it.
    sh('am', 'force-stop', APP)
    sh(f"""run-as {APP} sh -c 'mkdir -p shared_prefs; echo "<map><string name=\\"light\\">{light}</string></map>" > shared_prefs/pinkie.look.xml'""")


def look():
    # The half-hourly look at the school, now.
    sh('cmd', 'jobscheduler', 'run', '-f', APP, '41001')


def online():
    # The emulator now and then has no route to this machine, at start or for minutes later; a page opened then
    # fails with ERR_ADDRESS_UNREACHABLE and trying it again in the app does not help. Switch Wi-Fi off and on.
    for _ in range(3):
        end = time.time() + 30
        while time.time() < end:
            if 'bytes from' in sh('ping', '-c', '1', '-W', '2', '10.0.2.2', check=False):
                return
            time.sleep(2)
        print('no route to this machine:', sh('ip', 'route', 'show', 'table', 'all', check=False)[:1500], flush=True)
        sh('svc', 'wifi', 'disable', check=False)
        sh('svc', 'wifi', 'enable', check=False)
    raise SystemExit('the emulator has no network')


def as_root():
    adb('root', check=False)
    time.sleep(3)
    adb('wait-for-device')


def import_from(site, go=None):
    press('^从学校导入$')
    # Not on the list: the general systems are.
    type_in('^学校或网址$', 'nosuchschool')
    press('^正方教务')
    (go or go_to)(site)


def enter(site):
    type_in('^教务网址$|^http', site)
    time.sleep(1)
    sh('input', 'keyevent', 'KEYCODE_ENTER')


def go_to(site):
    online()
    enter(site)
    for _ in range(4):
        time.sleep(3)
        if not any(label(n) == '网页打不开' for n in nodes()):
            return
        online()
        press('^重试$')


server = fake_school.start()

as_root()
adb('install', '-r', '-g', apk)
sh('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
sh('settings', 'put', 'global', 'hide_error_dialogs', '1', check=False)
sh('settings', 'put', 'global', 'auto_time', '0')
sh('settings', 'put', 'global', 'auto_time_zone', '0')
sh('cmd', 'alarm', 'set-timezone', 'Asia/Shanghai')
set_clock('030106302027.00')  # a Monday
online()

open_timetable()
wait('^从学校导入$', 60)
shot('1-empty')

# Nobody is at this address: said in Chinese, with a way to try again.
import_from('http://10.0.2.2:8799/', enter)
wait('^网页打不开$')
wait('^重试$')
time.sleep(1)
shot('0-unreachable')
press('^重试$')
wait('^网页打不开$')
print('ok: a page that does not come is said so and can be tried again')

open_timetable()
import_from(SITE + '/qr')
wait('^微信扫码登录后自动导入$')
time.sleep(3)  # longer than a page needs to count as signed in
wait('^存二维码，去微信扫$')
shot('0-scan')
press('^存二维码，去微信扫$')
wait('^没有找到微信')  # the emulator has none
assert 'pinkie-signin' in sh('ls', '/sdcard/Pictures/Pinkie'), 'the code is not in the photos'
fake_school.scanned.append(1)
wait('^2026-2027$')
print('ok: a code to scan is a sign-in, and the classes follow once it is scanned')

fake_school.sessions.clear()
open_timetable()
import_from(SITE + fake_school.HOME)
wait('教务系统登录')
shot('2-school-sign-in')
type_in('^学号$', fake_school.NAME)
type_in('^密码$', fake_school.SECRET)
# The network drops while the classes are being read.
fake_school.down.append(1)
press('^登 ?录$')
wait('^网络不通，没有读到课表$')
wait('^重试$')
time.sleep(1)
shot('2b-offline')
assert not any('Failed to fetch' in label(n) for n in nodes())
fake_school.down.clear()
press('^重试$')
print('ok: a reading cut off is said in Chinese, and trying again reads on')
# Nothing to press: signed in is enough.
press('^2026-2027$')
wait('^第一学期$')
shot('3-question')
press('^第一学期$')
wait('^时间和提醒$')
shot('4-setup')
press('^保存$')
wait('^高等数学$')
wait('^教三-201$')
time.sleep(1)
shot('5-week')
print('ok: signed in once, imported, five classes on the page')

# The other colour sets: the section numbers still have to read over each picture.
for light in ('Pine', 'Mist', 'Iris'):
    wear(light)
    for night, suffix in (('no', ''), ('yes', '-night')):
        sh('cmd', 'uimode', 'night', night)
        open_timetable()
        wait('^高等数学$')
        time.sleep(2)
        shot(f'5-week-{light.lower()}{suffix}')
sh('cmd', 'uimode', 'night', 'no')
wear('Folio')
open_timetable()
wait('^高等数学$')

# States the sample sheet draws that one school import cannot produce: a weekend, twelve sections,
# long names, and a narrow screen with large text. Test data only, written over the saved file and put back.
def put_timetable(data):
    sh('am', 'force-stop', APP)
    done = subprocess.run(['adb', 'shell', f"run-as {APP} sh -c 'cat > files/timetable.json'"],
                          input=json.dumps(data, ensure_ascii=False).encode(), capture_output=True, timeout=90)
    assert done.returncode == 0, done.stderr


def variant(name, courses, slots=None):
    data = json.loads(json.dumps(saved))
    data['courses'] = data['courses'] + [dict(course, id=f'{name}-{at}') for at, course in enumerate(courses)]
    if slots:
        data['slots'], data['seasons'] = slots, []
    put_timetable(data)
    open_timetable()
    wait('^高等数学$')
    time.sleep(2)
    shot(name)


sh('am', 'force-stop', APP)
saved = json.loads(sh(f'run-as {APP} cat files/timetable.json'))
variant('weekend', [{'name': '创新实践', 'room': '大创中心', 'day': 6, 'from': 3, 'to': 4},
                    {'name': '形势与政策', 'room': '教二-110', 'day': 7, 'from': 1, 'to': 2}])
evening = [('18:30', '19:15'), ('19:20', '20:05'), ('20:10', '20:55'), ('21:00', '21:45')]
first = saved['slots'][:8]
assert len(first) == 8, saved['slots']
variant('twelve', [{'name': '电子工艺实习', 'room': '工训中心', 'day': 1, 'from': 9, 'to': 10},
                   {'name': '军事理论', 'room': '大礼堂', 'day': 3, 'from': 11, 'to': 12}],
        slots=first + [{'number': 9 + at, 'start': start, 'end': end} for at, (start, end) in enumerate(evening)])
variant('long', [{'name': '毛泽东思想和中国特色社会主义理论体系概论', 'room': '思政楼阶梯教室101', 'day': 5, 'from': 1, 'to': 2},
                 {'name': 'Academic English Writing and Presentation', 'room': '外语楼B302', 'day': 4, 'from': 7, 'to': 8}])
put_timetable(saved)
width = int(re.findall(r'(\d+)x\d+', sh('wm', 'size'))[-1])
sh('wm', 'density', str(round(width * 160 / 360)))
sh('settings', 'put', 'system', 'font_scale', '1.3')
open_timetable()
wait('^高等数学$')
time.sleep(2)
shot('5-week-compact')
sh('wm', 'density', 'reset')
sh('settings', 'put', 'system', 'font_scale', '1.0')
open_timetable()
wait('^高等数学$')

press('^线性代数$')
wait('^教二-105$')
shot('6-class')
press('^这天停课$')
time.sleep(1)
shot('7-class-off')

open_timetable()
wait('更新$')
assert len(fake_school.logins) == 1, fake_school.logins
print('ok: the school still knows the user after the app was closed')

# The school moves a class while the app is closed.
fake_school.moved.append(1)
sh('input', 'keyevent', 'KEYCODE_HOME')
set_clock('030106502027.00')  # it does not ask again within five minutes
look()
expect_reminder('调课 · 大学英语')
sh('cmd', 'statusbar', 'expand-notifications')
time.sleep(2)
shot('13-moved')
sh('cmd', 'statusbar', 'collapse')
open_timetable()
press('^下一周$')
wait('^实验楼105$')
shot('14-week-moved')
print('ok: a class moved by the school was noticed in the background')

fake_school.sessions.clear()
sh('input', 'keyevent', 'KEYCODE_HOME')
set_clock('030107102027.00')
look()
end = time.time() + 60
while time.time() < end and len(fake_school.logins) < 2:
    time.sleep(1)
assert (len(fake_school.logins), len(fake_school.wrong)) == (2, 0), (fake_school.logins, fake_school.wrong)
assert '教务系统要重新登录' not in reminders(), reminders()
print('ok: the school forgot the user, and nobody had to type')

server.shutdown()
server.server_close()
sh('cmd', 'connectivity', 'airplane-mode', 'enable')
open_timetable()
wait('^高等数学$')
print('ok: the timetable opens without any network')

set_clock('030107392027.40')
sh('input', 'keyevent', 'KEYCODE_HOME')
expect_reminder('08:00 · 教三-201')
sh('cmd', 'statusbar', 'expand-notifications')
time.sleep(2)
shot('8-reminder')
sh('cmd', 'statusbar', 'collapse')
print('ok: reminded 20 minutes before class, with the room')

adb('reboot')
time.sleep(10)
adb('wait-for-device')
end = time.time() + 240
while time.time() < end and '1' not in sh('getprop', 'sys.boot_completed', check=False):
    time.sleep(3)
as_root()
time.sleep(10)
set_clock('030307002027.00')
time.sleep(5)
assert not [title for title in reminders() if re.match(r'\d\d:\d\d · ', title)], reminders()
# Nobody has opened the app since the restart.
set_clock('031209392027.40')
expect_reminder('10:00 · 教一-阶梯1')
print('ok: reminded again after a restart, without opening the app')

def another_school():
    """A school with no script of its own: found and read on its own, checked by the user, and watched."""
    sh('input', 'keyevent', 'KEYCODE_HOME')
    sh('pm', 'clear', APP)
    sh('pm', 'grant', APP, 'android.permission.POST_NOTIFICATIONS')
    sh('cmd', 'uimode', 'night', 'no')
    set_clock('030106302027.00')  # a Monday again
    server = fake_school.start()
    open_timetable()
    fake_school.sessions.clear()
    press('^从学校导入$', seconds=60)
    type_in('^学校或网址$', 'nosuchschool')
    press('^其他学校$')
    go_to(f'{SITE}/other/')
    wait('教务系统登录')
    type_in('^学号$', fake_school.NAME)
    type_in('^密码$', fake_school.SECRET)
    fake_school.slow.append(1)
    fake_school.refuse.append(1)
    # Animations on while it reads and asks, for the recording and the frames cut from it.
    for scale in ('window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'):
        sh('settings', 'put', 'global', scale, '1')
    recording = subprocess.Popen(['adb', 'shell', 'screenrecord', '--time-limit', '150', '--size', '540x1200', '/sdcard/reading.mp4'])
    press('^登 ?录$')
    wait('^找到课表，正在读')
    shot('20-reading')
    wait('本周额度已用完', 60)
    time.sleep(1)
    shot('21-refused')
    fake_school.slow.append(1)
    press('^重试$')
    wait('^读到 6 节课|^读到 5 节课', 60)
    time.sleep(1)
    shot('22-review')
    press('^存下来$')
    wait('^时间和提醒$')
    shot('23-other-setup')
    press('^保存$')
    wait('^高等数学$')
    wait('^教三-201$')
    time.sleep(1)
    shot('24-other-week')
    sh('pkill', '-INT', 'screenrecord', check=False)
    recording.wait(timeout=60)
    adb('pull', '/sdcard/reading.mp4', str(shots / 'reading.mp4'), check=False)
    for scale in ('window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'):
        sh('settings', 'put', 'global', scale, '0')
    assert len(fake_school.asked) == 2, fake_school.asked
    print('ok: found behind a menu, read, refused once, tried again, checked and saved')

    def looked(stamp):
        sh('input', 'keyevent', 'KEYCODE_HOME')
        set_clock(stamp)
        before = len(fake_school.viewed)
        look()
        end = time.time() + 90
        while time.time() < end and len(fake_school.viewed) == before:
            time.sleep(1)
        assert len(fake_school.viewed) > before, 'the school was not looked at'
        time.sleep(6)

    looked('030106502027.00')
    assert len(fake_school.asked) == 2, 'a page that had not changed went to the model'
    print('ok: nothing changed, the model was not asked')

    fake_school.other_moved.append(1)
    looked('030107102027.00')
    expect_reminder('课表有变动，打开核对')
    sh('cmd', 'statusbar', 'expand-notifications')
    time.sleep(2)
    shot('25-changed')
    sh('cmd', 'statusbar', 'collapse')
    sh('cmd', 'uimode', 'night', 'yes')
    open_timetable()
    wait('^课表有变动，点这里核对$')
    shot('26-changed-header-night')
    press('^下一周$')
    wait('^高等数学$')
    assert not any('实验楼105' in label(n) for n in nodes()), 'the change was saved without asking'
    press('^课表有变动，点这里核对$')
    wait('^读到 6 节课', 90)
    time.sleep(1)
    shot('27-review-night')
    press('^存下来$')
    wait('更新$')
    press('^下一周$')
    wait('^实验楼105$')
    time.sleep(1)
    shot('28-week-moved-night')
    print('ok: the change waited for the user, then was saved')

    # Friday noon: the week's last class is over.
    sh('input', 'keyevent', 'KEYCODE_HOME')
    set_clock('030512002027.00')
    look()
    expect_reminder('下周课表 · 第 2 周')
    sh('cmd', 'statusbar', 'expand-notifications')
    time.sleep(2)
    shot('29-week-ahead')
    sh('cmd', 'statusbar', 'collapse')
    print('ok: next week was told once this week was over')

    fake_school.locked.append(1)
    fake_school.sessions.clear()
    looked_from = len(fake_school.wrong)
    set_clock('030809002027.00')
    look()
    expect_reminder('教务系统要重新登录')
    assert len(fake_school.wrong) == looked_from, 'browser mode must not submit a password'
    sh('cmd', 'statusbar', 'expand-notifications')
    time.sleep(2)
    shot('30-signed-out')
    sh('cmd', 'statusbar', 'collapse')
    open_timetable()
    wait('^教务系统要重新登录$')
    shot('31-signed-out-header-night')
    fake_school.locked.clear()

    # The same waiting and failing, at night.
    press('^教务系统要重新登录$')
    type_in('^学校或网址$', 'nosuchschool')
    press('^其他学校$')
    wait('教务系统登录')
    # Browser mode leaves re-authentication to the student, even if the site once accepted a password.
    type_in('^学号$', fake_school.NAME)
    type_in('^密码$', fake_school.SECRET)
    fake_school.slow.append(1)
    fake_school.refuse.append(1)
    press('^登 ?录$')
    wait('^找到课表，正在读')
    shot('32-reading-night')
    wait('本周额度已用完', 60)
    time.sleep(1)
    shot('33-refused-night')
    server.shutdown()
    server.server_close()


sh('cmd', 'uimode', 'night', 'yes')
open_timetable()
wait('^大学物理$')
time.sleep(1)
shot('9-week-night')
press('^更多$')
press('^时间和提醒$')
time.sleep(1)
shot('10-setup-night')
press('^保存$')
press('^更多$')
press('^手动加课$')
time.sleep(1)
shot('11-new-class-night')

sh('cmd', 'connectivity', 'airplane-mode', 'disable')
time.sleep(10)
online()
another_school()
print('all passed')
