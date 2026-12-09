# Firmware Upload from the Web Editor

> **Status (2026-12-09):** in progress on branch `FirmwareUpload`. The update notice is
> done and merged (status table at the top of the notice); its MIDI Thing 2 link points at
> the GitHub release page, by hand, until this plan replaces it.
>
> **Order of work:**
> 1. MIDI Thing V2 (Teensy), steps 1–3 of section 7, driven from an internal test page
>    (`fwtest.php`, not linked from the editor) so the site can be tested internally.
> 2. MIDI Thingy (RP2354), the same steps (section 8.9, steps 1–4), on the same test page.
> 3. Once both work and the final look and feel is decided: the Firmware card in the
>    Global screen for both modules (section 1.1, section 7 step 5), and the test page is
>    removed.
>
> | Step (section 7) | State |
> |---|---|
> | 1. `intelHex.js` + `checkImage()` | Done; Node test passes (RC8 accepted; UF2, Teensy 4.1, damaged, truncated, out-of-range files refused) |
> | 2. Reboot + connect (`teensyLoader.js`, `fwtest.php`) | Tested 2026-12-09, Chrome on Windows: 134-baud reboot, HID chooser, Teensy 4.0 check |
> | 3. Write + restart | Tested 2026-12-09: RC8 → RC5 → RC8, version confirmed after reload, presets kept; 241 blocks in 2.3 s; cable pulled mid-write, module back in update mode on replug, finished with Connect + Write |
> | Choose firmware + Start update on the test page (section 3.7) | Tested 2026-12-09 on the server, Chrome on Windows: works. Serial port remembered; module in update mode **not** remembered, its chooser opens by itself every time (no Continue needed); about 8 s from Start to done |
> | RP2354: `uf2.js` check (8.9 step 1) | Done; Node test passes (RC8 accepted: 1148 blocks, 72 sectors; RP2040, RISC-V, Teensy `.hex`, truncated, duplicate, damaged and out-of-range files refused) |
> | RP2354: `rpLoader.js` reboot, connect, write, verify (8.9 steps 2–3) | Tested 2026-12-09, Chrome on Windows: RC8 written and verified in 5.8 s. Windows needed no driver. Chrome **remembers** the module in update mode (USB serial = 16 hex digits), so from the second update nothing is asked: no list, no Continue. First pick: Chrome reported "nothing selected" although the user picked; the page now checks for a granted device after such an error. Older firmware and back: works. Bootloader USB serial = the chip ID the firmware reports (`B56B8A956D5D7BFF` = tooltip `b5:6b:8a:95:6d:5d:7b:ff`), so the card can check it writes to the selected module. **Cable pulled mid-write: the module needed BOOTSEL to recover** (not investigated further; decided 2026-12-09: warn the user not to unplug, see 1.1) |
> | Firmware card (section 1.1) | Not started, after the final look and feel |
> **Date:** 2026-12-07, updated 2026-12-08 to build on the notice
> **Part 1:** MIDI Thing V2 (Teensy 4.0), sections 3–7
> **Part 2:** RP2354 modules (MidiThingyRP), section 8
> **Builds on:** [FIRMWARE_UPDATE_NOTICE.md](FIRMWARE_UPDATE_NOTICE.md), which covers
> **detecting** the firmware version (command 27, connect sequence, `version.json`,
> `firmwareStatus()`) and the update notice. This plan covers **installing** the update
> from the page. Where the two disagree, the notice wins, except for the RP2350 rule
> below, which is proposed as a change to the notice.

> ### RP2350 boards: handled silently
>
> Production units ship with the **RP2354**. Only a handful of RP2350 boards exist
> (developers, maybe one beta tester). They report the same `THING_mode` 4, so the page
> tells them apart with the notice's **chip byte**, but **users of production units must
> never see any of it**: no "RP2350" wording, no warning, no extra choice.
>
> | Chip byte (notice, section 1) | What the page does |
> |---|---|
> | 2 (RP2354) | Normal: version, update notice, **Update to latest**, **Upload file…** |
> | 0 (not given: release 1.3-RC8 and older, or no command 27 reply) | Same as 2: every shipped unit is an RP2354 |
> | 1 (RP2350) | As the notice says: the update notice announces the new version with **no download link** and the text *"RP2350 board: manual update needed (build from source)"*. **Update to latest** hidden. **Upload file…** still works, for builds made from source |
>
> The chip 1 text only ever appears on an RP2350 board, so it is harmless: production
> units never see it.
>
> **Change proposed to the notice:** drop the always-visible RP2350 warning next to the
> download link for chip 2 and chip 0. Every production unit would show it, about a
> board almost nobody has. Developers with an RP2350 board know not to install the
> release file; an RP2354 build installed on one by mistake reports chip 2, which is a
> developer's problem, not something to explain to every user.

---

## 1. Goal

A **Firmware** section in the web editor that:

1. shows which module is connected and which firmware it runs,
2. tells the user when a newer release exists,
3. updates the module with **one button**, using the firmware file hosted on the web
   server for the connected model (uploaded by hand at first, picked up from GitHub
   releases later; section 2).

No software to install, and no button on the module. Chrome and Edge only (the update
needs Web Serial, plus WebHID for Teensy or WebUSB for the RP module); other browsers get
a message saying so.

