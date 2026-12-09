# Show the module's firmware version and offer updates

**Status (2026-12-09):** implemented, tested on the server with real modules and merged
into `WebConfigRP2354`. Written against `WebConfigRP2354` at `48d2fe9`; line
numbers in the sections below refer to that commit.

| Step | State |
|---|---|
| Command 27 request, decode, connect sequence (section 1, 2) | Done (`js/firmwareNotice.js`, `sysexMgt.js`) |
| Ignore device number `0x7F` from firmware 1.2 to 1.3 RC1 | Done |
| `firmwareStatus()` and reading `firmware/version.json` (section 3) | Done |
| Version in the banner, update notice under it, RP2350 warning (section 4) | Done |
| Hardcoded "V1.3" and "firmware 1.2" removed; Teensy device byte `0x0A` | Done |
| `decodeFirmwareInfo()` / `firmwareStatus()` against the test table (section 5) | Passed in Node |
| Browser test on the server with real modules, old and current firmware (section 5, "On hardware") | Passed 2026-12-09 |
| Merge `FirmwareUpdateNotice` into `WebConfigRP2354` | Done |
| Installation instructions and User Manual links | **Pending**, from the team |

**Temporary:** the MIDI Thing 2 download link opens the public GitHub release page
(`releaseUrl` in `RELEASE_FILES`, `firmwareNotice.js`), currently `v1.3_RC8`, and must be
edited with each release. A permanent system comes with the upload plan. MIDI Thingy
(RP2354) downloads the `.uf2` from `firmware/` as described in section 3.

## Changed 2026-12-08: the firmware now reports its chip

**Read this if you saw the earlier version of this document.** The rest of the document
already includes the change.

**Why:** `THING_mode` 4 covers both RP2354 production units and RP2350 early boards, and
only the first may install the release `.uf2`.

**What the module sends:** the firmware info reply (command 27) has one more byte at the
end, after the commit text, and its layout version is now **2**.

| Chip byte | Meaning |
|---|---|
| 0 | Unknown or not given |
| 1 | RP2350 |
| 2 | RP2354 |
| 3 | Teensy 4.0 |
| 4 and up | Reserved for future chips |

**What to do in the editor:**

1. `decodeFirmwareInfo()`: also return `chip` (section 1). Read it only when the layout
   version is 2 or higher; otherwise it is 0.
2. Update notice, chip **1**: announce the new version but give **no download link**; the
   board must be built from source.
3. Update notice, any other value: as before. Keep the RP2350 warning for `THING_mode` 4,
   including with chip 2.
4. Test with replies **D** and **E** (section 5). Replies A, B and C have new bytes, so
   replace any copies you made.

**What does not change:** the request, the connect sequence, `firmwareStatus()` and
`version.json`. Do not compare chip numbers or require a known one.

**Two limits:**

- The chip is the one the firmware was **built for**, not one detected on the board. An
  RP2354 build installed on an RP2350 board reports 2, hence the warning in step 3.
- Release **1.3-RC8** sends layout 1, with no chip byte. The byte arrives with the first
  release after it.

The reply has been checked on RP2350, RP2354 and Teensy 4.0 boards.

## Changed 2026-12-09: the page reads the release's `version.json`

**Read this if you saw an earlier version of this document.** The rest already includes it.

- There is no hand-edited `latest.json`. The page reads `firmware/version.json`, the file
  the release workflow attaches to each GitHub release, copied to the server unchanged
  with the release's firmware files (section 3).
- The download file name is derived from the version, the same way `release_info.py`
  names the files.
- No release notes link: `version.json` has none.
- Firmware up to 1.3 RC1 answers the Identity Request with `0x7F` in the device number
  byte; the editor must ignore it (section 2).

## What to build

This covers **detecting** the firmware version and telling the user about updates.
[FIRMWARE_UPLOAD_PLAN.md](FIRMWARE_UPLOAD_PLAN.md) covers **installing** them from the
page. Both read the release's `version.json` from `firmware/` (section 3). Until the
uploader exists, the notice offers a download link.

When a module connects, the editor should:

1. Show which firmware it runs, e.g. `1.3 RC8 (0a1b2c3)`.
2. Show an **"update available"** notice, with a download link, when that firmware is older
   than the latest published release.
3. Still work exactly as today with older firmware.

The firmware side is done: modules answer a new SysEx request, and a release workflow
builds the downloadable files. The firmware
repository's test tool, `web-editor/`, already sends the request and can be used as a
reference.

## Which modules get updates

The Identity Reply the editor already reads carries `THING_mode` (byte 6).

