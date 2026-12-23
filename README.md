# Ivory Studio

Practice piano with a USB MIDI keyboard, follow a score as it plays, or play the piano part alongside a written violin line. Ivory Studio runs on your PC and opens in a browser. An optional Android companion connects to the same PC over your home network.

## First run on Windows

Install [Python](https://www.python.org/downloads/windows/) 3.11 or newer and [Git](https://git-scm.com/downloads/win). Open PowerShell and run

```powershell
git clone https://github.com/herms14/ivory-studio.git
Set-Location ivory-studio
python server/host.py
```

Open [Ivory Studio on this PC](http://127.0.0.1:18765/) in Chrome or Edge. Keep the terminal open. Press Ctrl+C to stop the server. On later runs you can double-click **Start.cmd** and open the same link.

The basic app uses the Python standard library and bundled browser libraries. It needs no npm install, GPU, API key, or subscription. For PDF reading, the local AI coach, and tablet setup, follow the **[local installation guide](docs/INSTALL.md)**.

## Try a lesson

1. Select **Five fingers** and click **Listen**. Play C4 through G4 and back using **A S D F G F D S A**, or connect your digital piano and click **Connect USB MIDI**.
2. Click **Rhythm demo** to hear independent voices, a dotted quarter, a tie and a rest. Import your own MusicXML or compressed MXL score for more practice.
3. Select **Violin duet demo**, open **Violin duet**, and press **Play violin**. The app counts you in and plays the selected violin line while you play piano. Set **Violin BPM** independently or use **Match piano**. Restart playback after changing tempo.

## Score and practice tools

| Tool | What it does |
| --- | --- |
| PDF import | Uses Audiveris on the PC to read a printed score. Pages Audiveris cannot read are skipped instead of failing the whole score. Follow score highlights mapped notes and turns pages. |
| Check bar timing | Flags and adjusts some overlong measures. Toggle corrections off to compare the original reading. |
| Alto sax | Generates a printable E♭ treble-clef part. Choose the source voice and octave if the automatic selection misses the tune. |
| Accompaniment | Mix grand piano (Salamander samples), strings, drums, bass and acoustic guitar (strummed, fingerpicked or groove style). Grooves include pop, rock and ballads such as Romantic ballad, Slow 6/8 soul, Brush ballad and Power ballad, with selectable fills. Bass and guitar only accompany. Mute piano to play the lead yourself. |
| Band entrance | Start the band at a chosen bar or on cue (pedal, lowest A0 or highest C8 key, Enter or 🥁 Cue), so you can play a solo intro first. |
| Full screen | Listen and Duet count down 5 seconds and go full screen with only the music. Auto pages shows two pages side by side in landscape. |
| Library | Every imported score is saved in the browser with its recognized notes, so it opens instantly next time. The server also caches readings. |
| Geek mode | 🤓 Geek shows live stats: Audiveris page progress, local model tokens per second, GPU load and VRAM (NVIDIA), audio voices, detected chords and MIDI input. |
| Local coach | Uses an optional local Ollama model for practice advice, questions, arrangement ideas and experimental PDF passage review. |

## Limitations and storage

- Score recognition can miss notes, rests, ties and instrument labels. Check the reading against the original. Playback follows written order without expanding repeats. Generated backing and sax parts are estimates.
- Regular practice checks pitches at your own pace. Duet mode runs at a fixed tempo and compares MIDI attacks to the scheduled piano notes. It treats the other parts as piano.
- The local model can misread staff positions. Its advice never edits the score. It does not listen to the room.
- The browser keeps imported scores in its 📚 Library (IndexedDB). The server caches readings in `server/cache`. The PC and tablet have separate browser storage. Keep your original scores.
- Use trusted files on a private network. The desktop server listens on loopback by default. This is a local practice app, not a public hosting service.

## Source layout

- `web/` contains the browser UI, audio scheduling, notation and practice tools.
- `server/` contains the Python host, MusicXML reader, Audiveris integration and optional coach.
- `android/` contains the Android companion with native USB MIDI input.
- `scripts/` contains Windows setup and tablet build scripts.
- `tests/` contains import, playback and arrangement checks. See [running the tests](docs/INSTALL.md#running-the-tests).

## Third-party components

Piano playback uses the [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) samples by Alexander Holm (CC BY 3.0) in `web/piano`. The browser bundles [PDF.js](https://github.com/mozilla/pdf.js) 5.4.624 ([Apache 2.0](web/LICENSE)) and [abcjs](https://github.com/paulrosen/abcjs) 6.5.2 ([MIT](web/abcjs-license.md)). Audiveris, Ollama, model weights and Android build tools are installed separately. Their respective licenses apply.
