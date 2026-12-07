# Firmware Upload from the Web Editor

> **Status:** proposal, not implemented
> **Date:** 2026-12-07
> **Part 1 (this version):** Teensy 4.0 modules (MIDI Thing V2, MIDIThingy-Teensy)
> **Part 2 (to come):** RP2350 / RP2354 modules (MidiThingyRP)
> **Depends on:** firmware plan `planes/firmware-version-identification.md` in the
> MidiThing2 repo (branch `FWVersionID`), which adds the firmware version query (needed
> now) and the release workflow (needed only for phase 2, section 2.2).

---

## 1. Goal

A **Firmware** section in the web editor that:

1. shows which module is connected and which firmware it runs,
2. tells the user when a newer release exists,
3. updates the module with **one button**, using the firmware file hosted on the web
   server for the connected model (uploaded by hand at first, picked up from GitHub
   releases later; section 2).

No software to install, and no button on the module. Chrome and Edge only (the update
needs Web Serial and WebHID); other browsers get a message saying so.

---

## 2. Where the firmware files come from

Two phases:

- **Phase 1 (start here): manual.** Whoever makes a release uploads the firmware files
  and a hand-edited `latest.json` to the web server.
- **Phase 2 (future): automatic.** The server picks up the latest GitHub release by
  itself (section 2.2).

**The page reads one URL, `firmware/latest.json`, in the same format in both phases.**
Moving to phase 2 changes the server only, not the page.

### 2.1 Phase 1: manual upload

**Files on the server**, folder `src/firmware/` (served as `/firmware/`):

```
/firmware/latest.json
/firmware/MIDIThing2_v1.4.hex
/firmware/MIDIThingy_v1.4.hex
/firmware/MidiThingyRP_2354_v1.4.uf2
```

The page downloads from its own domain, so there are no cross-site (CORS) issues. It
resolves each `file` relative to the `latest.json` URL
(`new URL(entry.file, latestJsonUrl)`), so phase 2 can use a different file URL without
a page change.

**`latest.json` format.** Teensy and RP firmware move forward together: **every release
has one version shared by all modules**, built from the same commit. So the version,
date and notes appear once, and `models` (keyed by `THING_mode`) only lists each module's
file:

```json
{
  "version": { "major": 1, "minor": 4, "label": "", "build": 812, "commit": "93c7416a" },
  "date": "2027-01-15",
  "notes": "Short text shown to the user, or a link to the release notes",
  "models": {
    "2": { "file": "MIDIThing2_v1.4.hex",        "size": 249856, "sha256": "3f1c…" },
    "3": { "file": "MIDIThingy_v1.4.hex",        "size": 251904, "sha256": "…" },
    "4": { "file": "MidiThingyRP_2354_v1.4.uf2", "size": 612352, "sha256": "…" }
  }
}
```

A release always contains all three files. If a module is missing from `models`, the
page offers it no update (a safety net for a mistake, not something to rely on).

`version` holds the build's own values (firmware plan, section 3). The build prints them
in its log: `Firmware version: 1.4, build 812, commit 93c7416a`. **All three builds must
print the same line**: build every module from the same clean checkout. A different
`build` or `commit`, or a `-dirty` suffix, means the files don't come from one commit, so
don't upload them.

The page checks `size` and `sha256` (`crypto.subtle.digest`) on the downloaded file and
refuses to continue if either doesn't match. That catches a truncated upload, or a file
replaced without updating `latest.json`.

**Release procedure:**

1. Build each module: `pio run -e MIDITHING_V2_b4`, `-e MIDITHINGY`,
   `-e MidiThingyRP_2354`. The files are `.pio/build/<env>/firmware.hex` (Teensy) and
   `firmware.uf2` (RP). Once the release workflow exists, take them from the GitHub
   release instead.