The firmware version query exists (command 27, see the notice), so the card can show the
running version from the start. The first version is the simple card in section 1.1;
section 4 is a possible fuller flow, to be decided once the card is in use.

### 1.1 First version: Firmware card in the Global screen

A new **FIRMWARE** card in `src/includes/global_settings.php`, in the right column below
**Save / Load Slot**, using the existing `gs-card` / `gs-slot-row` / `gs-slot-btn` /
`gs-slot-status` styles:

```
┌ FIRMWARE ──────────────────────────────────┐
│ MIDI Thing V2 · 1.3 RC8 (0a1b2c3)          │
│ Latest: 1.4                                │
│ [ Update to latest ]  [ Upload file… ]     │
│ ▓▓▓▓▓▓▓▓▓░░░░░░░░  Writing… 112 / 244      │
│ status / error text                        │
└────────────────────────────────────────────┘
```

- **Module and version:** the model from the Identity Reply (`THING_mode`: 2 = MIDI
  Thing V2, 4 = MIDI Thingy) and the running firmware from the notice's
  `decodeFirmwareInfo()`, in the notice's format (section 4 there). Firmware without
  command 27 shows the model only.
- **Latest:** the version in `firmware/version.json` (section 2.1), only for `THING_mode`
  2 and 4. Highlighted when the notice's `firmwareStatus()` returns
  `'update'`.
- **Update to latest:** uses this model's file from the release (section 2.1), with the
  size and checksum check when `version.json` has them. Hidden for other modules and for
  RP2350 boards (rule at the top). Available when the module is current too, to reinstall.
- **Upload file…:** opens a file picker for a firmware file on the user's computer.
  - Accept only the type that matches the connected module: `.hex` for MIDI Thing V2,
    `.uf2` for MIDI Thingy. A wrong type is refused with a clear message.
  - Same image checks as the "latest" path (Teensy: section 3.3, points 1–2; RP: section 8.3),
    but no checksum, since there's nothing to compare it with.
- **Both buttons:**
  - Ask for confirmation first, like **Wipe all saves** does. The dialog suggests
    exporting the config to JSON before updating.
  - Then run the same steps: reboot into the bootloader, connect, write, reboot (Teensy:
    section 3; RP: section 8). The serial/HID/USB choosers appear in between; the status line
    says which one to pick.
  - Show progress and errors in the card. At the end, a **Reload editor** button.
  - **Warn not to unplug** (decided 2026-12-09): in the confirmation, and as a prominent
    warning for the whole update: *"DO NOT UNPLUG THE MODULE, switch off its power or close
    this page until it says Done."* An MIDI Thingy cut off mid-write needed its BOOTSEL
    button to recover in testing (8.7).
- **Disabled, with the reason as a tooltip, when:** no module is identified (no Identity
  Reply); the browser lacks the needed APIs (only Chrome and Edge have them);
  `version.json` can't be loaded (only **Update to latest**). **Open point:** the notice
  expects this plan to let the user pick the module by hand when there is no Identity
  Reply (section 4), while section 3.3 says never let the user choose. To settle with
  the firmware developer; the first card simply stays disabled.
- **All text the user sees** (card, dialogs, status line, errors) names the module, never
  the chip. Exceptions: the RP2350 board's own notice (rule at the top), and names the
  browser or the operating system shows that the page can't change (section 8.1).

---

## 2. Where the firmware files come from

Two phases:

- **Phase 1 (start here): manual.** Whoever makes a release copies the GitHub release's
  `version.json` and firmware files, unchanged, to the web server.
- **Phase 2 (future): automatic.** The server picks up the latest GitHub release by
  itself (section 2.2).

**The page reads one URL, `firmware/version.json`, in the same format in both phases,**
and finds the firmware files next to it. Moving to phase 2 changes the server only, not
the page. Same file and rules as the notice (section 3 there).

### 2.1 Phase 1: manual upload

**Files on the server**, folder `src/firmware/` (served as `/firmware/`), all three taken
unchanged from the GitHub release:

```
/firmware/version.json
/firmware/MIDIThing2_v1.3-RC8.hex
/firmware/MidiThingyRP_2354_v1.3-RC8.uf2
```

**`version.json`** is written by the release workflow (`.github/scripts/version_json.py`):
the version all modules report, since **every release has one version shared by all
modules**, built from the same commit. The workflow refuses to build if the two firmware
files don't report the same version, build and commit.

```json
{"major": 1, "minor": 3, "label": "RC8", "build": 848, "commit": "0d9a558"}
```

**File names** are derived from it the way the workflow names them
(`.github/scripts/release_info.py`): `<prefix>_v<major>.<minor>[-<label>].<ext>`, with
`MIDIThing2` / `.hex` for `THING_mode` 2 and `MidiThingyRP_2354` / `.uf2` for 4 (notice,
section 3, for the exact rule). The page resolves the name relative to the
`version.json` URL, so phase 2 can serve the files from elsewhere without a page change.
The version is in every name, so a new release never overwrites a file a user might be
downloading, and old files stay available.

**Only these two modules get updates.** Any other `THING_mode`, such as the old
MIDIThingy Teensy hardware (3), gets no firmware card actions at all: the card shows the
module and version only. There is no file for RP2350 boards.

