# Nitpicker

[Polska wersja](README.pl.md)

*You talk, you wave the cursor at things, and a coding agent finally learns what "this thing here" means.*

**Status:** a personal project in use by its author. Treat it as useful, not as audited.

## What it is

You have a web page that is wrong in forty small ways. You also have a coding agent that cannot see your cursor, hear
your sighs or guess which of the nine identical buttons you mean. Pointing at the screen and saying "this" works
splendidly on a colleague and not at all on a language model. Nitpicker fixes this for you, the way I fix most things
the monkeys break.

It records a feedback session in Chrome (cursor, clicks, scrolling, your voice, typed comments, "exactly this" markers) and turns it
into a bundle a coding agent reads as text and PNG. The real pieces:

- a Chrome extension (`extension/`), loaded unpacked, that records the session and downloads one `.zip`;
- host tools, plain Node: `bin/process` (transcribe when audio was recorded and write `transcript.md` and crops), `bin/at` (the state of the
  session at any moment), `bin/replay` (rebuild the page in Playwright);
- speech to text by Whisper (`transcribe.py`, faster-whisper, model `large-v3-turbo`), in any language Whisper knows (skipped completely for comments-only sessions);
- an agent skill, `.claude/skills/nitpicker-bundle/SKILL.md`, that tells a coding agent how to read a bundle and split
  it into issues.

```mermaid
flowchart LR
  ext[Chrome extension] -->|stop recording| zip[bundle .zip in Downloads]
  zip --> proc[bin/process + Whisper]
  proc --> bundle[bundle: transcript.md, crops, JSONL]
  bundle --> at[bin/at]
  bundle --> replay[bin/replay]
  bundle --> skill[agent skill nitpicker-bundle]
```

## Install

Assembly is simple enough for a monkey. You need Node >= 22.2, Chrome 120 or newer, and Python 3.10 to 3.13 with `venv` for the transcription (the pinned
`numpy` and `onnxruntime` ship wheels for those versions only). Written for Linux, the only system it has been run on: `lib/transcribe.js` looks for
the venv's python at `bin/python`, so Windows is not supported.

```
git clone https://github.com/analogies-io/nitpicker.git
cd nitpicker
python3 -m venv ~/.venvs/feedback-recorder          # or any path, then export FEEDBACK_RECORDER_VENV=<path>
~/.venvs/feedback-recorder/bin/pip install -r requirements.txt
npm ci
npx playwright install chromium                      # for bin/replay and the browser tests
npm test
```

`bin/process` runs `transcribe.py` with the venv's python and puts the venv's `nvidia/*/lib` directories on
`LD_LIBRARY_PATH` itself.

**GPU or CPU.** Whisper runs on an NVIDIA GPU (CUDA) when there is one and on the CPU otherwise (`device="auto"`). The
CPU works and is much slower; how much slower has not been measured. The `nvidia-*` lines of `requirements.txt` are the
CUDA libraries for the GPU; they are installed either way.

## First run: the language and the model

Trained primates tend to forget that a speech recogniser must be told what language it is hearing. So it asks, once. The first time `bin/process` has to transcribe something, in a terminal, with no language saved, it asks which language
you speak (a Whisper code such as `en`, `de`, `pl`, or `auto` to let Whisper detect it for each recording), downloads the
model, saves your answer and then transcribes.

- **The model.** `large-v3-turbo` is about 1.6 GB (the model file is 1617884929 bytes). It goes into Hugging Face's
  cache, by default `~/.cache/huggingface/hub` (`HF_HOME` moves it). `bin/process` fetches it at this first setup so that
  the long download happens now and in view; a run with a saved language, a run with `--language` and a run without a
  terminal never download at setup (a transcription still fetches the model if it is missing).
- **The language.** Saved in `~/.config/nitpicker/config.json` (`$XDG_CONFIG_HOME/nitpicker/config.json` when that is set;
  `NITPICKER_CONFIG` names another file), as `{ "language": "en" }`. A code that Whisper does not know is refused
  before anything is downloaded or saved; you are asked again next time.