2. Rename them `<Model>_<tag>.<ext>`: `MIDIThing2_v1.4.hex`, `MIDIThingy_v1.4.hex`,
   `MidiThingyRP_2354_v1.4.uf2`. **The version must be in the name,** so a new release
   never overwrites a file a user might be downloading, and old files stay available.
3. Get size and checksum: `sha256sum <file>` and `stat -c %s <file>` (Git Bash).
4. Edit `latest.json`.
5. Upload the **firmware files first and `latest.json` last**, so the page never points at
   a file that isn't there yet.
6. Open the website and check that the Firmware section shows the new version. Update one
   module of each type.

**Caching:** the page fetches `latest.json` with `cache: 'no-store'` (and the server should
send `Cache-Control: no-cache` for it), so users see a new release immediately. Firmware
files can be cached forever, since their names never change content.

**Rollback:** put the previous entry back in `latest.json`. The old files are still on the
server.

A small script that builds all modules and writes `latest.json` (steps 1–4) would remove
most of the manual work and the copy-paste risk. It can be added to the firmware repo
later; phase 2 makes it unnecessary.

### 2.2 Phase 2 (future): latest release grabbed from GitHub

Once the firmware repo (`xustafu/MidiThing2`) is public, the server can offer its **latest
GitHub release** without any manual upload.

#### 2.2.1 What a release contains

A tag push (`v1.4`, `v1.4-RC1`...) runs the release workflow in the firmware repo (firmware
plan, section 5). **Extend it** to build all three modules and attach:

| Env | `THING_mode` | Release file |
|---|---|---|
| `MIDITHING_V2_b4` | 2 | `MIDIThing2_v1.4.hex` |
| `MIDITHINGY` | 3 | `MIDIThingy_v1.4.hex` |
| `MidiThingyRP_2354` | 4 | `MidiThingyRP_2354_v1.4.uf2` (part 2) |
| *(all)* | | `version.json` |

- File names follow `<Model>_<tag>.<ext>`. The server finds each module's file with
  `^(MIDIThing2|MIDIThingy|MidiThingyRP_2354)_v` and maps the prefix to `THING_mode`.
- `version.json` carries what the GitHub release data doesn't: the firmware's own
  version fields (firmware plan, section 3), so the website can compare them with what
  the module reports:

  ```json
  { "major": 1, "minor": 4, "label": "", "build": 812, "commit": "93c7416a" }
  ```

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

- **Returns exactly the phase 1 `latest.json` format** (section 2.1), built from
  `https://api.github.com/repos/xustafu/MidiThing2/releases/latest` and that release's
  `version.json`. `date` comes from the release's publish date, `notes` from its text.
  A server rewrite rule maps `firmware/latest.json` to `latest.php`, so the page keeps
  the same URL.
- **`file`** entries point to `latest.php?model=2` etc., which serves the firmware file
  itself from the website's own domain.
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
   244 non-empty blocks.
3. **Right model:** both Teensy modules use the same Teensy 4.0, so the bootloader
   accepts either module's firmware. The website must choose the file from the
   connected module's `THING_mode` (Identity Reply byte 6), never let the user choose.
   Suggested addition to the firmware plan: embed a marker string such as
   `MT2FW:<THING_mode>:<version>` in the firmware, so the website can confirm the
   downloaded file matches the module.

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

---

## 4. User flow (Teensy)

