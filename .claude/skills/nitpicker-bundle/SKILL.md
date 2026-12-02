---
name: nitpicker-bundle
description: Use whenever you must read, summarise or split into issues a nitpicker feedback bundle, a directory (usually under .feedback/) or the .zip the recorder downloads (bin/process, bin/at and bin/replay unpack a .zip to .feedback/<bundle-id>/ themselves), with transcript.md, events.jsonl, elements.jsonl, crops/ and keyframes/. It says which files to open, in which order, how to query one moment with bin/at, how to read the markers and low-confidence words, how to group the session into issues, what layout to write, and what the bundle cannot tell you.
---

# Reading a nitpicker bundle

A bundle is one recorded session: a developer talks while moving the cursor over a page and pressing a hotkey on
"exactly this" (a marker). Read only what the job needs. Run every `bin/` command from the repository root.
A bundle is a directory, or a `.zip` that the tools unpack on first use (`bin/process ~/Downloads/<bundle-id>.zip` creates `.feedback/<bundle-id>/`; afterwards pass that directory, the tools refuse to unpack over it). Run `bin/process` before reading when the bundle has no `transcript.md`. If `bin/process` exits 2 asking for a language, relay it to the user and do not guess a code.

## Map of the bundle (sizes for a 3-minute session)

| File | Holds | Size | For issue work |
|---|---|---|---|
| `transcript.md` | speech, markers, page changes, typing, one line each | 4 KB | read in full, first |
| `crops/sNNN.png`, `crops/mNNN.png` | about 480x320 picture around the cursor (red cross), one per speech segment with a cursor hint and one per marker | 830 KB (30 files) | only the ones in question |
| `keyframes/NNNN.webp` (older bundles: `.png`) | screenshots of the screen over time, lossy WebP | about 5 MB (81 files; 21 MB as PNG) | only a file named by `bin/at` |
| `elements.jsonl` | dictionary of element ids: tag, text, role, `ariaLabel`, `path` (CSS path), `section`, `position` | 104 KB | through `bin/at`, or one id lookup |
| `events.jsonl`, `samples.jsonl` | raw events (nav, scroll, type, markers) and cursor samples | 28 KB, 216 KB | skip; `bin/at` reads them |
| `session.json` | start URL, start time, duration | 4 KB | skip; the transcript head repeats it |
| `audio.webm`, `words.json`, `storage.jsonl` | audio, word timing, cookie and storage names | 1 MB, 12 KB, 4 KB | skip |
| `replay-<mm-ss.d>.png` | output of `bin/replay`, if someone ran it | - | skip |

Never run `ls -la` on the bundle root and never list or open `keyframes/` wholesale: 81 file names are noise.

## Reading order

