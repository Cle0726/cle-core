#!/usr/bin/env python3
"""A stand-in Zhengfang school for the timetable tests of both phones: sign in, choose a term, read the classes.

/forget makes the school forget everybody, as real ones do after a while; /move moves a class and says so.
/qr is the same school with a code to scan with WeChat; /scanned is the scan.

/other/ is a school Pinkie has no script for, and /model stands in for the phone's model on it: /model/slow makes the
next reading take a while, /model/refuse makes it fail, /model/count says how often it was asked. /other/move moves a
class there; /other/lock stops taking the password, /other/unlock takes it again. /down cuts the reading of the
classes off, as a lost network does, until /up.
"""
import http.server
import json
import socket
import threading
import time
import urllib.parse

PORT = 28765
HOME = '/jwglxt/xtgl/index_initMenu.html'
NAME, SECRET = '20230001', 'pinkie-test'
logins = []
wrong = []
sessions = set()
moved = []
scanned = []
asked = []
slow = []
refuse = []
other_moved = []
locked = []
viewed = []
down = []

HEAD = '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>教务系统</title>'
# The real pages load a library that replaces these; scripts have to live with it.
HEAD += '''<script>Array.prototype.filter = function (f) { var b = []; for (var d = 0; d < this.length; ++d) if (f.call(window, d, this[d], this)) b.push(this[d]); return b; };
Array.prototype.every = Array.prototype.some = function (f) { return !!f.call(window, 0, this[0], this); };</script>'''


def login(said=''):
    # Like the real page: hidden decoys, and a password field that says it is text until it is touched.
    return f'''{HEAD}<h2>教务系统登录</h2><p>{said}</p><form method="post" action="/login">
<input type="password" style="display:none"><label for="yhm">学号</label> <input type="text" name="yhm" id="yhm" aria-label="学号" placeholder="学号"><br><br>
<label for="mm">密码</label> <input type="text" name="mm" id="mm" aria-label="密码" placeholder="密码" onfocus="this.type='password'"><br><br>
<button type="button" onclick="this.form.submit()">登 录</button></form>'''


# Nothing to fill in, and the words of real pages. The page asks the school until somebody has scanned.
SCAN = f'''{HEAD}<h2>教务系统登录</h2><p>请使用微信扫描二维码登录</p>
<div class="qrcode"><svg width="180" height="180" viewBox="0 0 9 9"><path d="M0 0h3v3H0zM6 0h3v3H6zM0 6h3v3H0zM4 4h2v2H4zM7 7h1v1H7z"/></svg></div>
<script>setInterval(function () {{ fetch('/scan-state').then(function (r) {{ return r.text(); }}).then(function (t) {{ if (t === 'ok') location.href = '{HOME}'; }}); }}, 500);</script>'''

MENU = f'''{HEAD}<h3>学生课表查询</h3><a onclick="clickMenu('N253508','/kbcx/xskbcx_cxXskbcxIndex.html','学生课表查询','null')">课表</a>'''

# The term the school has open has no classes yet, so the script asks.
TERMS = f'''{HEAD}<select id="xnm"><option value="2026" selected="selected">2026-2027</option><option value="2025">2025-2026</option></select>
<select id="xqm"><option value="3">第一学期</option><option value="12" selected="selected">第二学期</option></select>'''

CLASSES = [
    {'kcmc': name, 'xqj': day, 'jcs': hours, 'zcd': weeks, 'cdmc': room, 'xm': teacher, 'xqh_id': '1'}
    for name, day, hours, weeks, room, teacher in [
        ('高等数学★', '1', '1-2', '1-16周', '教三-201', '张伟'),
        ('大学英语', '2', '3-4', '1-16周', '外语楼302', '李敏'),
        ('程序设计基础', '3', '5-7', '1-15周(单)', '计算中心5号机房', '王强'),
        ('线性代数', '4', '1-2', '1-8周', '教二-105', '赵静'),
        ('大学物理', '5', '3-4', '1-16周', '教一-阶梯1', '陈涛'),
    ]
]