1. Open the **Firmware** section. It shows module name, current version, latest version.
   - Up to date → "Your module is up to date" (update button still available).
   - Older, or no version reply (firmware before the version query) → "Update available".
   - No Identity Reply at all (old firmware) → ask which module it is (MIDI Thing V2 /
     MIDIThingy), with a picture of each.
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
| `src/js/firmware/intelHex.js` | Intel HEX parser → `{ data: Uint8Array, mask }` with address offset. Written from scratch (the PoC's parser is fixed at 64 KB) |
| `src/js/firmware/teensyLoader.js` | Protocol only: `rebootToBootloader()`, `connectBootloader()`, `checkImage()`, `flash(image, onProgress)`, `boot()`. No DOM |
| `src/js/firmware/rpLoader.js` | Part 2 |
| `src/js/firmware/firmwareSection.js` | UI: version display, steps, progress, errors. Chooses the loader from `THING_mode` |
| `src/includes/firmware.php` | Section markup, next to `global_settings.php` / `mappings.php` |
| `src/firmware/latest.json` + firmware files | Phase 1: uploaded by hand (section 2.1) |
| `src/firmware/latest.php` | Phase 2 (future): latest GitHub release, same JSON format, cached (section 2.2.3) |

**Fitting the site's cache-busting** (`includes/build.php`, commit `48d2fe9`):

- New modules under `src/js/firmware/` are picked up by itself: `mt_asset_files()` scans
  `src/js` recursively, so they get a `?v=` URL and an import-map entry with no extra work.
- Load `firmwareSection.js` from `index.php` through `mt_asset()`, like the other entry
  modules, and add it to the imports in `js/bootCheck.js`. Otherwise a failure to load it
  wouldn't trigger the "editor did not load correctly" notice.
- Firmware files and `latest.json` in `src/firmware/` are neither `.js` nor `.css`, so
  uploading a firmware release doesn't change the build id or show the "newer version of
  the editor" notice. That's intended: a firmware release isn't an editor update.
- The banner shows a hardcoded "MIDIThing2 V1.3". Once the firmware version query
  exists, the connected module's real version can be shown there or next to it.

**License:** `halfkay-webusb` is GPLv3 and the website is ISC, so its code is used only as
a reference, not copied. TyTools is public domain and can be ported freely.
`teensy_loader_cli` is GPLv3: also reference only.

---

## 6. Open points

1. **Phase 1:** who uploads releases to the server, and how (FTP, hosting panel...).
   Whether the server can send `Cache-Control: no-cache` for `latest.json` (otherwise the
   page's `no-store` fetch is enough for most browsers).
2. **Phase 2 (later):** needs `xustafu/MidiThing2` public (no token), and PHP that can
   make outbound HTTPS requests with a writable cache folder (section 2.2.3).
3. **Teensy builds:** `MIDITHING_V2_b4` builds on current code (checked 2026-12-07,
   42 s, ~250 KB flash). `MIDITHINGY` not checked yet. Their `upload_command` points to a
   local TyCommander path, which doesn't matter for building.
4. **Hardware checks** (one Teensy module): report size accepted by WebHID (3.4), saves
   survive an update (3.6), the 134-baud reboot works from Chrome on Windows and macOS.

---

## 7. Steps and tests

1. `intelHex.js` + `checkImage()`. Test with a release HEX: accepted; a Teensy 4.1 HEX
   or an RP UF2: refused with a clear message.
2. `teensyLoader.js` reboot + connect. Test: the module disappears from MIDI and the
   bootloader appears in the HID chooser, model check passes.
3. `flash()` + `boot()`. Test: update to a different build, check its version after
   reload. Pull the cable mid-upload, reopen the page, recover via "already in update
   mode".
4. `src/firmware/latest.json` + first manual upload (section 2.1). Test: the page shows
   the version; a wrong `sha256` or `size` in `latest.json` stops the update before the
   module is touched; a model missing from `models` gets no update offer.
5. Firmware section UI and the full flow, on Chrome and Edge, Windows and macOS.

**Phase 2 (later):**

6. Release workflow: all module builds + `version.json` attached to the release. Test
   with a test tag published as pre-release: it must **not** show up in `latest.php`;
   then un-mark it and check it does.
7. `latest.php` + rewrite rule: same JSON as phase 1, file serving, caches, checksum
   check. Test: the page works unchanged; two page loads within 10 minutes make one
   GitHub request; with GitHub unreachable (e.g. wrong API host) the cached release is
   still served.