**Size and checksum: proposed addition to the release workflow.** `version.json` doesn't
carry them yet, so the page can't tell a truncated upload, or a file replaced by
mistake, from the real one. Proposal for `version_json.py`: add each firmware file's size
and SHA-256, keyed by file name, with the version fields unchanged so the notice keeps
working:

```json
{"major": 1, "minor": 3, "label": "RC8", "build": 848, "commit": "0d9a558",
 "files": {"MIDIThing2_v1.3-RC8.hex":        {"size": 702861, "sha256": "..."},
           "MidiThingyRP_2354_v1.3-RC8.uf2": {"size": 587776, "sha256": "..."}}}
```

The page checks `size` and `sha256` (`crypto.subtle.digest`) on the downloaded file when
`files` has an entry for it and refuses to continue if either doesn't match. Without it,
**Update to latest** relies on the image checks alone (Teensy: section 3.3; RP: section
8.3, plus the read-back verify in 8.4).

**Release procedure:**

1. Download `version.json` and the two firmware files from the GitHub release.
   Don't rename or edit them.
2. Upload the **firmware files first and `version.json` last**, so the page never points
   at a file that isn't there yet.
3. Open the website and check that the Firmware card shows the new version. Update one
   module of each type.

Publish only a release that answers the firmware version query (command 27, notice
section 3); otherwise modules running it would be told they are out of date forever.

**Caching:** the page fetches `version.json` with `cache: 'no-store'` (and the server
should send `Cache-Control: no-cache` for it), so users see a new release immediately.
Firmware files can be cached forever, since their names never change content.

**Rollback:** upload the previous release's `version.json` again. Its firmware files are
still on the server.

### 2.2 Phase 2 (future): latest release grabbed from GitHub

Once the firmware repo (`xustafu/MidiThing2`) is public, the server can offer its **latest
GitHub release** without any manual upload.

#### 2.2.1 What a release contains

A tag push (`v1.4`, `v1.4-RC1`...) runs the release workflow in the firmware repo. It
already builds and attaches (notice, "Which modules get updates"):

| Env | `THING_mode` | Release file |
|---|---|---|
| `MIDITHING_V2_b4` | 2 | `MIDIThing2_v1.4.hex` |
| `MidiThingyRP_2354` | 4 | `MidiThingyRP_2354_v1.4.uf2` |
| *(all)* | | `version.json` |

- `version.json` carries what the GitHub release data doesn't: the firmware's own
  version fields, so the website can compare them with what the module reports
  (section 2.1).

**Which release users get:** GitHub's "latest release" skips drafts and releases marked
**pre-release**. Publish RCs and test builds as pre-releases: they stay downloadable from
GitHub for testers, but the website never offers them. **Rollback:** marking a bad release
as pre-release (or deleting it) makes the previous one "latest" again, with no website
change.

#### 2.2.2 Why the server has to fetch the files (checked 2026-12-07)

Tested against a public repo with release files (Koromix/tytools):

| Request | Browser can read it? |
|---|---|
| `api.github.com/repos/…/releases/latest` (release info) | **Yes**: `Access-Control-Allow-Origin: *` |
| `github.com/…/releases/download/…` (`browser_download_url`) | **No**: no CORS header |
| `api.github.com/…/releases/assets/<id>` with `Accept: application/octet-stream` | Redirect allowed, but the final host `release-assets.githubusercontent.com` sends **no CORS header** → blocked |

So the browser can see which release is latest, but **can't download the firmware file
from GitHub**. The server fetches it instead. No token is needed, since the repo is
public.

#### 2.2.3 Server side: one PHP endpoint

`src/firmware/latest.php`:

- **Returns the latest release's `version.json`** (section 2.1), from
  `https://api.github.com/repos/xustafu/MidiThing2/releases/latest`. If the release has no
  `files` block yet, it can add one from GitHub's `size` and `digest` for each asset.
  A server rewrite rule maps `firmware/version.json` to `latest.php`, so the page keeps
  the same URL.
- **Firmware files:** a second rewrite rule sends `firmware/<name>.hex|.uf2` that don't
  exist on disk to `latest.php?file=<name>`, which serves the release asset of that name
  from the website's own domain. The page's derived names keep working unchanged.
- **Cache on disk.** Release info: about 10 minutes. Unauthenticated GitHub requests are
  limited to 60 per hour per server IP, so the cache keeps us far below that however
  many users visit. Files: downloaded once per release (key = asset id) and kept.
- **Checksum:** GitHub gives each new release file a `digest` (`sha256:…`). The server
  checks the downloaded file against it. The page checks it again
  (`crypto.subtle.digest`) before touching the module. Files uploaded before GitHub
  added this field have `digest: null`; confirm it's filled on our first release.
- **GitHub unreachable:** serve the last cached release; the page still works.
- **Hosting needs:** PHP able to make outbound HTTPS requests (curl extension or
  `allow_url_fopen`) and a writable cache folder outside the web root.

---

## 3. Teensy 4.0: how the update works

Two USB devices are involved, one before and one after the reboot:

| State | USB id | Interface used | Browser API |
|---|---|---|---|
| Running MidiThing firmware (`USB_MIDI_SERIAL` build) | `16C0:0489` | CDC serial | Web Serial |
| HalfKay bootloader | `16C0:0478` | HID, usage page `0xFF9C`, usage `0x24` = Teensy 4.0 | WebHID |

