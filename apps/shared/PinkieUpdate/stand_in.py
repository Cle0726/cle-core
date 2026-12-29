#!/usr/bin/env python3
"""Stands in for the release downloads (and just enough of the account service) in the update tests of both phones.

    python3 stand_in.py <folder> [port]

<folder>/phone-latest.json is the manifest and the other files there are the release assets; both can be
swapped while the server runs. Without a manifest the server answers 404, like a release without phone packages.
"""
import http.server
import json
import pathlib
import sys
import threading
import time

PORT = 8765
PASSWORD = 'pinkie-test'
# Nothing here may claim to have saved something: without a mark the app corrects that to 「没记上。」.
REPLY = ['收到，', '这句话升级以后', '也还在。']


class Stand:
    def __init__(self, folder, port=PORT):
        self.folder = pathlib.Path(folder)
        self.port = port
        self.rate = 0            # bytes a second for release files; 0 is as fast as it goes
        self.tamper = False      # serve release files with one byte changed
        self.stop_at = 0         # stall a release file here until set back to 0
        self.drop_at = 0         # cut the connection here, as a network that goes away would
        self.sent = 0            # how far the release file being served has got
        self.asked = []          # (path, Range header) of every release file request
        self.looked = 0          # how often the manifest was asked for
        self.say = False         # print each time it is, when run by itself

    def serve(self):
        stand = self

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'

            def log_message(self, *args):
                pass

            def reply(self, status, body=b'', kind='application/json', extra=()):
                if not isinstance(body, bytes):
                    body = json.dumps(body, ensure_ascii=False).encode()
                self.send_response(status)
                self.send_header('Content-Type', kind)
                self.send_header('Content-Length', str(len(body)))
                for name, value in extra:
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(body)

            def body(self):
                size = int(self.headers.get('Content-Length') or 0)
                return json.loads(self.rfile.read(size) or b'{}')

            def do_GET(self):
                path = self.path.split('?')[0]
                if path == '/releases/latest/download/phone-latest.json':
                    manifest = stand.folder / 'phone-latest.json'
                    stand.looked += 1
                    if stand.say:
                        print('asked for the manifest', flush=True)
                    return self.reply(200, manifest.read_bytes()) if manifest.is_file() else self.reply(404)
                if path.startswith('/releases/download/'):
                    return self.asset(path)
                if path.startswith('/releases/tag/'):
                    page = f'<!DOCTYPE html><meta charset="utf-8"><title>下载页</title><h1>下载页 {path.rsplit("/", 1)[-1]}</h1>'
                    return self.reply(200, page.encode(), 'text/html; charset=utf-8')
                if path == '/pinkie/v1/devices':
                    return self.reply(200, {'devices': []})
                if path == '/pinkie/v1/events':
                    return self.reply(200, {'events': [], 'seq': 0})
                if path == '/pinkie/v1/membership':
                    return self.reply(200, {'plan': 'free', 'name': '免费版', 'used_percent': 0, 'plans': []})
                if path == '/pinkie/v1/signup':
                    return self.reply(200, {'open': False})
                self.reply(404)

            def asset(self, path):
                file = stand.folder / path.rsplit('/', 1)[-1]
                if not file.is_file():
                    return self.reply(404)
                data = file.read_bytes()
                if stand.tamper:
                    middle = len(data) // 2
                    data = data[:middle] + bytes([data[middle] ^ 0xFF]) + data[middle + 1:]
                asked = self.headers.get('Range')
                stand.asked.append((path, asked))
                start = int(asked[6:-1]) if asked and asked.startswith('bytes=') and asked.endswith('-') else 0
                if start >= len(data):
                    return self.reply(416)
                self.send_response(206 if start else 200)
                self.send_header('Content-Type', 'application/octet-stream')
                self.send_header('Content-Length', str(len(data) - start))
                if start:
                    self.send_header('Content-Range', f'bytes {start}-{len(data) - 1}/{len(data)}')
                self.end_headers()
                piece = 64 * 1024
                try:
                    for at in range(start, len(data), piece):
                        while stand.stop_at and at >= stand.stop_at:
                            time.sleep(0.2)
                        if stand.drop_at and at >= stand.drop_at:
                            self.close_connection = True  # the body stays short of what was announced
                            return
                        self.wfile.write(data[at:at + piece])
                        stand.sent = at + piece
                        if stand.rate:
                            time.sleep(piece / stand.rate)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def do_POST(self):
                sent = self.body()
                if self.path == '/api/user/login':
                    if sent.get('password') != PASSWORD:
                        return self.reply(200, {'success': False})
                    return self.reply(200, {'success': True, 'data': {'access_token': 'stand-in', 'user': {'id': 1, 'username': 'studio'}}})
                if self.path == '/pinkie/v1/devices':
                    return self.reply(200, {'device': {'id': 'phone-under-test', 'name': 'Pixel', 'platform': 'android'}, 'key': 'stand-in', 'link_token': 'stand-in'})
                if self.path == '/api/user/auth/logout':
                    return self.reply(200, {'success': True})
                if self.path == '/v1/chat/completions':
                    lines = [f'data: {json.dumps({"choices": [{"delta": {"content": part}}]}, ensure_ascii=False)}\n\n' for part in REPLY]
                    return self.reply(200, (''.join(lines) + 'data: [DONE]\n\n').encode(), 'text/event-stream')
                self.reply(404)

        # The Android emulator's 10.0.2.2 and the iPhone simulator both arrive on the loopback address.
        server = http.server.ThreadingHTTPServer(('127.0.0.1', self.port), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return server


if __name__ == '__main__':
    running = Stand(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else PORT)
    running.say = True
    running.serve()
    print('serving', sys.argv[1], flush=True)
    while True:
        time.sleep(3600)
