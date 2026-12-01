#!/usr/bin/env python3
"""Serve the HeadLight UI on 127.0.0.1 with caching off, so a reload always picks up changes."""
import functools, http.server, os, sys

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        super().end_headers()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ui')
handler = functools.partial(NoCache, directory=root)
with http.server.ThreadingHTTPServer(('127.0.0.1', port), handler) as srv:
    print(f'Serving HeadLight UI on http://127.0.0.1:{port}')
    srv.serve_forever()