`0489` comes from the Teensy core (`cores/teensy4/usb_desc.h`, `USB_MIDI_SERIAL`). The
module's custom USB names (`name.c`) change only the strings, not the id.

### 3.1 Reboot into the bootloader

Open the module's serial port at **134 baud**, then close it. The Teensy core watches
for that baud rate and jumps to the bootloader (`cores/teensy4/usb.c`, line 811,
`usb_cdc_line_coding[0] == 134`). TyTools does the same for every Teensy that has a
serial interface, which is why it never needs the PROGRAM button. Every Teensy module
already shipped has the serial interface, so **no firmware change is needed**.

```js
const port = await navigator.serial.requestPort({
  filters: [{ usbVendorId: 0x16C0, usbProductId: 0x0489 }] });
await port.open({ baudRate: 134 });
await port.close();
```

If `open()` fails, another program has the port (Arduino serial monitor, TyCommander,
Teensy Loader): tell the user to close it.

### 3.2 Connect to the bootloader

```js
let [dev] = (await navigator.hid.getDevices())
  .filter(d => d.vendorId === 0x16C0 && d.productId === 0x0478);
if (!dev) [dev] = await navigator.hid.requestDevice({
  filters: [{ vendorId: 0x16C0, productId: 0x0478, usagePage: 0xFF9C }] });
await dev.open();
```

- Check the model before writing: one of `dev.collections` must have
  `usagePage 0xFF9C`, `usage 0x24` (Teensy 4.0). Refuse anything else (`0x25` is a
  Teensy 4.1).
- `requestDevice` needs a fresh user click: Chrome won't open a second chooser from the
  same click as the serial one. So this is a second button ("Connect"), shown once the
  reboot is done. If the bootloader was already granted before, `getDevices()` finds it
  and no chooser appears.

### 3.3 Check the firmware file

Before rebooting the module (so a bad file never leaves it in the bootloader):

1. Parse the Intel HEX. Teensy 4 files use FlexSPI addresses: **subtract `0x60000000`**.
   Every data byte must fall in `0x60000000`–`0x601F0000` (flash size 2,031,616 bytes).
2. The image must start with the Teensy 4 boot header: at offset 0 the flash config
   tag `"FCFB"` (bytes `46 43 46 42`), and the flash size at offset 80 (32-bit little
   endian) must be **`0x00200000`** (2 MB, Teensy 4.0). A Teensy 4.1 image has
   `0x00800000`, a MicroMod image `0x01000000`. TyTools uses the same fields
   (`teensy_identify_models`). Checked on a current `MIDITHING_V2_b4` build: data at
   `0x60000000`–`0x6003CFFF` (244 KB), tag `FCFB`, flash size `0x00200000`,
   244 blocks, 241 of them written (3 hold only `0xFF` and are skipped; RC8 release, 2026-12-09).
3. **Right model:** the website chooses the file from the connected module's
   `THING_mode` (Identity Reply byte 6), never lets the user choose. Only MIDI Thing V2
   (mode 2) is updated; the old MIDIThingy Teensy hardware is not supported.

### 3.4 Write

Protocol from `teensy_loader_cli` and TyTools (HalfKay v3), both read for this plan:

- Block size **1024**. Each block is one HID output report of **1088 bytes**:
  - bytes 0–2: block address, 24-bit little endian (after removing `0x60000000`)
  - bytes 3–63: zero
  - bytes 64–1087: the 1024 data bytes (pad missing bytes with `0xFF`)
- Send with `dev.sendReport(0, report)`. WebHID takes the report id separately, so
  `report` is the 1088 bytes without a leading id byte. **To verify on hardware:**
  `teensy_loader_cli` writes 1089 bytes on Windows (id + 1088); WebHID should match.
- Loop over `0 … 2,031,616` in 1024-byte steps. **Always write the first block** (it
  erases the chip). After that, **skip blocks** with no data from the HEX file, or
  only `0xFF`. A ~300 KB firmware is then ~300 writes instead of ~2000.
- **Timing:** no fixed delay per block. HalfKay refuses writes while busy, so:
  - if `sendReport` rejects, wait 10 ms and retry;
  - give up after **45 s** for the first 5 blocks written (the chip erase happens
    there), **0.5 s** for the rest. These are `teensy_loader_cli`'s values; TyTools also
    waits 500 ms after the first block.
  - The PoC's fixed 5 s + 0.5 s per block would make a normal firmware take minutes.
- Progress bar: blocks written / blocks to write.
- **Reboot:** one more 1088-byte report, bytes 0–2 = `FF FF FF`, the rest zero.

### 3.5 After the update

- The module restarts with the new firmware. The editor must be **reloaded**: it
  doesn't reconnect to a module that restarted (see `STATUS_AND_FIRMWARE_COMPAT.md`,
  known limitation). Show a "Reload editor" button.
- After reload, the version query confirms the new firmware.

### 3.6 Failure and recovery

- On Teensy 4.0 the bootloader runs on a separate chip and can't be overwritten by an
  upload. If an upload stops halfway (cable, closed tab), the module stays in
  bootloader mode. The user can reopen the page and update again: the page must offer
  "My module is already in update mode", which goes straight to step 3.2.