NOTICE = '调课提醒:李敏老师于第2周星期二第3-4节在外语楼302上的大学英语课程调课到由李敏老师在第2周星期四第5-6节在实验楼105上课，请各位同学相互转告，并做好上课准备。'
EXAM = '考试安排:高等数学期中考试定于第9周星期六上午9点在教一-301，请带学生证。'


def classes():
    if not moved:
        return CLASSES
    english = next(item for item in CLASSES if item['kcmc'] == '大学英语')
    once = {**english, 'zcd': '2周', 'xqj': '4', 'jcs': '5-6', 'cdmc': '实验楼105'}
    return [{**item, 'zcd': '1周,3-16周'} if item is english else item for item in CLASSES] + [once]


SLOTS = [('08:00', '08:45'), ('08:55', '09:40'), ('10:00', '10:45'), ('10:55', '11:40'), ('14:00', '14:45'), ('14:55', '15:40'), ('16:00', '16:45'), ('16:55', '17:40')]
OTHER = [('高等数学', 1, 1, 2, '1-16周', '教三-201', '张伟'), ('大学英语', 2, 3, 4, '1-16周', '外语楼302', '李敏'), ('程序设计基础', 3, 5, 6, '1-16周', '机房五', '王强'),
         ('线性代数', 4, 1, 2, '1-8周', '教二-105', '赵静'), ('大学物理', 5, 3, 4, '1-16周', '教一-阶梯1', '陈涛')]


def other_classes():
    if not other_moved:
        return OTHER
    name, day, first, last, weeks, room, teacher = OTHER[1]
    return [OTHER[0], (name, day, first, last, '1周,3-16周', room, teacher), *OTHER[2:], (name, 4, 5, 6, '2周', '实验楼105', teacher)]


def other_table():
    at = {(item[1], item[2]): item for item in other_classes()}
    rows, covered = [], set()
    for number, (start, end) in enumerate(SLOTS, 1):
        cells = []
        for day in range(1, 8):
            if (day, number) in covered:
                continue
            item = at.get((day, number))
            if not item:
                cells.append('<td></td>')
                continue
            name, _, first, last, weeks, room, teacher = item
            covered.update((day, row) for row in range(first, last + 1))
            cells.append(f'<td rowspan="{last - first + 1}">{name}<br>{teacher}<br>{weeks}<br>{room}</td>')
        rows.append(f'<tr><td>第{number}节<br>{start}-{end}</td>{"".join(cells)}</tr>')
    days = ''.join(f'<th>星期{one}</th>' for one in '一二三四五六日')
    return f'{HEAD}<h3>学生课表</h3><table border="1" style="font-size:11px;border-collapse:collapse"><tr><th>节次</th>{days}</tr>{"".join(rows)}</table>'


def reading():
    courses = [{'name': name, 'day': day, 'from': first, 'to': last, 'weeks': weeks, 'room': room, 'teacher': teacher} for name, day, first, last, weeks, room, teacher in other_classes()]
    return json.dumps({'courses': courses, 'slots': [{'number': number, 'start': start, 'end': end} for number, (start, end) in enumerate(SLOTS, 1)]}, ensure_ascii=False)


