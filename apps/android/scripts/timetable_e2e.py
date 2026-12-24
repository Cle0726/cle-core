#!/usr/bin/env python3
"""The timetable on an emulator: sign in to a stand-in school site, import, lose the network, get reminded.

    python3 timetable_e2e.py <app.apk> <folder for pictures>
"""
import http.server
import pathlib
import re
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET

apk, shots = sys.argv[1], pathlib.Path(sys.argv[2])
shots.mkdir(parents=True, exist_ok=True)
APP = 'cv.cle0726.pinkie'
SITE = 'http://10.0.2.2:8765/kb'
logins = []

LOGIN = '''<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>教务系统</title>
<h2>教务系统登录</h2><form method="post" action="/login"><input name="user" aria-label="学号"><br><br><button>登录教务</button></form>'''


def cell(name, when, room, teacher):
    info = f'<p><font>x</font><font color="blue">节/周</font><font color="blue">{when}</font></p>'
    return (f'<div class="timetable_con text-left"><span class="title"><font>{name}★</font></span>{info}'
            f'<p><font color="blue">主校区 {room}</font></p><p><font color="blue">{teacher}(讲师)</font></p></div>')


# The structure the general Zhengfang script reads.
TABLE = f'''<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>学生课表查询</title>
<h3>学生课表查询</h3><a id="shcPDF" data-type="table">输出</a><table id="kbgrid_table_0" border="1"><tr>
<td id="1-1" class="td_wrap">{cell('高等数学', '(1-2节)1-16周', '教三-201', '张伟')}</td>
<td id="2-3" class="td_wrap">{cell('大学英语', '(3-4节)1-16周', '外语楼302', '李敏')}</td></tr><tr>
<td id="3-5" class="td_wrap">{cell('程序设计基础', '(5-7节)1-15周(单)', '计算中心5号机房', '王强')}</td>
<td id="4-1" class="td_wrap">{cell('线性代数', '(1-2节)1-8周', '教二-105', '赵静')}</td>
<td id="5-3" class="td_wrap">{cell('大学物理', '(3-4节)1-16周', '教一-阶梯1', '陈涛')}</td></tr></table>'''


class School(http.server.BaseHTTPRequestHandler):
    def page(self, body, status=200, **headers):
        data = body.encode()
        self.send_response(status)
        for name, value in {'Content-Type': 'text/html; charset=utf-8', 'Content-Length': str(len(data)), **headers}.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.page(TABLE if 'sid=ok' in self.headers.get('Cookie', '') else LOGIN)

    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length', 0)))
        logins.append(1)
        # No expiry: a browser forgets such a cookie when it closes. Pinkie must not.
        self.page('', 302, Location='/kb', **{'Set-Cookie': 'sid=ok; Path=/'})

    def log_message(self, *args):
        pass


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
        found = [n for n in nodes() if re.search(match, label(n))]
        if found:
            return found[-1]
        time.sleep(1)
    shot('failed')
    print('on the page:', [label(n) for n in nodes() if label(n)])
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
    sh('am', 'start', '-W', '-n', f'{APP}/ai.openclaw.app.TimetableTestActivity')


def set_clock(stamp):
    # MMDDhhmmCCYY.ss, in the phone's own time zone.
    sh('date', stamp)


def reminders():
    text = sh('dumpsys', 'notification', '--noredact')
    return re.findall(r'android\.title=String \((\d\d:\d\d · [^)]*)\)', text)


def expect_reminder(title, seconds=100):
    end = time.time() + seconds
    while time.time() < end:
        if title in reminders():
            return
        time.sleep(2)
    print(sh('dumpsys', 'alarm', check=False)[-3000:])
    shot('failed')
    raise SystemExit(f'no reminder: {title}; there: {reminders()}')


def as_root():
    adb('root', check=False)
    time.sleep(3)
    adb('wait-for-device')


def import_from(site):
    press('^从学校导入$')
    type_in('^搜学校$', 'zhengfang')
    press('^正方教务')
    type_in('^教务网址$', site)
    sh('input', 'keyevent', 'KEYCODE_ENTER')


server = http.server.ThreadingHTTPServer(('0.0.0.0', 8765), School)
threading.Thread(target=server.serve_forever, daemon=True).start()

as_root()
adb('install', '-r', '-g', apk)
sh('settings', 'put', 'secure', 'show_ime_with_hard_keyboard', '0', check=False)
sh('settings', 'put', 'global', 'hide_error_dialogs', '1', check=False)
sh('settings', 'put', 'global', 'auto_time', '0')
sh('settings', 'put', 'global', 'auto_time_zone', '0')
sh('cmd', 'alarm', 'set-timezone', 'Asia/Shanghai')
set_clock('030106302027.00')  # a Monday

open_timetable()
wait('^从学校导入$', 60)
shot('1-empty')
import_from(SITE)
wait('教务系统登录')
shot('2-school-sign-in')
press('^登录教务$')
wait('学生课表查询')
press('^导入课表$')
wait('^好的，开始导入$')
shot('3-question')
press('^好的，开始导入$')
wait('^时间和提醒$')
shot('4-setup')
press('^保存$')
wait('^高等数学$')
wait('^教三-201$')
time.sleep(1)
shot('5-week')
print('ok: signed in once, imported, five classes on the page')

press('^大学英语$')
wait('^外语楼302$')
shot('6-class')
press('^这天停课$')
time.sleep(1)
shot('7-class-off')

open_timetable()
press('^更多$')
import_from(SITE)
wait('学生课表查询')
assert len(logins) == 1, logins
print('ok: the school still knows the user after the app was closed')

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
assert not reminders(), reminders()
# Nobody has opened the app since the restart.
set_clock('031209392027.40')
expect_reminder('10:00 · 教一-阶梯1')
print('ok: reminded again after a restart, without opening the app')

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
print('all passed')
