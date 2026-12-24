# Ivory Studio

Practice piano with a USB MIDI keyboard, follow a score as it plays, move any piece to another key, or record a solo piano piece and get its sheet music. Ivory Studio runs on your PC and opens in a browser. An optional Android companion connects to the same PC over your home network.

## First run on Windows

Install [Python](https://www.python.org/downloads/windows/) 3.11 or newer and [Git](https://git-scm.com/downloads/win). Open PowerShell and run

```powershell
git clone https://github.com/herms14/ivory-studio.git
Set-Location ivory-studio
python server/host.py
```

Open [Ivory Studio on this PC](http://127.0.0.1:18765/) in Chrome or Edge. Keep the terminal open. Press Ctrl+C to stop the server. On later runs you can double-click **Start.cmd** and open the same link.

The basic app uses the Python standard library and bundled browser libraries. It needs no npm install, GPU, API key, or subscription. For PDF reading, recording to sheet music, the local AI coach, and tablet setup, follow the **[local installation guide](docs/INSTALL.md)**.

## Screenshots

The score in these screenshots is Erik Satie's *Gymnopédie No. 1* (public domain), written down by the app from a piano recording.

**Practice view.** The score, the next note and the keyboard share one screen. Amber marks what to play next. Playback, tempo and key stay in the bar at the bottom, and Setup, Band, Practice and Coach open beside the music when you need them.

![Practice view in the dark theme with the score, next note, keyboard and Key menu](docs/screenshots/overview.png)

| Light theme | Band panel |
| --- | --- |
| ![Practice view in the light theme](docs/screenshots/light.png) | ![Band panel with a volume for each instrument, groove and drum fills](docs/screenshots/band.png) |

**Play along.** Time starts on your first note, and the band follows your tempo and waits when you wait.

![Notes flowing toward the keyboard in the event horizon view](docs/screenshots/play-along.png)

**Record music.** The sheet music appears while you record a solo piano piece, and can be saved as a PDF.

![Recording dialog with sheet music being written](docs/screenshots/record.png)

**Save it your way.** Before saving a recording's sheet music, set the title, choose another key, or write an easier arrangement with the tune and a simple left hand.

![Save dialog with title, arrangement and key](docs/screenshots/save.png)

| Countdown | Full screen |
| --- | --- |
| ![Five-second countdown over the two-page spread](docs/screenshots/countdown.png) | ![Two pages in full screen with the current notes highlighted](docs/screenshots/fullscreen.png) |

| Library | Geek mode |
| --- | --- |
| ![Library dialog with a saved score](docs/screenshots/library.png) | ![Live GPU, audio and harmony readings during playback](docs/screenshots/geek.png) |

## Try a lesson

1. Select **Five fingers** and click **Listen**. Play C4 through G4 and back using **A S D F G F D S A**, or connect your digital piano and click **Connect USB MIDI**.
2. Open the **More** menu (⋯) and click **Rhythm demo** to hear independent voices, a dotted quarter, a tie and a rest. Import your own MusicXML or compressed MXL score for more practice.
3. Select **Violin duet demo**, open **Practice → Violin duet**, and press **Play violin**. The app counts you in and plays the selected violin line while you play piano. Set **Violin BPM** independently or use **Match piano**. Restart playback after changing tempo.
4. Open the **Key** menu beside the tempo and choose another key. The notes to play move with it. The entry without a number brings the original back.

## Score and practice tools

| Tool | What it does |
| --- | --- |
| PDF import | Uses Audiveris on the PC to read a printed score. Pages Audiveris cannot read are skipped instead of failing the whole score. Notes under 8va and 8vb lines are read at the octave that sounds. Follow score highlights mapped notes and turns pages. |
| Play along | The band enters on your first note, follows your tempo and holds under your pauses. Play both hands or leave one to the app. Works with MIDI, on-screen keys or a microphone. A ribbon shows how well each bar is remembered and can train the weakest ones. |
| Record music | Optional. Transcribes a solo piano recording (microphone or audio file) into a score and PDF, with a live preview while you record. Before saving, set the title, change the key or choose an easier arrangement. Runs on your PC. See the [installation guide](docs/INSTALL.md#5-optional-recording-to-sheet-music). |
| Change the key | The **Key** menu beside the tempo (in **Setup** on a phone) transposes the open piece. Notes, playback, band and sheet music follow, and the original can be brought back. Lessons and MusicXML change at once. PDFs and recordings are engraved again on the PC, which needs the [recording environment](docs/INSTALL.md#5-optional-recording-to-sheet-music). |
| Check bar timing | Flags and adjusts some overlong measures. Toggle corrections off to compare the original reading. |
| Alto sax | Generates a printable E♭ treble-clef part. Choose the source voice and octave if the automatic selection misses the tune. |
| Accompaniment | Mix grand piano (Salamander samples), sampled strings (soprano melody, backing chords or both, with their own entry bar), drums, bass and sampled acoustic guitar (strummed, fingerpicked or groove style, optionally voiced so the top string follows the alto line). Grooves include pop, rock and ballads such as Romantic ballad, Slow 6/8 soul, Brush ballad and Power ballad, with selectable fills. Bass and guitar only accompany. Mute piano to play the lead yourself. |
| Band entrance | Start the band at a chosen bar or on cue (pedal, lowest A0 or highest C8 key, Enter or **Cue band**), so you can play a solo intro first. |
| Full screen | Listen and Duet count down 5 seconds and go full screen with only the music. Auto pages shows two pages side by side in landscape. |
| Library | Every imported score is saved in the browser with its recognized notes, so it opens instantly next time. The server also caches readings. |
| Geek mode | Shows live stats: Audiveris page progress, local model tokens per second, GPU load and VRAM (NVIDIA), audio voices, detected chords and MIDI input. |
| Local coach | Uses an optional local Ollama model for practice advice, questions, arrangement ideas and experimental PDF passage review. |

## Limitations and storage

- Score recognition can miss notes, rests, ties and instrument labels. Check the reading against the original. Playback follows written order without expanding repeats. Generated backing and sax parts are estimates.
- A transposed PDF is engraved from what was read, so any reading mistakes carry over. Chord names, dynamics, accents and most text are left out. The first change can take a few minutes if the PDF has to be read again.
- Octave lines are found by their "8" and dashes. Unusual markings can be missed.
- Regular practice checks pitches at your own pace. Duet mode runs at a fixed tempo and compares MIDI attacks to the scheduled piano notes. It treats the other parts as piano.
- The local model can misread staff positions. Its advice never edits the score. It does not listen to the room.
- Recorded sheet music is an estimate. Check rhythm, hands and free-tempo passages. It is made for solo piano.
- The browser keeps imported scores in its Library (IndexedDB). The server caches readings in `server/cache` and the notes heard in recordings in `server/heard`. Delete those folders to clear them. The PC and tablet have separate browser storage. Keep your original scores.
- Use trusted files on a private network. The desktop server listens on loopback by default. This is a local practice app, not a public hosting service.

## Source layout

- `web/` contains the browser UI, audio scheduling, notation and practice tools.
- `server/` contains the Python host, MusicXML reader, Audiveris integration, recording transcription, sheet music engraving, transposing and optional coach.
- `android/` contains the Android companion with native USB MIDI input.
- `scripts/` contains Windows setup and tablet build scripts.
- `tests/` contains import, playback, arrangement, notation and transposing checks. See [running the tests](docs/INSTALL.md#running-the-tests).

## Third-party components

Piano playback uses the [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) samples by Alexander Holm (CC BY 3.0) in `web/piano`. Guitar and string playback use the steel-string guitar and string ensemble samples from the FluidR3 GM SoundFont by Frank Wen (CC BY 3.0) in `web/guitar` and `web/strings`. The browser bundles [PDF.js](https://github.com/mozilla/pdf.js) 5.4.624 ([Apache 2.0](web/LICENSE)) and [abcjs](https://github.com/paulrosen/abcjs) 6.5.2 ([MIT](web/abcjs-license.md)). Recording uses [Transkun](https://github.com/Yujia-Yan/Transkun), [Beat This!](https://github.com/CPJKU/beat_this), [Verovio](https://www.verovio.org/) and [PyMuPDF](https://pymupdf.readthedocs.io/) from a separate Python environment. Those packages, Audiveris, Ollama, model weights and Android build tools are installed separately. Their respective licenses apply.
