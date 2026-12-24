#!/usr/bin/env python3
"""A stand-in school site for the timetable tests of both phones: sign in, then the page of classes."""
import http.server
import threading

PORT = 8765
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


def start():
    server = http.server.ThreadingHTTPServer(('0.0.0.0', PORT), School)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


if __name__ == '__main__':
    start()
    threading.Event().wait()