| `THING_mode` | Module | Built by the release workflow |
|---|---|---|
| 4 | MIDI Thingy (RP2354) | `MidiThingyRP_2354_v<version>.uf2` |
| 2 | MIDIThing v2 (Teensy 4.0) | `MIDIThing2_v<version>.hex` |
| 3 | `MIDITHINGY` Teensy build | nothing; any file has to be built by hand |

**Offer an update only to `THING_mode` 2 and 4,** the modules the workflow builds. The
page derives their file names from the version (section 3), so a change to the workflow's
naming (`.github/scripts/release_info.py`) must be made in the page too.

> ### ⚠ RP2350 boards
>
> Release `.uf2` files are for **production units (RP2354) only**. Some early developers
> and beta testers have RP2350 boards, and both report `THING_mode` 4. The firmware info
> has a **chip** byte (section 1) that says which chip the running firmware was *built
> for*:
>
> - **Chip 1 (RP2350):** do not offer the `.uf2`. Say that a newer version exists and that
>   this board must be built from source.
> - **Chip 2 (RP2354), or not given:** offer it, and always show this next to the download
>   link, here and on any download page:
>
>   *"This firmware is for production units (RP2354). If you have an early developer or
>   beta board with an RP2350, do not install it; build from source instead."*
>
> The warning stays even for chip 2: the module does not detect its chip, so an RP2350
> board running an RP2354 build reports 2. Release 1.3-RC8 and older firmware give no
> chip.

## 1. The request and the reply

The request is General command **27**, with the data ignored by the module:

```
F0 7D <device> 00 1B 03 00 00 00 F7
```

The reply has the same header, then the length of the encoded data, then the data in the
usual 7-bit encoding. `_decodeSysEx()` already handles it. The decoded bytes are:

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | Layout version, currently 2 (1 has no chip byte). Ignore extra trailing bytes from newer layouts |
| 1 | 1 | `THING_mode` |
| 2 | 1 | Save layout version |
| 3 | 1 | Major |
| 4 | 1 | Minor |
| 5 | 2 | Build number, little endian. 0 = unknown |
| 7 | 8 | Unique chip ID |
| 15 | 1 | Label length `L` (0-24) |
| 16 | L | Label, ASCII. Free text, may be empty |
| 16+L | 1 | Commit length `C` (0-16) |
| 17+L | C | Commit, ASCII. Ends in `-dirty` for a developer's modified build |
| 17+L+C | 1 | Chip, layout 2 and later: 0 = unknown, 1 = RP2350, 2 = RP2354, 3 = Teensy 4.0. Higher numbers are for future chips |

Changes needed:

- `dataStructures.js`: add `const REQ_FIRMWARE_INFO = 27;` and, in `SYSEX_OBJ[GENERAL]`
  (around line 594), `[REQ_FIRMWARE_INFO]: { index: 27, type: "Uint16", length: 2 },`.
  The entry is needed to send the request, and so that `_processGeneralSysex()` does not
  discard the reply. As for `MAPPING_DEFAULT_SINGLE_PAR`, its type and length do not
  describe the reply.
- `sysexMgt.js`, `_processGeneralSysex()`: add `case 27` that decodes `data`:

```js
// Returns null for a truncated reply.
function decodeFirmwareInfo(raw) {
  let pos = 15; // end of the fixed part
  const text = () => {
    const len = raw[pos++];
    if (len === undefined || pos + len > raw.length) return null;
    const s = String.fromCharCode(...raw.slice(pos, pos + len));
    pos += len;
    return s;
  };
  if (raw.length < pos) return null;
  const label  = text();
  const commit = label === null ? null : text();
  if (commit === null) return null;
  return {
    thingMode: raw[1], major: raw[3], minor: raw[4], build: raw[5] | (raw[6] << 8),
    chipId: Array.from(raw.slice(7, 15), x => x.toString(16).padStart(2, '0')).join(':'),
    label, commit,
    chip: raw[0] >= 2 ? raw[pos] ?? 0 : 0, // 0 = not given
  };
}
```

## 2. Connect sequence

Today both connect paths call `sendIdentityRequest(requestConfig)`: `initMidi.js:172`
(page load) and `domScripts.js:90` (user picks a device). The new order is:

1. Identity Request, as today.
2. If a reply arrived, send command 27 and wait **up to 300 ms** for the answer.
3. Then `requestConfig()`. Do not send the two requests at the same time.

Three outcomes must be told apart:

| Identity Reply | Firmware info | Meaning |
|---|---|---|
| yes | yes | Compare versions (section 3) |
| yes | no, after 300 ms | Firmware older than this feature: **out of date** |
| no | not requested | Connection problem, very old firmware, or not a MIDI Thing: **show no notice** |

