import ssl, time, secrets, hmac, threading, subprocess, os, json, ipaddress
from pathlib import Path
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer
import platform
from studio import Server, ROOT, WEB, convert, lock, AUDIVERIS, JOB, HISTORY, CACHE
from coach import coach, status, local, LAST

STARTED = time.time()
COUNTS = {"read": 0, "coach": 0, "stats": 0}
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
IP = os.environ.get("IVORY_TABLET_IP", "")
PROXY_IP = os.environ.get("IVORY_PROXY_IP", "")
PROXY_HOST = os.environ.get("IVORY_PROXY_HOST", "")
DESKTOP_PORT = int(os.environ.get("IVORY_PORT", "18765"))
PORT = 18766
lanhost = f"{IP}:{PORT}"
localHost = f"127.0.0.1:{DESKTOP_PORT}"
code = ""
expiry = 0
session = ""
tries = 0
pairlock = threading.Lock()
login = b"""<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><style>body{background:#133f39;color:white;font:19px sans-serif;margin:12%}button,input{font:inherit;padding:12px;border-radius:10px;border:0;margin:5px}button{background:#ffcd80}</style><h1>Ivory Studio</h1>Open Local coach on the PC and choose Pair tablet. Enter the 8 digits here.<form><input inputmode=numeric maxlength=8 required><button>Connect</button></form><p></p><script>document.querySelector('form').onsubmit=async e=>{e.preventDefault();let r=await fetch('/pair',{method:'POST',headers:{'X-Ivory':'1'},body:document.querySelector('input').value});if(r.ok)location.reload();else document.querySelector('p').textContent='Check the code or generate a new one on your PC.'}</script>"""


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
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            return bool(
                session and hmac.compare_digest(cookies["ivory"].value, session)
            )
        except Exception:
            return False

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
            self.send_header(
                "Set-Cookie",
                "ivory="
                + cookie
                + "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000",
            )
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self.allowed():
            if self.lan and self.path == "/":
                return self.reply(login)
            return self.send_error(403)
        if self.path == "/status":
            try:
                return self.reply(dict(status(), tablet=bool(IP)))
            except Exception:
                return self.reply({"ready": False, "tablet": bool(IP)})
        if self.path == "/stats":
            COUNTS["stats"] += 1
            return self.reply(stats())
        super().do_GET()

    def do_HEAD(self):
        if not self.allowed():
            return self.send_error(403)
        super().do_HEAD()

    def do_POST(self):
        global code, expiry, session, tries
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
                session = secrets.token_urlsafe(32)
                code = ""
                expiry = 0
                return self.reply({}, session)
        if not ok:
            return self.send_error(403)
        if IP and not self.lan and self.path == "/code":
            with pairlock:
                code = f"{secrets.randbelow(100000000):08d}"
                expiry = time.time() + 300
                tries = 0
                return self.reply(dict(code=code))
        if not self.lan and self.path == "/disconnect":
            session = code = ""
            return self.reply({})
        if self.path not in ["/read", "/coach"]:
            return self.send_error(404)
        if (
            self.path == "/read"
            and self.headers.get("Content-Type", "") == "application/pdf"
            and not AUDIVERIS.is_file()
        ):
            return self.send_error(503)
        try:
            n = int(self.headers.get("Content-Length", 0))
        except ValueError:
            return self.send_error(400)
        if not 0 < n <= (50000000 if self.path == "/read" else 2400000):
            return self.send_error(413)
        data = self.rfile.read(n)
        COUNTS[self.path[1:]] += 1
        try:
            if self.path == "/coach":
                answer = coach(json.loads(data))
            else:
                with lock:
                    answer = convert(data, self.headers.get("X-Fresh") == "1")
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
        tablet = Secure((IP, PORT), App)
        threading.Thread(target=tablet.serve_forever, daemon=True).start()
        print(f"Tablet pairing: https://{lanhost}/", flush=True)
    try:
        desktop.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        desktop.server_close()