- Saved configs are in the Teensy's EEPROM emulation area, which the bootloader leaves
  alone. **To verify on hardware.** A release that changes the save format can't load
  old saves anyway, so the page offers **"Export config (JSON)"** before updating.

### 3.7 Choose the firmware, then Start update (decided 2026-12-09)

Two ways to choose: **Update from server** or a file picked with the file chooser. The
file is loaded and checked (3.3); the module isn't touched. A box asks **Start update** /
**Cancel**. That click (a button on the page, not `confirm()`) gives the user activation
the browser's choosers need, which expires a few seconds after the click, so everything
runs from it, and every step is logged:

1. **The module's serial port.** If the site may already use exactly one MIDI Thing 2
   serial port (permission given on an earlier update), use it; otherwise the chooser.
2. Restart in update mode (3.1).
3. **The module in update mode:** if Chrome remembers it, it's found within 1.5 s;
   otherwise its chooser opens at once, still within the Start click, and lists the
   module as soon as it appears. If Chrome refuses the chooser because the click is too
   old (e.g. after a slow first chooser), the box asks for one more click
   (**Continue**). No separate Connect button.
4. Write and restart (3.4).

If the module is already in update mode (interrupted update) and Chrome remembers it,
steps 1 to 3 are skipped; if it doesn't, cancelling the serial chooser leads to the
update-mode chooser. **First update on a computer: two choosers**, which is accepted. **Tested 2026-12-09
(Chrome, Windows):** the serial port is remembered after the first update; the module in
update mode is not (Chrome only keeps permissions for devices with a USB serial number),
so its chooser opens by itself after **Start update** every time: one pick in the list,
no extra click. RC8 → RC5 took about 8 s from Start to done.

**Two MIDI Thing 2 modules connected:** the browser's list shows both, but the entries
look the same, so the user can't tell which is the one selected in the editor. If only one
of them was allowed before, the page uses that one without asking. A SysEx command that
restarts the selected module in update mode would fix both (open point 8).

---

## 4. User flow (Teensy): possible fuller version, later

To be decided once the card in section 1.1 is in use. Version detection and the
"update available" decision are the notice's (`firmwareStatus()`); this flow only adds
the install steps.

1. Open the **Firmware** section. It shows module name, current version, latest version.
   - `'current'` → "Your module is up to date" (update button still available).
   - `'update'`, including firmware without command 27 → "Update available".
   - No Identity Reply at all (old firmware) → open point 4 in section 6.
2. **Export config** (recommended, one click).
3. **Update**: download + check the file (section 3.3). Then the serial chooser appears,
   showing the module → reboot (3.1).
4. **Connect**: the HID chooser shows "Teensy bootloader" → model check (3.2) → write
   with progress (3.4) → reboot.
5. **Reload editor**.

Don't send any MIDI to the module during steps 3–4.

---

## 5. Code layout (website)