The upload plan's Firmware section lets the user pick the module by hand in the last case.

For this, `sendIdentityRequest()` (`sysexMgt.js:172-217`) must tell its callback whether a
reply really arrived, since the callback also runs from the 500 ms fallback timer: call
`cb(thingMode)` from the reply handler and `cb(null)` from the timer and the "no output"
path. The `THING_mode` is needed to pick the release file when old firmware sends no
firmware info.

**Old firmware's Identity Reply.** Up to 1.3 RC1 the firmware puts `0x7F` ("disregard
channel") in the device number byte. Taking it as device 7 makes the editor drop every
later reply from device 0, so no ports are shown. Ignore a value above 7 and keep the
device number estimated from the device name; that firmware has no device numbers.

Keep these two existing guarantees:

- `requestConfig()` runs **exactly once** per connect (see the comment at
  `sysexMgt.js:38-47`: two overlapping config requests corrupted the UI).
- If the user switches device while you are waiting, drop the old result (for instance
  with a counter that each connect increments).

Clear the shown version and any notice at the start of each connect.

## 3. Deciding whether to show an update

### `version.json`

`src/firmware/version.json`: the file the release workflow attaches to the GitHub release
(`.github/scripts/version_json.py`), copied unchanged. One version for all modules. The
GitHub API cannot be used while the firmware repository is private.

```json
{"major": 1, "minor": 3, "label": "RC8", "build": 848, "commit": "0d9a558"}
```

**Publishing a release on the website:** copy `version.json` and the release's firmware
files into `firmware/`, unchanged. Upload the firmware files first and `version.json`
last, so the page never links to a file that isn't there yet.

```
/firmware/version.json
/firmware/MIDIThing2_v1.3-RC8.hex
/firmware/MidiThingyRP_2354_v1.3-RC8.uf2
```

- The file name is derived from the version as `release_info.py` does it:
  `<prefix>_v<major>.<minor>[-<label>].<ext>`, with the label's characters other than
  `A-Z a-z 0-9 _ -` replaced by `_` and `_`/`-` trimmed from both ends. Prefix and extension:
  `MIDIThing2` / `.hex` for `THING_mode` 2, `MidiThingyRP_2354` / `.uf2` for 4.
- The version to compare with is the whole file, but only for `THING_mode` 2 and 4.
- The download link is `new URL(fileName, versionJsonUrl)`. Exception for now: MIDI Thing 2 links to the
  GitHub release page instead (see Status at the top).
- Fetch with `{ cache: 'no-store' }`. The no-cache rule in `src/.htaccess` only covers
  `.js` and `.css`.
- No file, invalid JSON (no integer `major`/`minor`), or another `THING_mode`: **show no
  notice**. The version display still
  works.
- **Publish only a release that answers command 27.** Otherwise modules running it would
  be told they are out of date forever.

### Comparison rule, first match wins

```js
// info: decoded reply, or null for firmware without command 27
// latest: version.json if the release has a file for this THING_mode, else undefined
function firmwareStatus(info, latest) {
  if (info && info.commit.endsWith('-dirty')) return 'development';
  if (!latest) return 'unknown';
  if (!info) return 'update';
  const version = (info.major - latest.major) || (info.minor - latest.minor);
  if (version < 0) return 'update';
  if (version > 0) return 'development';
  if (info.build && latest.build) {
    if (info.build < latest.build) return 'update';
    if (info.build > latest.build) return 'development';
  }
  return 'current';
}
```

Only `'update'` shows a notice. **Never compare labels**: they are free text. The build
number is what orders `1.3 RC1` before `1.3 RC8`.

## 4. What the user sees

- **Version:** `<major>.<minor>[ <label>] (<commit>)`, e.g. `1.3 RC8 (0a1b2c3)` or
  `1.4 (4d5e6f7)`. Put it in its own element: `activateMidiThingy()` rewrites `#title` on
  every connect and window resize.
- **Update notice:** latest version, download link, and the RP2350
  warning for mode 4 (no download link for chip 1, see above). It should not block the page, so avoid `showModal()`; the stale-files
  warning in `index.php` is a good model for how it behaves (non-blocking, closable),
  **but not for where it goes**. That warning is pinned to the bottom centre of the window
  with the highest z-index, so two notices there would cover each other, e.g. when an
  editor update and a firmware release go out together. Keep the bottom of the window for
  "reload the editor" and put the update notice anywhere else, e.g. a line under the
  banner. The exact place doesn't matter for now: the editor will be redesigned later.
