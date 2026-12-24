# Installing Ivory Studio locally

Start with the desktop app. Add only the optional components you plan to use. Run the commands below in PowerShell on Windows, from the repository root unless otherwise noted.

## 1. Start the browser app

Install [Git for Windows](https://git-scm.com/downloads/win) and [Python 3.11 or newer](https://www.python.org/downloads/windows/). Make sure both commands are on PATH.

```powershell
git --version
python --version
git clone https://github.com/herms14/ivory-studio.git
Set-Location ivory-studio
python server/host.py
```

If Windows uses the Python launcher, substitute `py -3` for `python`. Open **http://127.0.0.1:18765/** in a current Chrome or Edge browser. Use the exact address shown by the server. Opening the HTML file directly bypasses the score reader.

**Verify** by opening the **More** menu (⋯), choosing **Rhythm demo** and clicking **Listen**. The first step should show E4 for 1.5 quarter beats and C3 for four. The demo uses the same MusicXML reader as imported scores.

To stop, press Ctrl+C in the terminal. Restart the host after changing environment variables. The examples set them for the current terminal session only. If the port is occupied, run the following and open the new URL printed by the server.

```powershell
$env:IVORY_PORT = '18780'
python server/host.py
```

Browser storage is scoped to the address and port. Changing either makes the previous score appear absent.

## 2. Connect a digital piano

Connect the piano's USB TO HOST port using a data cable, turn the piano on and select **Connect USB MIDI**. Allow MIDI access for this site. Play middle C in the Five fingers lesson. The display should advance to D4. Use the piano speakers for live input. If the piano is missing, check the cable, close other MIDI apps and reconnect.

For a duet, import a score containing separate parts, open **Practice → Violin duet** and select the written violin part, staff or voice. Set the volume and tempo, then click **Play violin**. A score with all instruments merged into one voice may need editing in a notation program first.

## 3. Optional PDF recognition

The included script targets Windows x64. It downloads the [Audiveris 5.11.0 Windows console release](https://github.com/Audiveris/audiveris/releases/tag/5.11.0), checks its SHA-256 digest and extracts the application into `.local/omr`. Review the script before running it.

```powershell
./scripts/Install-Audiveris.ps1
python server/host.py
```

If Audiveris is already installed, skip the extraction and point the server to its executable. Adjust the path to match your installation.

```powershell
$env:IVORY_AUDIVERIS = 'C:\Program Files\Audiveris\Audiveris.exe'
python server/host.py
```

Use **Import PDF** with an unlocked score under 50 MB. Allow several minutes for a long piece. **Read full score** reruns recognition. Use **Practice → Check bar timing** to review transitions. Select **Follow score** to follow the PDF during playback. A fresh scan can replace previous recognition results.

Run `python -m pip install pymupdf` in the Python that starts the server so notes under 8va and 8vb lines are read at the octave that sounds, and short last lines are read.

If the PDF displays without notes, confirm the executable path and try a clear, straight scan. For difficult passages, an exported MusicXML file usually preserves more information. The server processes temporary recognition files on the PC and limits each Audiveris run to seven minutes.

## 4. Optional local AI coach

Install [Ollama for Windows](https://ollama.com/download/windows), start it and run

```powershell
ollama pull qwen3-vl:4b-instruct
ollama list
```

Use the exact Instruct tag. The model download is roughly 3.3 GB. Keep Ollama bound to loopback. The desktop server uses port 11434 by default. For an existing private instance on a different port, set the matching port before starting Ivory Studio.

```powershell
$env:IVORY_OLLAMA_PORT = '11439'
python server/host.py
```

Open **Coach** and try **Practice tips**. Run `ollama ps` during a request to check GPU use. An idle model may unload. The coach sends structured passage data to Ollama on the host PC. **Check PDF passage** also includes an image crop. No OpenAI API key is needed. Verify suggestions against the printed score.

## 5. Optional recording to sheet music

**Record** turns a solo piano recording into a score. It needs [ffmpeg](https://ffmpeg.org/download.html) on PATH, [Python 3.11](https://www.python.org/downloads/windows/) and several GB of disk space for its own Python environment. An NVIDIA GPU makes it much faster.

```powershell
$listen = "$env:LOCALAPPDATA\Ivory Studio\listen\venv"
py -3.11 -m venv $listen
$py = "$listen\Scripts\python.exe"
& $py -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu126
& $py -m pip install numpy scipy soxr soundfile pretty-midi mir-eval pydub tqdm torch-optimizer moduleconf einops rotary-embedding-torch matplotlib verovio pymupdf fonttools
& $py -m pip install --no-deps transkun beat-this
```

To keep the environment elsewhere, set `IVORY_LISTEN_PYTHON` to its python.exe before starting the server. The first recording downloads the beat model. Recordings are processed on the PC, and the browser asks for microphone access.

**Verify** by choosing **Record → Choose an audio file** with a short piano recording. The score opens when it is ready, and **Save PDF** exports it.

## 6. Optional Android companion

The companion loads the web app from your PC and sends USB MIDI input to it through the app UI. It needs the PC running. Each build is configured for one private PC IPv4 address and its own TLS certificate.

### Build on the PC

Install the following tools on Windows.

- [PowerShell 7](https://github.com/PowerShell/PowerShell/releases) and a [JDK 17](https://learn.microsoft.com/java/openjdk/download) with java, javac, jar and keytool on PATH.
- [Android Studio](https://developer.android.com/studio) or the command-line SDK. In SDK Manager install Android SDK Platform 35 and Build-Tools 35.0.0.
- OpenSSL 3, available in Git for Windows under `C:\Program Files\Git\usr\bin\openssl.exe`.

Use `ipconfig` to identify your active LAN IPv4 address. Give the PC a stable address with a DHCP reservation. Replace **192.168.50.22** below with your PC's address. Set ANDROID_HOME to the actual SDK directory.

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:IVORY_TABLET_IP = '192.168.50.22'
./scripts/Build-Tablet.ps1 -Address $env:IVORY_TABLET_IP -OpenSSL 'C:\Program Files\Git\usr\bin\openssl.exe'
python server/host.py
```

The script creates a signed **build/Ivory-Connect.apk** and verifies its signature. It generates a TLS key and certificate and a local APK signing key under `.local/`. Keep this directory private, including the password file. Back up the signing key and password securely if you want to install future updates. The build uses a new signing identity on a fresh checkout. An APK signed with another key cannot update an existing installation in place.

### Pair the tablet

1. Transfer the APK to an Android 8 or newer tablet and install it. Keep Android System WebView up to date.
2. Put the tablet and PC on the same trusted network. The server accepts tablet clients in the PC's IPv4 /24 only. If required, allow inbound TCP 18766 only from the trusted subnet. Do not forward the port on your router or expose Ollama.
3. On the PC open **Coach → Pair tablet**. Pairing works without Ollama.
4. Open **Ivory Connect** and enter the eight digits within five minutes. The code allows five attempts. Up to five tablets can stay paired.
5. Connect your piano to the tablet with a USB data cable or OTG adapter. Import the sheet on the tablet. The desktop and tablet do not automatically sync saved songs.

Behind a reverse proxy, also set `IVORY_PROXY_IP` (the proxy's address) and `IVORY_PROXY_HOST` (the host name it forwards) so the tablet port accepts that host name.

Paired tablets stay paired after a restart; a hash of each pairing is kept in `.local/paired.json`. Set IVORY_TABLET_IP again in a new terminal. To disable tablet access, omit the variable when starting the server. To disconnect every tablet, select **Coach → Disconnect tablet** on the PC.

If the address changes or the two-year certificate expires, move just `.local/lan.key` and `.local/ivory.pem` to a secure backup location, rebuild with the new address, reinstall the APK and restart the host. Keep the APK signing files unchanged. The private certificate is trusted only by the companion. Do not bypass browser certificate warnings.

## Running the tests

The server tests use Python's standard library. For the JavaScript tests install [Node.js](https://nodejs.org/) 22 or newer. No npm packages are required.

```powershell
python -m unittest discover -s tests -v
node tests/duet-test.js
node tests/timing-test.js
node tests/testband.js
node tests/checkstrings.js
python tests/tie-test.py
python tests/notate-test.py
python tests/transpose-test.py
python tests/ottava-test.py
```

With the recording environment installed, also run `tests/engrave-test.py` with its Python.

These tests use generated inputs, a bundled MusicXML fixture and simulated MIDI/audio events. They do not verify speaker quality, a physical piano, or tablet hardware.