class School(http.server.BaseHTTPRequestHandler):
    def page(self, body, status=200, kind='text/html', **headers):
        data = body.encode()
        self.send_response(status)
        for name, value in {'Content-Type': f'{kind}; charset=utf-8', 'Content-Length': str(len(data)), **headers}.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def known(self):
        return any(f'sid={one}' in self.headers.get('Cookie', '') for one in sessions)

    def other(self):
        if self.path == '/other/move':
            other_moved.append(1)
        elif self.path == '/other/lock':
            locked.append(1)
            sessions.clear()
        elif self.path == '/other/unlock':
            locked.clear()
        elif not self.known():
            return self.page(login().replace('action="/login"', 'action="/other/login"'))
        elif self.path == '/other/kb':
            viewed.append(1)
            return self.page(other_table())
        else:
            return self.page(f'{HEAD}<h3>学生首页</h3><p><a href="/other/kb">我的课表</a></p>')
        self.page(f'{HEAD}<h3>好</h3>')

    def do_GET(self):
        if self.path.startswith('/other/'):
            return self.other()
        if self.path == '/down':
            down.append(1)
            return self.page('好', kind='text/plain')
        if self.path == '/up':
            down.clear()
            return self.page('好', kind='text/plain')
        # The network drops in the middle of a reading: the question gets no answer at all.
        if down and 'cxXskbcxIndex' in self.path:
            self.close_connection = True
            return
        if self.path == '/model/slow':
            slow.append(1)
            return self.page('好', kind='text/plain')
        if self.path == '/model/refuse':
            refuse.append(1)
            return self.page('好', kind='text/plain')
        if self.path == '/model/count':
            return self.page(f'asked={len(asked)};', kind='text/plain')
        if self.path == '/forget':
            sessions.clear()
            return self.page(f'{HEAD}<h3>登录已过期</h3>')
        if self.path == '/move':
            moved.append(1)
            return self.page(f'{HEAD}<h3>已调课</h3>')
        if self.path == '/qr':
            return self.page(SCAN)
        if self.path == '/scanned':
            scanned.append(1)
            return self.page(f'{HEAD}<h3>已扫码</h3>')
        if self.path == '/scan-state':
            if not scanned:
                return self.page('waiting', kind='text/plain')
            sessions.add('scan')
            return self.page('ok', kind='text/plain', **{'Set-Cookie': 'sid=scan; Path=/'})
        if not self.known():
            return self.page(login())
        self.page(TERMS if 'cxXskbcxIndex' in self.path and 'N253508' in self.path else MENU)

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get('Content-Length', 0))).decode()
        if self.path == '/model':
            asked.append(1)
            if slow:
                slow.pop()
                time.sleep(12)
            if refuse:
                refuse.pop()
                return self.page('{}', 429, kind='application/json')
            return self.page(reading(), kind='text/plain')
        sent = dict(urllib.parse.parse_qsl(raw))
        if self.path in ('/login', '/other/login'):
            if (sent.get('yhm'), sent.get('mm')) != (NAME, SECRET) or (locked and self.path == '/other/login'):
                wrong.append(1)
                return self.page(login('用户名或密码不正确').replace('action="/login"', f'action="{self.path}"'))
            logins.append(1)
            sessions.add(f's{len(logins)}')
            # No expiry: a browser forgets such a cookie when it closes. Pinkie must not.
            return self.page('', 302, Location=HOME if self.path == '/login' else '/other/', **{'Set-Cookie': f'sid=s{len(logins)}; Path=/'})
        if not self.known():
            return self.page(login())
        if 'cxXsgrkb' in self.path:
            found = classes() if (sent.get('xnm'), sent.get('xqm')) == ('2026', '3') else []
            return self.page(json.dumps({'kbList': found}), kind='application/json')
        if 'cxDbsy' in self.path:
            texts = [EXAM, NOTICE] if moved else []
            return self.page(json.dumps({'items': [{'xxnr': text, 'cjsj': '2027-03-01 07:00:00'} for text in texts]}), kind='application/json')
        self.page('[]', kind='application/json')

    def log_message(self, form, *args):
        # What was asked for, never what was typed.
        print(self.log_date_time_string(), self.command, self.path.split('?')[0], flush=True)


def start():
    # A Mac lets the school listen beside another server on the same port, and 127.0.0.1 then reaches the other one.
    with socket.socket() as line:
        if line.connect_ex(('127.0.0.1', PORT)) == 0:
            raise SystemExit(f'port {PORT} is already taken: the stand-in school did not start')
    server = http.server.ThreadingHTTPServer(('0.0.0.0', PORT), School)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == '__main__':
    start()
    print(f'the school is listening on {PORT}', flush=True)
    threading.Event().wait()
