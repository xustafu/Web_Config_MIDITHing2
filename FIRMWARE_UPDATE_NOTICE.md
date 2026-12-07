# Show the module's firmware version and offer updates

**Status:** to be implemented. Written against branch `WebConfigRP2354` at `48d2fe9`; line
numbers refer to that commit.

## What to build

This covers **detecting** the firmware version and telling the user about updates.
[FIRMWARE_UPLOAD_PLAN.md](FIRMWARE_UPLOAD_PLAN.md) covers **installing** them from the
page. The `latest.json` format and the folder it lives in are the ones defined there
(section 2.1). Until the uploader exists, the notice offers a download link.

When a module connects, the editor should:

1. Show which firmware it runs, e.g. `1.3 RC8 (0a1b2c3)`.
2. Show an **"update available"** notice, with a download link, when that firmware is older
   than the latest published release.
3. Still work exactly as today with older firmware.

The firmware side is done (firmware repository, branch `FWVersionID`): modules answer a
new SysEx request, and a release workflow builds the downloadable files. The firmware
repository's test tool, `web-editor/`, already sends the request and can be used as a
reference.

## Which modules get updates

The Identity Reply the editor already reads carries `THING_mode` (byte 6).

| `THING_mode` | Module | Built by the release workflow |
|---|---|---|
| 4 | MIDI Thingy (RP2354) | `MidiThingyRP_2354_v<version>.uf2` |
| 2 | MIDIThing v2 (Teensy 4.0) | `MIDITHING_V2_b4_v<version>.hex` |
| 3 | `MIDITHINGY` Teensy build | nothing; any file has to be built by hand |

**Offer an update only to a `THING_mode` listed in `latest.json`.** The file names come
from `latest.json`, so the page does not depend on how the workflow names them.

> ### ⚠ RP2350 boards
>
> Release `.uf2` files are for **production units (RP2354) only**. Some early developers
> and beta testers have RP2350 boards, and **the editor cannot tell them apart**: both
> report `THING_mode` 4. So for mode 4, always show this next to the download link, here
> and on any download page:
>
> *"This firmware is for production units (RP2354). If you have an early developer or beta
> board with an RP2350, do not install it; build from source instead."*

## 1. The request and the reply

The request is General command **27**, with the data ignored by the module:

```
F0 7D <device> 00 1B 03 00 00 00 F7
```

The reply has the same header, then the length of the encoded data, then the data in the
usual 7-bit encoding. `_decodeSysEx()` already handles it. The decoded bytes are:

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | Layout version, currently 1. Ignore extra trailing bytes from newer layouts |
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
path. The `THING_mode` is needed to pick the `latest.json` entry when old firmware sends
no firmware info.

Keep these two existing guarantees:

- `requestConfig()` runs **exactly once** per connect (see the comment at
  `sysexMgt.js:38-47`: two overlapping config requests corrupted the UI).
- If the user switches device while you are waiting, drop the old result (for instance
  with a counter that each connect increments).

Clear the shown version and any notice at the start of each connect.

## 3. Deciding whether to show an update

### `latest.json`

`src/firmware/latest.json`, in the format of the upload plan: one version for all modules,
and the file for each `THING_mode` under `models`. The GitHub API cannot be used while the
firmware repository is private.

```json
{
  "version": { "major": 1, "minor": 4, "label": "", "build": 950, "commit": "4d5e6f7" },
  "date": "2027-01-15",
  "notes": "Short text, or a link to the release notes",
  "models": {
    "2": { "file": "MIDIThing2_v1.4.hex",        "size": 249856, "sha256": "..." },
    "4": { "file": "MidiThingyRP_2354_v1.4.uf2", "size": 612352, "sha256": "..." }
  }
}
```

- The version to compare with is `version`, but only if `models[THING_mode]` exists:
  `const latest = json.models?.[thingMode] ? json.version : undefined;`
- The download link is `new URL(json.models[thingMode].file, latestJsonUrl)`.
- Fetch with `{ cache: 'no-store' }`. The no-cache rule in `src/.htaccess` only covers
  `.js` and `.css`.
- No file, invalid JSON, or no model entry: **show no notice**. The version display still
  works.
- **Publish only a release that answers command 27.** Otherwise modules running it would
  be told they are out of date forever.

### Comparison rule, first match wins

```js
// info: decoded reply, or null for firmware without command 27
// latest: json.version if json.models has this THING_mode, else undefined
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
- **Update notice:** latest version, download link, release notes link, and the RP2350
  warning for mode 4. It should not block the page, so avoid `showModal()`; the stale-files
  warning in `index.php` is a good model.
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
F0 7D 0C 00 1B 1F 02 01 04 07 01 03 04 03 07 01 23 45 67 09 2B 4D 40 6F 03 52 43 38 07 30 00 61 31 62 32 63 33 F7
```

**B.** Teensy, `1.4` with no label, build 950, commit `4d5e6f7`

```
F0 7E 00 06 02 7D 02 07 01 23 45 67 09 2B F7
F0 7D 0A 00 1B 1C 02 01 02 07 01 04 36 03 07 01 23 45 67 09 2B 4D 40 6F 00 07 34 64 35 65 00 36 66 37 F7
```

**C.** As A, but commit `0a1b2c3-dirty`

```
F0 7E 00 06 02 7D 04 07 01 23 45 67 09 2B F7
F0 7D 0C 00 1B 26 02 01 04 07 01 03 04 03 07 01 23 45 67 09 2B 4D 40 6F 03 52 43 38 0D 30 00 61 31 62 32 63 33 2D 00 64 69 72 74 79 F7
```

In each pair the first message is the Identity Reply, the second the firmware info.

### With simulated replies

`models` lists `THING_mode` 2 and 4.

| Reply | `latest.json` version | Expected |
|---|---|---|
| A | 1.4, build 950 | Update notice, with the RP2350 warning |
| A | 1.3, build 950 | Update notice (same version, older build) |
| A | 1.3, build 900 | No notice |
| A | 1.3, build 850 | No notice (module is newer) |
| A | 1.2, build 950 | No notice (module is newer) |
| B | 1.4, build 950 | No notice |
| C | 1.4, build 950 | No notice, shown as a development build |
| A's identity only | 1.4, build 950 | Update notice after 300 ms, config still loads |
| nothing | 1.4, build 950 | No notice |
| identity with `THING_mode` 3, no firmware info | any | No notice |
| A | file missing | Version shown, no notice |

### On hardware

- New firmware: version shown, no notice when it matches `latest.json`.
- Old firmware: notice appears, configuration still loads. The module may flash its
  "unrecognised SysEx" LED once; that is expected.
- Two modules connected: switching between them updates the version and notice.

## Needed from the firmware/release team

- Who uploads releases to the server (upload plan, section 6).
- The `build` and `commit` values for `latest.json`: they are in the release run's log, on
  the line `Firmware version: ..., build N, commit ...`.
- Installation instructions to link from the notice, one for the `.uf2` and one for the
  `.hex`.
- The User Manual link, still a placeholder in the Credits text.