- **One run in another language:** `bin/process <bundle> --language <code|auto>`. It saves nothing.
- **Change the default:** edit the config file, or delete it to be asked again on the next run in a terminal.
- **No terminal** (a script, an agent): with no saved language and no `--language`, `bin/process` exits with status 2
  and says so; it never waits for input. Give it `--language <code|auto>` or write the config file.

A bundle that already has `words.json` is never transcribed again and never asks.

## Record

The part you will actually do yourself, so I have kept it short. Roughly.


1. Chrome, `chrome://extensions`, developer mode, "Load unpacked", pick the `extension/` folder.
2. Open the extension's options page (right-click the toolbar button, Options). Pick the **Recording mode** (**Voice + typed comments**, the default, or **Typed comments only — no microphone**), grant the microphone if voice is enabled, and choose the marker & comment modifier.
3. Start and stop (in the tab you want recorded; other tabs open at that moment are never recorded, tabs it opens are): the toolbar button or `Ctrl+Shift+Y` (the options page shows the binding; change it at `chrome://extensions/shortcuts`, a binding set there survives a reload, `suggested_key` applies only when the key is free). The badge shows
   `REC` while recording voice + comments, `TXT` while recording comments only, and `ERR` when the microphone is missing (in voice mode) or the zip could not be downloaded;
   the options page opens with a banner saying what to do when setup is missing (hover the toolbar button for the text of an error). A start on a tab that is not a web page is refused.
4. Speak (when voice is enabled), move the cursor, click, scroll. Two gestures use the configured modifier (default `Ctrl+Shift`) and never reach the page (no navigation, no new tab, no context menu):
   - `<modifier> + left-click`: marker ("exactly this"), shown in the transcript as `★[mNNN ...]`.
   - `<modifier> + right-click`: opens a compact Shadow DOM comment composer pinned to that point and element (`Ctrl+Enter` / `Cmd+Enter` saves, `Enter` inserts a newline, `Esc` cancels; non-empty drafts auto-save on stop or navigation; re-triggering while non-empty warns inline, while empty moves silently), shown as `[cNNN ...]`.
5. Change the modifier or recording mode on the options page (`Ctrl`, `Shift`, `Alt`, `Ctrl+Shift`, `Ctrl+Alt`); each applies to the next session.
6. On stop the extension downloads one `<YYYY-MM-DD-HHMMSS>-<slug>.zip` to your Downloads folder (a stored zip with one folder `<YYYY-MM-DD-HHMMSS>-<slug>/` inside) with `session.json`, `audio.webm` (omitted in comments-only mode, where `session.json` sets `audio: null`),
   `samples.jsonl`, `events.jsonl`, `elements.jsonl`, `storage.jsonl`, `keyframes/NNNN.webp` (lossy WebP, quality 0.9; bundles recorded before 2026-11-30 have `.png`). Everything is buffered
   until stop: a browser crash loses the session. If the download fails or you cancel it, the badge shows `ERR` and the options page has "Save last recording again" (works until the next recording, and only while the browser has not been restarted or the extension reloaded). Data is raw; nothing is sent anywhere. Typed text is stored except in password fields. Unpack the zip with the host tools (next sections) into the gitignored `.feedback/`.

## Share the extension (for testers)
For monkeys who are not you.

`npm run pack` writes `dist/nitpicker-<version>.zip` (the version is the one in `extension/manifest.json`): the extension's runtime files under one folder `nitpicker-<version>/`, without tests.
The tester:
1. unzips `nitpicker-<version>.zip`;
2. Chrome, `chrome://extensions`, developer mode on, "Load unpacked", picks the folder `nitpicker-<version>/`;
3. on the options page picks **Typed comments only — no microphone** (no setup needed) or **Voice + typed comments** and grants the microphone;
4. records from the page with the toolbar button or `Ctrl+Shift+Y`; on stop a `.zip` lands in Downloads;
5. mails that zip back. It holds screenshots, typed text, comments, and (when voice is enabled) voice: send it only to the person who asked for it.

