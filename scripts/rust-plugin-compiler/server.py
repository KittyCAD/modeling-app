"""Build one Rust source per disposable, isolated compiler container."""

import hmac
import os
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import BoundedSemaphore
from uuid import uuid4


MAX_SOURCE_BYTES = 128_000
MAX_WASM_BYTES = 1024 * 1024
IMAGE = os.environ.get("ZDS_RUST_COMPILER_IMAGE", "zds-rust-compiler:1.100.0")
TOKEN = os.environ.get("ZDS_RUST_COMPILER_TOKEN", "")
HOST = os.environ.get("ZDS_RUST_COMPILER_HOST", "127.0.0.1")
PORT = int(os.environ.get("ZDS_RUST_COMPILER_PORT", "3011"))
BUILDS = BoundedSemaphore(2)


def compile_source(source: bytes) -> tuple[int, bytes]:
    container = f"zds-rust-{uuid4().hex}"
    try:
        build = subprocess.run(
            [
                "docker", "run", "--pull=never", "--rm", "--interactive",
                "--name", container, "--network=none", "--read-only",
                "--cap-drop=ALL", "--security-opt=no-new-privileges",
                "--memory=512m", "--memory-swap=512m", "--pids-limit=64",
                "--cpus=1", "--ulimit=fsize=33554432:33554432",
                "--tmpfs=/work:rw,noexec,nosuid,nodev,size=16m,uid=65534,gid=65534,mode=0700",
                "--tmpfs=/build:rw,exec,nosuid,nodev,size=224m,uid=65534,gid=65534,mode=0700",
                "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m,uid=65534,gid=65534,mode=0700",
                IMAGE,
            ],
            input=source,
            capture_output=True,
            timeout=45,
            check=False,
        )
    except subprocess.TimeoutExpired:
        try:
            subprocess.run(
                ["docker", "rm", "--force", container],
                capture_output=True, timeout=5, check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            pass
        return 422, b"The Rust build exceeded its time limit."
    except OSError:
        return 503, b"The Rust compiler is unavailable."
    if build.returncode == 2:
        return 422, build.stderr or b"The Rust build failed."
    if build.returncode != 0:
        return 503, b"The Rust compiler is unavailable."
    if len(build.stdout) > MAX_WASM_BYTES:
        return 422, b"Rust plugin build exceeds 1 MB."
    if not build.stdout.startswith(b"\x00asm"):
        return 503, b"The Rust compiler did not return WebAssembly."
    return 200, build.stdout


class CompilerHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def respond(self, status: int, body: bytes):
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.send_header(
            "Content-Type", "application/wasm" if status == 200 else "text/plain; charset=utf-8"
        )
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/api/community-plugins/compile-rust":
            return self.respond(404, b"Unknown compiler endpoint.")
        if TOKEN and not hmac.compare_digest(
            self.headers.get("Authorization", "").encode(), f"Bearer {TOKEN}".encode()
        ):
            return self.respond(401, b"Compiler authentication required.")
        if self.headers.get_content_type() != "application/x-rust":
            return self.respond(415, b"Expected Rust source.")
        length = self.headers.get("Content-Length", "")
        if not length.isascii() or not length.isdecimal() or len(length) > 6:
            return self.respond(413, b"Plugin source exceeds 128 KB.")
        length = int(length)
        if not 0 < length <= MAX_SOURCE_BYTES:
            return self.respond(413, b"Expected up to 128 KB of Rust source.")
        if not BUILDS.acquire(blocking=False):
            return self.respond(429, b"The Rust compiler is busy. Try again shortly.")
        try:
            source = self.rfile.read(length)
            if len(source) != length:
                return self.respond(400, b"Incomplete Rust source.")
            return self.respond(*compile_source(source))
        finally:
            BUILDS.release()


if __name__ == "__main__":
    if HOST not in ("127.0.0.1", "::1", "localhost") and not TOKEN:
        raise SystemExit("Set ZDS_RUST_COMPILER_TOKEN before binding a public interface.")
    ThreadingHTTPServer((HOST, PORT), CompilerHandler).serve_forever()
