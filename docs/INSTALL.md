# Installing Ivory Studio locally

Start with the browser app on the PC. Add only the optional components you plan to use. Run the commands below in PowerShell on Windows, from the repository root unless otherwise noted.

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

## 6. Optional: open it on another device

Ivory Studio is a browser app, so a tablet or second computer needs nothing installed. The PC must be running, and both must be on the same trusted network. Browsers allow the microphone and USB MIDI only over HTTPS with a certificate the device trusts, so the server needs one for the PC's address.

1. Use `ipconfig` to find the PC's IPv4 address and give it a DHCP reservation. Replace **192.168.50.22** below with it.
2. Create a certificate, for example with [mkcert](https://github.com/FiloSottile/mkcert), and install the mkcert root certificate on the other device.

   ```powershell
   New-Item -ItemType Directory -Force .local
   mkcert -cert-file .local/ivory.pem -key-file .local/lan.key 192.168.50.22
   ```

3. Start the server with that address. Set the variable again in each new terminal.

   ```powershell
   $env:IVORY_LAN_IP = '192.168.50.22'
   python server/host.py
   ```

4. On the PC open **Coach → Pair a device**. Pairing works without Ollama.
5. On the other device open **https://192.168.50.22:18766/** and enter the eight digits within five minutes. The code allows five attempts. Up to five devices can stay paired.

The server accepts clients in the PC's IPv4 /24 only. If required, allow inbound TCP 18766 only from the trusted subnet. Do not forward the port on your router or expose Ollama. Keep `.local/` private and do not bypass browser certificate warnings.

USB MIDI needs a browser with Web MIDI, such as Chrome or Edge. In other browsers use the on-screen keys or the microphone. Each browser keeps its own Library.

Behind a reverse proxy, also set `IVORY_PROXY_IP` (the proxy's address) and `IVORY_PROXY_HOST` (the host name it forwards) so the server accepts that host name. The proxy can then hold the trusted certificate.

Paired devices stay paired after a restart; a hash of each pairing is kept in `.local/paired.json`. To turn network access off, start the server without the variable. To disconnect every device, select **Coach → Disconnect all devices** on the PC.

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

These tests use generated inputs, a bundled MusicXML fixture and simulated MIDI/audio events. They do not verify speaker quality, a physical piano, or a real tablet.