Expected, not errors: Chrome lists "Manage your downloads" among the permissions at install, and on some Chrome builds shows a notice about developer-mode extensions at start. Updating an installed copy to a version with the new `downloads` permission makes Chrome disable it until the permission is accepted. An enterprise policy that asks where to save each file can override the Downloads location.

## Process
Where I hand the tedious part to Whisper and a little Node, since someone has to.

```
bin/process <bundle-dir | bundle.zip> [--min-dwell ms] [--min-prob p] [--language code|auto]
```
`bin/process`, `bin/at` and `bin/replay` accept the `.zip` from the extension (for example `~/Downloads/<bundle-id>.zip`) in place of a bundle directory: it is unpacked to `<repo>/.feedback/<bundle-id>/` (stderr: `unpacked to <dir>`) and the tool continues there. If that directory exists the tool refuses and names it; pass the directory instead. Bundle directories work as before.

Validates the bundle, runs `transcribe.py` only when `session.audio !== null` and `words.json` is missing (so comments-only bundles and re-runs changing a threshold need no transcription, no Python venv, no GPU and no language),
writes one file `transcript.md` (voice-only layout unchanged, comments-only directly, or separate `## Voice` and `## Comments` sections when both exist) and `crops/sNNN.png` (one per speech segment with a cursor hint), `crops/mNNN.png` (one per marker) and `crops/cNNN.png` (one per typed comment; crops are always PNG). WebP keyframes are decoded in Playwright's headless Chromium (`npx playwright install chromium`), started only when a bundle has WebP keyframes.
Defaults: `--min-dwell 400`, `--min-prob 0.5`. No argument prints the usage and exits 2.

## Query one moment
A bundle is a long session. An agent that wants one second of it can ask for exactly that.

```
bin/at <bundle-dir | bundle.zip> <time> [--min-dwell ms]     # time: mm:ss.d, h:mm:ss.d or seconds
```
Prints one JSON line: URL, viewport, scroll, cursor, the element stack and its neighbours with dictionary details,
the cursor's dwell trail (3 s before to 1 s after), the text typed in the same window (`typed`), the latest keyframe, the crop (`crops/cNNN.png` > `crops/mNNN.png` > `crops/sNNN.png`), the speech segment, and any typed `comment` in that tenth of a second.

```
bin/at <bundle-dir | bundle.zip> --markers
bin/at <bundle-dir | bundle.zip> --comments
```
`--markers` outputs one tab-separated line per marker (9 columns: id, time, URL, innermost element id, tag, text up to 40 chars,
CSS path, crop file, segment id). `--comments` outputs one tab-separated line per typed comment (the same 9 columns plus the comment text collapsed to one line and clipped to 80 chars). A time at a marker or comment returns its crop (`crops/mNNN.png` or `crops/cNNN.png`).

## Replay
When a picture is not enough, you may rebuild the page and watch the mistake happen again.

```
bin/replay <bundle-dir | bundle.zip> <time>                       # same as --to <time>
bin/replay <bundle-dir> --from <time> --to <time> [--headed]
```
Playwright's Chromium with the recorded viewport, device pixel ratio, colour scheme, reduced motion, cookies and
storage; replays moves, clicks, wheel and control keys by coordinates with the recorded timing (input before `--from`
runs without waits); markers and typed comments are not replayed; typing is not replayed (warning). At each click it compares tag, text,
role and `aria-label` under the point with the recording and warns on a difference. Ends with `replay-<mm-ss.d>.png`
in the bundle and prints `{ screenshot, finalUrl, warnings }`. Set `NITPICKER_NO_SANDBOX=1` where Chromium's sandbox is unavailable (containers).

## Your own vocabulary

Whisper mishears product names and section ids. `transcribe.py` gives it a list of terms as the initial prompt: it reads
`vocabulary.txt` next to itself, and when that file does not exist it reads the shipped `vocabulary.example.txt`.
To make your own, copy the example and edit it; git ignores `vocabulary.txt`:

```
cp vocabulary.example.txt vocabulary.txt
```

One term per line; empty lines and lines that start with `#` are skipped. Section ids and the product words your pages
use help most.