- **If the notice's code is a new entry module** loaded from `index.php`, add it to the
  imports in `js/bootCheck.js`, so a failure to load it shows the "editor did not load
  correctly" warning. Modules imported from an existing entry module are already covered.
- **After updating,** the user must reload the editor (see
  `STATUS_AND_FIRMWARE_COMPAT.md`). Say so in the notice.
- **Insert the label and commit with `textContent`,** not `innerHTML`: they come from the
  device.
- **Remove the hardcoded versions:** "firmware 1.2" in the Credits text
  (`domScripts.js:729`) and "V1.3" in the title (`banner.php:22`, `domScripts.js:157`).
- **Optional:** when several modules are connected, show the last few digits of the chip
  ID to tell them apart.

### Small related fix

`sysexMgt.js:21` and `domScripts.js:108` use device byte `0x09` for the Teensy module; the
correct value is `0x0A`. The firmware ignores these bits when receiving, so nothing is
broken today.

## 5. Testing

### Sample replies

Made-up chip ID and commits. Feed them to `onSysexReceive({ data })`.

**A.** RP2354, `1.3 RC8`, build 900, commit `0a1b2c3`

```
F0 7E 00 06 02 7D 04 07 01 23 45 67 09 2B F7
F0 7D 0C 00 1B 20 02 02 04 07 01 03 04 03 07 01 23 45 67 09 2B 4D 40 6F 03 52 43 38 07 30 00 61 31 62 32 63 33 02 F7
```

**B.** Teensy, `1.4` with no label, build 950, commit `4d5e6f7`

```
F0 7E 00 06 02 7D 02 07 01 23 45 67 09 2B F7
F0 7D 0A 00 1B 1D 02 02 02 07 01 04 36 03 07 01 23 45 67 09 2B 4D 40 6F 00 07 34 64 35 65 00 36 66 37 03 F7
```

**C.** As A, but commit `0a1b2c3-dirty`

```
F0 7E 00 06 02 7D 04 07 01 23 45 67 09 2B F7
F0 7D 0C 00 1B 27 02 02 04 07 01 03 04 03 07 01 23 45 67 09 2B 4D 40 6F 03 52 43 38 0D 30 00 61 31 62 32 63 33 2D 00 64 69 72 74 79 02 F7
```

**D.** As A, but built for RP2350

```
F0 7E 00 06 02 7D 04 07 01 23 45 67 09 2B F7
F0 7D 0C 00 1B 20 02 02 04 07 01 03 04 03 07 01 23 45 67 09 2B 4D 40 6F 03 52 43 38 07 30 00 61 31 62 32 63 33 01 F7
```

**E.** As A, but layout 1 (release 1.3-RC8, no chip byte)

```
F0 7E 00 06 02 7D 04 07 01 23 45 67 09 2B F7
F0 7D 0C 00 1B 1F 02 01 04 07 01 03 04 03 07 01 23 45 67 09 2B 4D 40 6F 03 52 43 38 07 30 00 61 31 62 32 63 33 F7
```

In each pair the first message is the Identity Reply, the second the firmware info.

### With simulated replies

| Reply | `version.json` | Expected |
|---|---|---|
| A | 1.4, build 950 | Update notice, with the RP2350 warning |
| A | 1.3, build 950 | Update notice (same version, older build) |
| A | 1.3, build 900 | No notice |
| A | 1.3, build 850 | No notice (module is newer) |
| A | 1.2, build 950 | No notice (module is newer) |
| D | 1.4, build 950 | Update notice without a download link |
| E | 1.4, build 950 | Update notice, with link and RP2350 warning |
| B | 1.4, build 950 | No notice |
| C | 1.4, build 950 | No notice, shown as a development build |
| A's identity only | 1.4, build 950 | Update notice after 300 ms, config still loads |
| nothing | 1.4, build 950 | No notice |
| identity with `THING_mode` 3, no firmware info | any | No notice |
| A | file missing | Version shown, no notice |

### On hardware

- New firmware: version shown, no notice when it matches `version.json`.
- Old firmware: notice appears, configuration still loads (also with 1.2 and 1.3 RC1,
  which send `0x7F` in the Identity Reply). The module may flash its
  "unrecognised SysEx" LED once; that is expected.
- Two modules connected: switching between them updates the version and notice.

## Needed from the firmware/release team

- Who uploads releases to the server (upload plan, section 6).
- For each release, `version.json` and the firmware files copied from the GitHub release
  to the server (section 3).
- Installation instructions to link from the notice, one for the `.uf2` and one for the
  `.hex`.
- The User Manual link, still a placeholder in the Credits text.
