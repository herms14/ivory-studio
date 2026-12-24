import ssl, time, secrets, hmac, threading, subprocess, os, json, ipaddress, hashlib
from pathlib import Path
from urllib.parse import unquote
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer
import platform
from studio import (
    Server,
    ROOT,
    WEB,
    convert,
    scanned,
    lock,
    AUDIVERIS,
    JOB,
    HISTORY,
    CACHE,
)
from hear import hear, rewrite, Trouble
from sheet import live, engrave, another
from coach import coach, status, local, LAST

STARTED = time.time()
COUNTS = {
    "read": 0,
    "listen": 0,
    "live": 0,
    "engrave": 0,
    "rewrite": 0,
    "transpose": 0,
    "coach": 0,
    "stats": 0,
}
gpuCache = [0, None]


def gpu():
    if time.time() - gpuCache[0] > 1.5:
        try:
            out = (
                subprocess.run(
                    [
                        "nvidia-smi",
                        "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw",
                        "--format=csv,noheader,nounits",
                    ],
                    capture_output=True,
                    timeout=3,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                .stdout.decode()
                .splitlines()[0]
            )
            name, util, used, total, temp, power = [v.strip() for v in out.split(",")]
            gpuCache[1] = dict(
                name=name,
                util=float(util),
                used=float(used),
                total=float(total),
                temp=float(temp),
                power=float(power) if power[:1].isdigit() else None,
            )
        except Exception:
            gpuCache[1] = None
        gpuCache[0] = time.time()
    return gpuCache[1]


# Real counters from the server, the score reader, the local model and the GPU for Geek mode.
def stats():
    try:
        llm = status()
    except Exception:
        llm = {"ready": False}
    job = dict(JOB)
    if job.get("started"):
        job["elapsed"] = round((job.get("finished") or time.time()) - job["started"], 1)
    files = list(CACHE.glob("*.json")) if CACHE.exists() else []
    return dict(
        uptime=round(time.time() - STARTED),
        pid=os.getpid(),
        python=platform.python_version(),
        requests=COUNTS,
        job=job,
        history=list(HISTORY)[::-1],
        cache=dict(files=len(files), bytes=sum(f.stat().st_size for f in files)),
        llm=dict(llm, last=dict(LAST)),
        gpu=gpu(),
    )


CONFIG = ROOT.parent / ".local"
IP = os.environ.get("IVORY_LAN_IP", "")
PROXY_IP = os.environ.get("IVORY_PROXY_IP", "")
PROXY_HOST = os.environ.get("IVORY_PROXY_HOST", "")
DESKTOP_PORT = int(os.environ.get("IVORY_PORT", "18765"))
PORT = 18766
lanhost = f"{IP}:{PORT}"
localHost = f"127.0.0.1:{DESKTOP_PORT}"
code = ""
expiry = 0
tries = 0
pairlock = threading.Lock()
# Paired browsers stay paired across restarts: only a hash of each device's cookie is kept on disk.
PAIRED = CONFIG / "paired.json"
KEEP = 31536000


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


try:
    paired = [h for h in json.loads(PAIRED.read_text()) if isinstance(h, str)][-5:]
except Exception:
    paired = []


def savePaired():
    try:
        PAIRED.parent.mkdir(parents=True, exist_ok=True)
        PAIRED.write_text(json.dumps(paired))
    except OSError as ex:
        print("Could not save pairing", ex, flush=True)


login = b"""<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>body{background:#0d0e11;color:#f3f1ec;font:19px system-ui,sans-serif;margin:12%}button,input{font:inherit;padding:12px;border-radius:10px;border:0;margin:5px}button{background:#f3f1ec;color:#111215}</style><h1>Ivory Studio</h1>Open Coach on the PC and choose Pair a device. Enter the 8 digits here.<form><input inputmode=numeric maxlength=8 required><button>Connect</button></form><p></p><script>document.querySelector('form').onsubmit=async e=>{e.preventDefault();let r=await fetch('/pair',{method:'POST',headers:{'X-Ivory':'1'},body:document.querySelector('input').value});if(r.ok)location.reload();else document.querySelector('p').textContent='Check the code or generate a new one on your PC.'}</script>"""


class App(Server):
    def setup(self):
        super().setup()
        self.connection.settimeout(35)

    def allowed(self):
        self.lan = self.server.server_port == PORT
        self.expected = lanhost if self.lan else localHost
        if (
            self.lan
            and PROXY_IP
            and self.client_address[0] == PROXY_IP
            and self.headers.get("Host") == PROXY_HOST
        ):
            self.expected = PROXY_HOST
        if self.headers.get("Host") != self.expected:
            return False
        if not self.lan:
            return True
        try:
            token = SimpleCookie(self.headers.get("Cookie", ""))["ivory"].value
            if any(hmac.compare_digest(digest(token), h) for h in paired):
                self.token = token
                return True
        except Exception:
            pass
        return False

    def end_headers(self):
        # Opening the app renews the cookie, so a device in regular use never has to pair again.
        if getattr(self, "token", None) and self.command == "GET" and self.path == "/":
            self.cookie(self.token)
        super().end_headers()

    def cookie(self, token):
        self.send_header(
            "Set-Cookie",
            f"ivory={token}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age={KEEP}",
        )

    def reply(self, data, cookie=None):
        html = isinstance(data, bytes)
        if not html:
            data = json.dumps(data).encode()
        self.send_response(200)
        self.send_header(
            "Content-Type", "text/html; charset=utf-8" if html else "application/json"
        )
        self.send_header("Content-Length", str(len(data)))
        if cookie:
            self.cookie(cookie)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self.allowed():
            if self.lan and self.path == "/":
                return self.reply(login)
            return self.send_error(403)
        if self.path == "/status":
            try:
                return self.reply(dict(status(), pairing=bool(IP)))
            except Exception:
                return self.reply({"ready": False, "pairing": bool(IP)})
        if self.path == "/stats":
            COUNTS["stats"] += 1
            return self.reply(stats())
        super().do_GET()

    def do_HEAD(self):
        if not self.allowed():
            return self.send_error(403)
        super().do_HEAD()

    def do_POST(self):
        global code, expiry, tries
        ok = self.allowed()
        origin = ("https://" if self.lan else "http://") + self.expected
        if self.headers.get("Origin") != origin or self.headers.get("X-Ivory") != "1":
            return self.send_error(403)
        if (
            self.lan
            and self.path == "/pair"
            and self.headers.get("Host") == self.expected
        ):
            with pairlock:
                if (
                    self.headers.get("Content-Length") != "8"
                    or tries >= 5
                    or time.time() > expiry
                ):
                    return self.send_error(403)
                tries += 1
                if not code or not hmac.compare_digest(
                    code.encode(), self.rfile.read(8)
                ):
                    return self.send_error(403)
                token = secrets.token_urlsafe(32)
                code = ""
                expiry = 0
                paired.append(digest(token))
                del paired[:-5]
                savePaired()
                return self.reply({}, token)
        if not ok:
            return self.send_error(403)
        if IP and not self.lan and self.path == "/code":
            with pairlock:
                code = f"{secrets.randbelow(100000000):08d}"
                expiry = time.time() + 300
                tries = 0
                return self.reply(dict(code=code))
        if not self.lan and self.path == "/disconnect":
            code = ""
            paired.clear()
            savePaired()
            return self.reply({})
        if self.path not in [
            "/read",
            "/coach",
            "/listen",
            "/live",
            "/engrave",
            "/rewrite",
            "/transpose",
        ]:
            return self.send_error(404)
        if (
            self.path == "/transpose"
            or self.path == "/read"
            and self.headers.get("Content-Type", "") == "application/pdf"
        ) and not AUDIVERIS.is_file():
            return self.send_error(503)
        try:
            n = int(self.headers.get("Content-Length", 0))
        except ValueError:
            return self.send_error(400)
        limits = {
            "/read": 50000000,
            "/transpose": 50000000,
            "/listen": 100000000,
            "/live": 8000000,
            "/engrave": 20000000,
        }
        if not 0 < n <= limits.get(self.path, 2400000):
            return self.send_error(413)
        data = self.rfile.read(n)
        COUNTS[self.path[1:]] += 1
        try:
            if self.path == "/coach":
                answer = coach(json.loads(data))
            elif self.path == "/listen":
                # The live listener makes room on the GPU for the full transcription.
                live.stop()
                with lock:
                    answer = hear(data)
            elif self.path == "/live":
                name = self.headers.get("X-Live", "")[:40]
                if self.headers.get("X-End") == "1":
                    live.stop(name)
                    answer = {}
                else:
                    answer = live.feed(
                        name,
                        int(self.headers.get("X-Rate", 0)),
                        int(self.headers.get("X-Have", 0)),
                        data if len(data) > 1 else b"",
                    )
            elif self.path == "/rewrite":
                ask = json.loads(data)
                answer = rewrite(
                    str(ask["id"]), bool(ask.get("easy")), int(ask.get("shift", 0))
                )
            elif self.path == "/engrave":
                answer = engrave(json.loads(data))
            elif self.path == "/transpose":
                if not data.startswith(b"%PDF"):
                    raise ValueError()
                with lock:
                    books = scanned(data)
                answer = another(
                    books,
                    int(self.headers.get("X-Shift", 0)),
                    unquote(self.headers.get("X-Title", "")) or "Untitled",
                )
            else:
                with lock:
                    answer = convert(data, self.headers.get("X-Fresh") == "1")
        except Trouble as e:
            answer = dict(error=str(e))
        except Exception as e:
            print(type(e).__name__, flush=True)
            return self.send_error(422)
        self.reply(answer)


class Secure(ThreadingHTTPServer):
    def verify_request(self, request, addr):
        return ipaddress.ip_address(addr[0]) in ipaddress.ip_network(
            IP + "/24", strict=False
        )

    def get_request(self):
        s, addr = super().get_request()
        s.settimeout(10)
        return tls.wrap_socket(s, server_side=True, do_handshake_on_connect=False), addr


if __name__ == "__main__":
    desktop = ThreadingHTTPServer(("127.0.0.1", DESKTOP_PORT), App)
    print(f"Ivory Studio: http://{localHost}/", flush=True)
    if IP:
        address = ipaddress.IPv4Address(IP)
        if not any(
            address in ipaddress.ip_network(net)
            for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
        ):
            raise ValueError("Use a private IPv4 address")
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(CONFIG / "ivory.pem", CONFIG / "lan.key")
        network = Secure((IP, PORT), App)
        threading.Thread(target=network.serve_forever, daemon=True).start()
        print(f"Other devices: https://{lanhost}/", flush=True)
    try:
        desktop.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        desktop.server_close()