1. Read `transcript.md` in full. Note each marker `★[mNNN mm:ss.d · <hint>]`, its time and the sentence around it.
2. Run `bin/at <bundle> --markers` once: one tab-separated line per marker (`id`, time, url, innermost element id,
   tag, text, CSS path, crop file, segment id; the crop and segment may be empty). It answers most questions; do not
   call `bin/at` per marker. For any other moment (or a marker's neighbours, trail, typing), run
   `bin/at <bundle> <mm:ss.d>` (also `h:mm:ss.d` or seconds; optional
   `--min-dwell ms`). It prints one JSON line with:
   - `url`, `page` (page number in the session, as in element ids `e1-...`), `viewport`, `scroll`, `cursor`;
   - `stack`: elements under the cursor, innermost first, each with `id`, `tag`, `text`, `role`, `ariaLabel`, `path`
     (CSS path), `section` (often null), `position`, `r` (x, y, width, height);
   - `near`: neighbouring elements, same fields;
   - `trail`: where the cursor dwelt in the 3 s before to 1 s after (`id`, `from`, `to`, `hint`);
   - `typed`: text typed in that window; `keyframe`: `{file, t}` of the latest screenshot; `crop`: path of the crop
     or null (a marker's time gives its `crops/mNNN.png`, with or without speech); `segment`: the speech segment (`id`, `start`, `end`, `text`) or null.
   The innermost element in `stack` is usually the one meant; check `near` and `trail` when it is a wrapper.
3. Open a crop only for a marker or segment whose problem you cannot judge from the text. Open the `keyframe` file
   from `bin/at` only when the crop cannot show the problem (the whole layout, something outside the 480x320 area).
4. To look up an element id without `jq`:
   `python3 -c "import json,sys;[print(l) for l in open(sys.argv[1]) if json.loads(l)['id']==sys.argv[2]]" <bundle>/elements.jsonl e1-126`
   Do not script lookups for many ids: `bin/at` already joins them.

## Signals and pitfalls

- Markers are the developer's "exactly this" and outrank the segment's `kursor:` hint, which is only where the cursor
  dwelt longest. The hint is often a wrong section or one of several similar inputs.
- One segment can span many markers and topics (a 27 s segment may hold three issues). Cut it at the markers and at
  the sentence boundaries, and take the time range of an issue from its marker times and `bin/at` `segment`.
- `[nav mm:ss.d <url>]` lines lag the click slightly. For the page of a marker take the url from `--markers` or
  `bin/at`, not from the nearest `[nav]` line. A `#anchor` url (`/#pricing`) may be a stale anchor from an earlier
  click: the page is the same, so name the section from the element and the speech, not from the anchor.
- A marker with no speech belongs to the nearest related speech (the previous or next sentence about the same
  element or section). Say so in the index. Speech that stops mid-sentence at a marker or at the end of the
  session is cut off: quote what is there and mark the gap, do not complete it.
- Remarks about the whole site (an accessibility or WCAG audit, "all pages") are one issue of their own with
  the markers as examples, not attached to a single element.
- `[?word]` is a low-confidence word: interpret it from context (`[?wca] [?-ki]` meant WCAG). Do not quote it as heard.
- `[typed ...]` and `[checked ... on|off]` lines are usually actions (filling a form to show it, ticking consent to
  reach the next screen), not remarks. A password-like field shows only that something was typed.
- A crop with the cursor in empty space (segment hint on a background) says nothing; trust the markers.

## Splitting into issues

- Group by problem, not by time. One problem at two moments (the same step numbers on two pages) is one issue; one
  moment with two problems is two issues.
- Quote the speech that states the problem; keep the speaker's language (`words.json` `language`).
- Do not turn into issues: test text typed to demonstrate a field, consent ticks, navigation, thinking aloud with no
  request. List each in the index under a heading "not turned into an issue" with the time and the reason.

## Output layout

```
<out>/index.md
<out>/NN-short-slug/issue.md
<out>/NN-short-slug/<only the images this issue needs>.png
```

`index.md`, in the speaker's language (`words.json` `language`; headings and table labels too): title with the session id and site; a table
`Nr | Title | Pages | Time ranges` (an issue may span several pages and several time ranges: list all); the folder names; the section of
items not turned into issues, each with a reason (including markers without speech and read `[?word]`s).

`issue.md`, in the speaker's language (`words.json` `language`; translate the labels below; `Pages` and `Time` may hold several entries):
```
# <title: the problem, stated as the developer would>

- Pages: <URL(s) from bin/at, with the section name>
- Time: <mm:ss.d – mm:ss.d from the markers> (<segment and marker ids>)
- Speech (sNNN): "<quoted sentence>"
- Elements: <id "text", tag, CSS path from bin/at>; for repeated elements list ids and give one path with the pattern
- Expected: <what the developer wants; mark it as an inference when they did not say it>
- Images:
  - mNNN.png: <one line on what it shows>
```
Copy into the issue folder only the crops (or one keyframe) that show the problem, one line each in `Images`.
Typically 2-3 images per issue, not every crop of the session.

## What the bundle cannot tell

- Computed styles: colour, background, contrast ratio, font family and size are not recorded. For contrast, font or
  spacing issues describe what the crop shows, and write that the developer must read the actual values on the page
  (the CSS path identifies the element).
- Content of iframes and shadow DOM: only the top frame is recorded. An embedded calendar (for example Google) has
  no elements in the dictionary; the issue names the iframe's section and says its content must be checked on the page.
- Server-side state and HttpOnly cookies, so a replayed page (`bin/replay <bundle> <time>`) may differ from the
  recording.