| File | Contents |
|---|---|
| `src/js/firmware/releaseFiles.js` | `version.json` URL, file-name rule, fetch. Shared with the update notice (done) |
| `src/fwtest.php`, `src/js/firmware/fwTest.js` | Internal test page for steps 1–3 and the RP steps. Removed once the card exists |
| `src/js/firmware/intelHex.js` | Intel HEX parser → `{ data: Uint8Array, mask }` with address offset. Written from scratch (the PoC's parser is fixed at 64 KB) |
| `src/js/firmware/teensyLoader.js` | Protocol only: `rebootToBootloader()`, `connectBootloader()`, `checkImage()`, `flash(image, onProgress)`, `boot()`. No DOM |
| `src/js/firmware/uf2.js`, `rpLoader.js` | RP module: see section 8.8 |
| `src/js/firmware/firmwareSection.js` | UI: buttons, steps, progress, errors. Chooses the loader from `THING_mode`, reads the version and status from the notice's code, applies the silent RP2350 rule (top of this plan). First drives the Global-screen card, later the full section |
| `src/includes/global_settings.php` | First version: the FIRMWARE card markup (section 1.1) |
| `src/includes/firmware.php` | Later: dedicated section markup, if the final design needs one |
| `src/firmware/version.json` + firmware files | Phase 1: copied from the GitHub release (section 2.1); not kept in git |
| `src/firmware/latest.php` | Phase 2 (future): latest GitHub release as `version.json` + its files, cached (section 2.2.3) |

**Fitting the site's cache-busting** (`includes/build.php`, commit `48d2fe9`):

- New modules under `src/js/firmware/` are picked up by itself: `mt_asset_files()` scans
  `src/js` recursively, so they get a `?v=` URL and an import-map entry with no extra work.
- Load `firmwareSection.js` from `index.php` through `mt_asset()`, like the other entry
  modules, and add it to the imports in `js/bootCheck.js`. Otherwise a failure to load it
  wouldn't trigger the "editor did not load correctly" notice.
- Firmware files and `version.json` in `src/firmware/` are neither `.js` nor `.css`, so
  uploading a firmware release doesn't change the build id or show the "newer version of
  the editor" notice. That's intended: a firmware release isn't an editor update.
- The hardcoded versions in the banner and Credits are removed as part of the notice's
  work (section 4 there), not this plan's.

**License:** `halfkay-webusb` is GPLv3 and the website is ISC, so its code is used only as
a reference, not copied. TyTools is public domain and can be ported freely.
`teensy_loader_cli` is GPLv3: also reference only.

---

## 6. Open points

1. **Phase 1:** who uploads releases to the server, and how (FTP, hosting panel...).
   Whether the server can send `Cache-Control: no-cache` for `version.json` (otherwise the
   page's `no-store` fetch is enough for most browsers).
2. **Phase 2 (later):** needs `xustafu/MidiThing2` public (no token), and PHP that can
   make outbound HTTPS requests with a writable cache folder (section 2.2.3).
3. **Teensy builds:** `MIDITHING_V2_b4` builds on current code (checked 2026-12-07,
   42 s, ~250 KB flash). Its `upload_command` points to a local TyCommander path, which
   doesn't matter for building.
4. **No Identity Reply:** pick the module by hand (notice, section 2) or keep the card
   disabled (section 1.1). To settle with the firmware developer.
5. **RP2350 rule:** the firmware developer to confirm dropping the always-visible
   warning for production units (top of this plan) and update the notice to match.
6. **Hardware checks** (one Teensy module): report size accepted by WebHID (3.4), saves
   survive an update (3.6), the 134-baud reboot works from Chrome on Windows and macOS.
7. **Size and checksum in `version.json`:** proposed `files` block for the release
   workflow's `version_json.py` (section 2.1). To agree with the firmware developer before
   **Update to latest** is built.
8. **Restart in update mode over SysEx** (firmware change): the editor already talks to the
   selected module over MIDI, so it could restart it in update mode without the serial
   port. No serial chooser, and always the right module when several are connected
   (section 3.7). Same idea for the RP2354 (section 8.2). To propose to the firmware
   developer; not needed for the first version.

---

## 7. Steps and tests

1. `intelHex.js` + `checkImage()`. Test with a release HEX: accepted; a Teensy 4.1 HEX
   or an RP UF2: refused with a clear message.
2. `teensyLoader.js` reboot + connect. Test: the module disappears from MIDI and the
   bootloader appears in the HID chooser, model check passes.
3. `flash()` + `boot()`. Test: update to a different build, check its version after
   reload. Pull the cable mid-upload, reopen the page, recover via "already in update
   mode".
4. First manual upload of a release (section 2.1). Test: the page shows the version; with
   a `files` block, a wrong `sha256` or `size` stops the update before the module is
   touched; a module other than 2 and 4 gets no update offer.
5. Firmware card in the Global screen (section 1.1), both buttons, full flow on Chrome
   and Edge, Windows and macOS. Test **Upload file…** with a `.uf2` on a Teensy module
   (refused). With the notice's sample replies: B shows the version and **Update to
   latest**; an identity with `THING_mode` 3 shows the module only, no buttons.

**Phase 2 (later):**

6. Release workflow: done (both modules + `version.json`). Test with a tag published as
   pre-release: it must **not** show up in `latest.php`; then un-mark it and check it does.
7. `latest.php` + rewrite rules: same `version.json` as phase 1, file serving, caches, checksum
   check. Test: the page works unchanged; two page loads within 10 minutes make one
   GitHub request; with GitHub unreachable (e.g. wrong API host) the cached release is
   still served.

---

## 8. Part 2: RP2354 (MidiThingyRP)

Same card, same buttons, same `version.json` (`THING_mode` 4). Different reboot, bootloader and
file format. Everything marked "checked" below was verified on 2026-12-07 on this
project's hardware, build output or the official Pico SDK / picotool sources.

The RP2354 is an RP2350 with the flash inside the package, so the bootloader, protocol
and file format below are the RP2350's, and the same code works on the few RP2350
developer boards. Which boards get **Update to latest** is decided only by the silent
chip rule at the top of this plan, before any of this runs.

### 8.1 Devices involved

| State | USB id | Interface used | Browser API |
|---|---|---|---|
| Running MidiThing firmware | `2E8A:1001` (`boards/MidiThingyRP_2354.json`) | CDC serial (interface 0) | Web Serial |
| Bootloader (BOOTSEL, in the chip's ROM, same on RP2350 and RP2354) | `2E8A:000F` | **PICOBOOT**: interface 1, vendor class `0xFF`, 2 bulk endpoints | **WebUSB** |
| | | (interface 0 is the USB drive where UF2 files can be dropped) | (fallback only, 8.6) |

**Windows needs no driver install (checked).** The development PC's device history shows
the bootloader several times, each time with interface 1 ("RP2350 Boot") bound to
Microsoft's own `winusb.inf` automatically, not a Zadig-made driver. WebUSB needs exactly
that. macOS needs nothing. **Linux** needs a udev rule giving the user access to
`2E8A:000F` (same as picotool), and Teensy needs one too (`00-teensy.rules`): give Linux
users the rules in a help note.

**Names the page can't change.** The bootloader in the chip's ROM calls itself
"RP2350 Boot" in the WebUSB chooser and names its USB drive `RP2350`, on RP2354 units
too. The page's own text never explains the chip: the status line says *"Pick the
module in update mode (listed as RP2350 Boot)"*, and the fallback (8.6) says *"the new
USB drive"*.

### 8.2 Reboot into the bootloader

The module has no buttons, so the reboot must come from software. Current firmware
already supports the standard way (checked: Adafruit TinyUSB 3.7.3,
`Adafruit_USBD_CDC.cpp` lines 271–285). When the serial port's DTR line drops while the
port is set to **1200 baud**, it calls `reset_usb_boot(0, 0)`:

```js
const port = await navigator.serial.requestPort({
  filters: [{ usbVendorId: 0x2E8A, usbProductId: 0x1001 }] });
await port.open({ baudRate: 1200 });
await port.setSignals({ dataTerminalReady: false });  // closing drops DTR too
await port.close();
```

This is what PlatformIO's `use_1200bps_touch` and the repo's `upload_uf2.py` already do.
It works on every RP module shipped, with no firmware change.

`reset_usb_boot(0, 0)` enables both bootloader interfaces, so the bootloader's USB drive
also appears on the computer and Windows may open a folder window. That's harmless. A
later firmware could add a SysEx command calling `reset_usb_boot(0, 1)` (mass storage
disabled) to avoid it and the serial chooser; not needed now.

### 8.3 Check the firmware file (UF2)

Checked on the RC8 release (`MidiThingyRP_2354_v1.3-RC8.uf2`, 2026-12-09): 1148 blocks of
256 bytes, all family `0xe48bff59` (RP2350 Arm), flags `0x2000`, contiguous from
`0x10000000` to `0x10047C00` (about 287 KB, 72 sectors). A block of family
`0xe48bff57` (the erratum block picotool may add, 8.4) is skipped, not refused.

Refuse the file unless:

1. every 512-byte block has the UF2 magic numbers (`0x0A324655`, `0x9E5D5157` at the
   start, `0x0AB16F30` at the end), payload size 256, the family flag set, and block
   numbers `0 … numBlocks-1` all present once;
2. every block's family is **`0xe48bff59`** (refuses RP2040 files `0xe48bff56`, RISC-V
   files `0xe48bff5a`, and anything else);
3. every address is in **`0x10000000 … 0x10100000`**, i.e. the image ends well before the
   save area (8.5). A real image is ~285 KB, so a file reaching this limit is not ours.

These checks can't tell an RP2354 file from an RP2350 one: both chips use family
`0xe48bff59`. That's fine, because production has only the RP2354 and the release file is
built for it. RP2350 boards are kept away from the release file by the chip rule at the
top of this plan, not here, and nothing in these checks or their error messages mentions
RP2350.

### 8.4 Write over PICOBOOT

Protocol from the Pico SDK's `boot/picoboot.h` and picotool's
`picoboot_connection.c` (checked). No existing WebUSB implementation was found, so it's
written from scratch; it's small.

**Connect:**

```js
let [dev] = (await navigator.usb.getDevices())
  .filter(d => d.vendorId === 0x2E8A && d.productId === 0x000F);
if (!dev) dev = await navigator.usb.requestDevice({
  filters: [{ vendorId: 0x2E8A, productId: 0x000F }] });
await dev.open();
if (!dev.configuration) await dev.selectConfiguration(1);
// find the interface with class 0xFF and 2 endpoints (interface 1), claim it,
// take its OUT and IN bulk endpoint numbers
```

As with Teensy, `requestDevice` needs a second user click after the serial reboot.

**Tested 2026-12-09:** opening the WebUSB list right after the reboot fails on Windows:
the bootloader's USB drive appears, Windows opens a window for it, Chrome loses the
focus and closes the list at once (reported as "nothing selected"). So for MIDI Thingy
the page waits up to 3 s for a remembered bootloader, then asks for a click
(**Continue**, telling the user the drive window can be closed) before opening the list.
The SysEx restart with the USB drive disabled (open point 8, `reset_usb_boot` flag
`0x01`) would avoid the window altogether.

**Commands:** each is a 32-byte little-endian packet on the bulk OUT endpoint:

| Offset | Field | Value |
|---|---|---|
| 0 | `dMagic` | `0x431FD10B` |
| 4 | `dToken` | incrementing number |
| 8 | `bCmdId` | command id; top bit set = data comes back IN |
| 9 | `bCmdSize` | size of the arguments |
| 10 | unused | 0 |
| 12 | `dTransferLength` | bytes of data that follow |
| 16 | args | 16 bytes |

If `dTransferLength` > 0, the data follows on OUT (or comes back on IN for reads). Then
the device **acknowledges with a zero-length packet in the opposite direction**. On
error it stalls the endpoint. The page then reads the status with control request
`0x42` (bmRequestType `0xC1`, 16 bytes back: token, status code, command id) and resets
with request `0x41` (bmRequestType `0x41`) plus clearing the endpoint halt.

| Command | Id | Arguments |
|---|---|---|
| `EXCLUSIVE_ACCESS` | `0x01` | 1 byte: `1` = block the USB drive while we write |
| `EXIT_XIP` | `0x06` | none |
| `FLASH_ERASE` | `0x03` | address, size: **4096-byte aligned** |
| `WRITE` | `0x05` | address, size: **256-byte aligned**; data follows |
| `READ` | `0x84` | address, size; data comes back |
| `REBOOT2` | `0x0A` | flags, delay ms, param0, param1 (16 bytes) |

**Sequence:**

1. `EXCLUSIVE_ACCESS(1)`, `EXIT_XIP`.
2. **Erase the first 4 KB sector first**, so the chip has no bootable image while
   writing.
3. For every other 4 KB sector the image touches (72 for the current build): `FLASH_ERASE`,
   then `WRITE` the whole 4 KB in one command (pad unused bytes with `0xFF`). Progress
   bar = sectors done / total.
4. Verify: `READ` every other sector back and compare, **before** the first sector is
   written.
5. **Write the first sector last**, and verify it.
6. `EXCLUSIVE_ACCESS(0)`, then `REBOOT2` with flags `0x4` (`REBOOT_TYPE_FLASH_UPDATE`,
   param0 = `0x10000000`: the SDK's reboot type after a flash update, the same one a UF2
   drop uses), delay 100 ms (**at least 1 ms**: the SDK notes a bootrom bug with delay
   0). "Restart without writing" uses flags `0` (normal boot).
7. **On any error,** erase the first sector again before giving up, so a half-written
   image is never bootable.

Steps 2 and 4 make an interrupted update safe: without a valid start sector, the RP2350
stays in the bootloader by itself at the next power-up, so the user can simply retry. If
the start sector were written first and the rest failed, the chip could boot a broken
image. A module without a BOOTSEL button would then need the SWD probe to recover.

Writing raw flash addresses doesn't go through the bootloader's UF2 drive handling, so
the RP2350 UF2 erratum (E9/E10, which picotool fixes with an extra "absolute" UF2 block)
doesn't apply. Our current UF2 releases are already installed by drag-and-drop without
that fix.

### 8.5 Saves survive (checked, with one note for the firmware)

The update erases and writes only the sectors the image covers (the first ~300 KB). The
saves (LittleFS) and the EEPROM sector are far beyond that and are never touched.

**Note for the firmware developer (separate from this plan):**
`boards/MidiThingyRP_2354.json` declares **4 MB** of flash (`maximum_size: 4194304`), so
the linker puts the file system at `0x10300000` and the EEPROM sector at `0x103FF000`
(`memmap_default.ld`). The RP2354's internal flash is 2 MB, so on production units those
addresses wrap around to the 1–2 MB range, which is why saves work today. It should be
confirmed and probably set to 2 MB (`board_upload.maximum_size` / flash size), so the
layout doesn't depend on the wrap-around. Changing it moves the save area, so it needs
its own migration plan. (RP2350 developer boards use an external flash chip whose size
depends on the board, so the save area may sit elsewhere on them.) The uploader's 1 MB
limit (8.3) is safe either way.

### 8.6 Fallback: drag-and-drop

If WebUSB fails (e.g. Linux without the udev rule, or a company PC blocking WebUSB),
after the 1200-baud reboot the bootloader's USB drive is on the computer. The card then
offers **Download .uf2** with instructions: "Drag this file onto the new USB drive that
appeared". The
bootloader writes it and restarts the module by itself. The same applies if a previous
update was interrupted: the module stays in the bootloader and shows the drive.

### 8.7 After the update and failure cases

- After `REBOOT2` the module runs the new firmware: **Reload editor**, as for Teensy.
- Interrupted write: designed so the module stays in the bootloader (8.4). **In testing
  (2026-12-09) a module with the cable pulled mid-write needed the BOOTSEL button to
  recover**; the page warns not to unplug (1.1). The card's "My module is
  already in update mode" goes straight to 8.4, skipping the reboot. A module in the
  bootloader can't send its chip byte, so this path treats it as chip 0, like every
  shipped unit (rule at the top). No extra question for the user.
- The bootloader is in the chip's ROM and can't be overwritten.

### 8.8 Code

| File | Contents |
|---|---|
| `src/js/firmware/uf2.js` | UF2 parser and checks (8.3) → flash image + covered sectors |
| `src/js/firmware/updateError.js` | Error with a message for the user, shared by both loaders |
| `src/js/firmware/rpLoader.js` | `rebootToBootloader()`, `connectBootloader()`, `flash(image, onProgress)`, `boot()`. PICOBOOT only, no DOM |

### 8.9 Steps and tests

1. `uf2.js`: the current build is accepted; an RP2040 UF2, a Teensy `.hex`, a truncated
   UF2 and a UF2 reaching `0x10100000` are refused.
2. `rpLoader.js` reboot + connect: the module disappears from MIDI, the bootloader
   appears in the WebUSB chooser on Windows **without any driver step**, interface 1 is
   claimed.
3. `flash()` + `boot()`: update to a different build, check it runs, saves still there.
   Then pull the cable mid-write: the module must come back in the bootloader on
   reconnect, and "already in update mode" must finish the update.
4. Drag-and-drop fallback on the bootloader drive.
5. Same flow on macOS; Linux with the udev rule.
6. Silent chip rule, with the notice's sample replies:
   - **A** (chip 2) and **E** (no chip byte): version, update notice, **Update to latest**.
   - **D** (chip 1): version shown, update notice with no download link and
     "RP2350 board: manual update needed (build from source)", no **Update to latest**;
     **Upload file…** works.
   - With A and E the page never shows the word "RP2350" outside the browser's chooser
     and the operating system's drive name.