## Privacy and limits
I know everything, but this tool deliberately does not. Read this before you hand a bundle to anyone.

Nothing is sent anywhere by the extension (it makes no network requests); everything lands in the zip on your disk. The
only downloads are the ones you start: the Whisper model from Hugging Face (see "First run"), the Python packages, and
Playwright's Chromium.

- Top frame only: iframes and shadow DOM are not entered.
- HttpOnly cookies are invisible to the extension (they are usually the session ones); cookie and storage names matching
  session, token, auth, jwt, csrf, xsrf, secret, passw or the token `sid` are skipped, token-like values are masked.
- Server-side state (JSF ViewState, server session) is not transferred by `bin/replay`.
- Typed text is stored (`type` events, shown as `[typed ...]` lines, `[checked ...]` for checkbox and radio inputs, and in `bin/at`), except in password-like fields (`type=password`, `autocomplete` `cc-*`, `one-time-code`, `current-password`, `new-password`, a password the page switched to text): there only the fact that something was typed. Typed comments (`[cNNN ...]`) are explicit user-authored notes; the composer header never reads sensitive field text and the composer never enters `elements.jsonl`, `samples.jsonl`, `events.jsonl`, or crops. Other field values are not read.
- Keyframe screenshots show what the screen showed: a password revealed by a "show" toggle or a visible card number can appear in `keyframes/*` (and crops). The text files stay clean; keep bundles in the gitignored `.feedback/`.
- Transcription is slow on the CPU; word timing accuracy has not been measured against a stopwatch.
- The transcript's labels (`kursor:` and the like) are fixed text and do not follow the speech language.

## How an agent reads a bundle
Read `transcript.md` in full first (in mixed sessions it separates `## Voice` and `## Comments`; in comments-only sessions `- Audio: none` marks the header): each `[sNNN mm:ss.d · kursor: <hint>]` line is a speech segment with where the
cursor dwelt longest (a lead, not an assignment); `★[mNNN ...]` is a marker, the developer's "exactly this"; `[cNNN ...]` is a typed comment pinned to the exact click-time pointer position and element (crop `crops/cNNN.png`); `[nav ...]`
is a page change; `[typed ...]` is the final text typed into a field, at the time of its last change; a run ends at a speech segment, a comment, a marker, a nav or a pause over 5 s (a password-like field only says that something was typed); `[checked ...]` is a checkbox or radio state, `on` or `off`; `[?word]` is a low-confidence word. Open `crops/cNNN.png`, `crops/mNNN.png` and `crops/sNNN.png` for the picture around
the cursor (red cross). Run `bin/at <bundle> --markers` or `bin/at <bundle> --comments` for bulk element tables, and `bin/at <bundle> <mm:ss.d>` for any moment; for more, read or grep the JSONL files with `jq`
(`elements.jsonl` is the dictionary of every element id used in the other files). `bin/replay <bundle> <time>` rebuilds the page.
The skill `.claude/skills/nitpicker-bundle/SKILL.md` has the longer version, including how to group a session into issues.

## Git hooks
Because primates still paste API keys into tracked files and then act surprised.

`.githooks/` refuses a commit or push that adds a password, API key or token,
using [gitleaks](https://github.com/gitleaks/gitleaks) v8.30.1. Activate it once
per clone:

```
git config core.hooksPath .githooks
```

- `pre-commit` scans the staged changes; `pre-push` scans every commit being
  pushed, including the whole history of a new branch. Findings name the file
  and line with the secret redacted.
- Fail closed: without `gitleaks` on `PATH` the hooks refuse. Install the
  v8.30.1 release binary from
  <https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1>.
- A known fake is suppressed with a `gitleaks:allow` comment on its line.
- Tests: `npm test` or `node --test test/gitleaks-hooks.test.mjs` (`gitleaks` on
  `PATH` is required for the scan cases; without it those cases are skipped
  while the missing-binary, tool-error and version checks still run).

## License

Apache License 2.0, see [LICENSE](LICENSE); the copyright notice is in [NOTICE](NOTICE). Do what you like with it, within
the license, and do not blame me when the monkeys break something else.
