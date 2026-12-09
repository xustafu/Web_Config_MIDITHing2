// Firmware version display and "update available" notice.
// Spec: FIRMWARE_UPDATE_NOTICE.md (request/reply in section 1, connect sequence in 2,
// firmwareStatus() in 3, what the user sees in 4).
//
// The latest release is described by firmware/version.json, the file the firmware repo's
// release workflow attaches to each GitHub release (.github/scripts/version_json.py):
//   {"major":1,"minor":4,"label":"","build":950,"commit":"4d5e6f7"}
// Publishing a release on the website = copying that version.json and the release's
// firmware files into firmware/, unchanged. The file names are derived from the version
// the same way the workflow names them (.github/scripts/release_info.py).
//
// Connect sequence, run on page load and when the user picks a device:
//   1. Identity Request (sendIdentityRequest).
//   2. If a reply arrived, request the firmware info (General command 27) and wait up
//      to FW_INFO_TIMEOUT_MS for the answer.
//   3. Then requestConfig(), exactly once per connect (see sysexMgt.js, comment above
//      _identityFallbackTimer: two overlapping config requests corrupted the UI).
// Each connect gets an id; a result belonging to an older connect is dropped.

import { q } from "./globals.js";
import { sendIdentityRequest, sendGeneralSysex } from "./backend/sysexMgt.js";
import { requestConfig } from "./settingsFuncs.js";

const FW_INFO_TIMEOUT_MS = 300;
const VERSION_JSON_URL = new URL("firmware/version.json", document.baseURI);

// Modules the release workflow builds, by THING_mode. Any other module gets no notice.
const RELEASE_FILES = {
  // MIDI Thing V2 (Teensy 4.0). For now the link opens the public GitHub release page
  // instead of the file on this server. Change it with each release.
  2: { prefix: "MIDIThing2", ext: "hex", releaseUrl: "https://github.com/Befaco/MIDIThing2/releases/tag/v1.3_RC8" },
  4: { prefix: "MidiThingyRP_2354", ext: "uf2" },  // MIDI Thingy (RP2354)
};

// Same as release_info.py: v<major>.<minor>[-<label made safe for a file name>]
function _releaseFileName(version, thingMode) {
  const f = RELEASE_FILES[thingMode];
  if (!f) return undefined;
  const suffix = String(version.label || "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[_-]+|[_-]+$/g, "");
  return `${f.prefix}_v${version.major}.${version.minor}${suffix ? "-" + suffix : ""}.${f.ext}`;
}

// Shown next to the download link for THING_mode 4 unless the firmware says it was built
// for an RP2350 (chip 1). Kept in one place so it is easy to change or remove.
const RP2350_WARNING =
  "This firmware is for production units (RP2354). If you have an early developer or " +
  "beta board with an RP2350, do not install it; build from source instead.";
const RP2350_MANUAL_UPDATE = "RP2350 board: manual update needed (build from source).";

const CHIP_RP2350 = 1;
const THING_MODE_RP = 4;

let _connectId = 0;
let _pending = null; // { id, thingMode, timer } while waiting for the firmware info

/**
 * Start a connect: identity request, firmware info, then the config request.
 * Replaces the plain sendIdentityRequest(requestConfig) the two connect paths used.
 */
export function connectModule() {
  const id = ++_connectId;
  _cancelPending();
  _render(null);
  sendIdentityRequest((thingMode) => {
    if (id !== _connectId) return;
    if (thingMode == null) {
      // No Identity Reply: connection problem, very old firmware or not a MIDI Thing.
      // Show no notice.
      requestConfig();
      return;
    }
    _pending = {
      id,
      thingMode,
      timer: setTimeout(() => _finishInfo(id, null), FW_INFO_TIMEOUT_MS),
    };
    sendGeneralSysex(REQ_FIRMWARE_INFO, 0);
  });
}

/**
 * Called by sysexMgt.js with the decoded data of a firmware info reply (command 27).
 * @param {Uint8Array} raw
 */
export function onFirmwareInfoReply(raw) {
  const info = decodeFirmwareInfo(raw);
  if (LogRcvdSysex) console.log("Firmware info:", info);
  if (_pending) _finishInfo(_pending.id, info);
}

function _cancelPending() {
  if (_pending) clearTimeout(_pending.timer);
  _pending = null;
}

function _finishInfo(id, info) {
  if (!_pending || _pending.id !== id) return;
  const thingMode = _pending.thingMode;
  _cancelPending();
  requestConfig();
  _evaluate(id, thingMode, info);
}

async function _evaluate(id, thingMode, info) {
  _render({ info, status: null });
  let json = null;
  try {
    const res = await fetch(VERSION_JSON_URL, { cache: "no-store" });
    if (res.ok) json = await res.json();
  } catch (e) {
    json = null; // no file or invalid JSON: version still shown, no notice
  }
  if (id !== _connectId) return;
  const valid = json && Number.isInteger(json.major) && Number.isInteger(json.minor);
  const file = valid ? _releaseFileName(json, thingMode) : undefined;
  const latest = file ? json : undefined;
  const status = firmwareStatus(info, latest);
  _render({
    info,
    status,
    thingMode,
    latest,
    fileUrl: file ? new URL(file, VERSION_JSON_URL).href : undefined,
    releaseUrl: file ? RELEASE_FILES[thingMode].releaseUrl : undefined,
  });
}

/**
 * Decode the firmware info reply (FIRMWARE_UPDATE_NOTICE.md, section 1).
 * @param {Uint8Array} raw decoded 8-bit data
 * @returns {Object|null} null for a truncated reply
 */
export function decodeFirmwareInfo(raw) {
  let pos = 15; // end of the fixed part
  const text = () => {
    const len = raw[pos++];
    if (len === undefined || pos + len > raw.length) return null;
    const s = String.fromCharCode(...raw.slice(pos, pos + len));
    pos += len;
    return s;
  };
  if (raw.length < pos) return null;
  const label = text();
  const commit = label === null ? null : text();
  if (commit === null) return null;
  return {
    thingMode: raw[1], major: raw[3], minor: raw[4], build: raw[5] | (raw[6] << 8),
    chipId: Array.from(raw.slice(7, 15), x => x.toString(16).padStart(2, "0")).join(":"),
    label, commit,
    chip: raw[0] >= 2 ? raw[pos] ?? 0 : 0, // 0 = not given
  };
}

/**
 * First match wins (FIRMWARE_UPDATE_NOTICE.md, section 3).
 * @param {Object|null} info decoded reply, or null for firmware without command 27
 * @param {Object|undefined} latest version.json, if the release has a file for this THING_mode
 * @returns {'development'|'unknown'|'update'|'current'}
 */
export function firmwareStatus(info, latest) {
  if (info && info.commit.endsWith("-dirty")) return "development";
  if (!latest) return "unknown";
  if (!info) return "update";
  const version = (info.major - latest.major) || (info.minor - latest.minor);
  if (version < 0) return "update";
  if (version > 0) return "development";
  if (info.build && latest.build) {
    if (info.build < latest.build) return "update";
    if (info.build > latest.build) return "development";
  }
  return "current";
}

function _versionText(v) {
  let s = v.major + "." + v.minor;
  if (v.label) s += " " + v.label;
  if (v.commit) s += " (" + v.commit + ")";
  return s;
}

function _el(tag, text, className) {
  const e = document.createElement(tag);
  if (text) e.textContent = text; // device and server text: never innerHTML
  if (className) e.className = className;
  return e;
}

// state: null clears everything
function _render(state) {
  const ver = q("#fw-version");
  const box = q("#fw-notice");
  if (!ver || !box) return;

  ver.textContent = "";
  ver.title = "";
  if (state && state.info) {
    ver.textContent = "Firmware " + _versionText(state.info);
    if (state.status === "development") ver.textContent += " · development build";
    ver.title = "Chip ID " + state.info.chipId;
  }

  box.replaceChildren();
  box.hidden = true;
  if (!state || state.status !== "update") return;

  const latestText = state.latest.major + "." + state.latest.minor +
    (state.latest.label ? " " + state.latest.label : "");
  const p = _el("p", "Firmware " + latestText + " is available. ");
  p.append(state.info
    ? "This module runs " + _versionText(state.info) + ". "
    : "This module runs an older firmware. ");

  const rpChip1 = state.thingMode === THING_MODE_RP && state.info && state.info.chip === CHIP_RP2350;
  if (rpChip1) {
    p.append(RP2350_MANUAL_UPDATE);
  } else {
    const a = _el("a", "Download");
    if (state.releaseUrl) {
      a.href = state.releaseUrl;
      a.target = "_blank";
      a.rel = "noopener";
    } else {
      a.href = state.fileUrl;
      a.download = "";
    }
    p.append(a);
  }
  box.append(p);
  if (state.thingMode === THING_MODE_RP && !rpChip1) box.append(_el("p", RP2350_WARNING, "fw-notice-warning"));
  box.append(_el("p", "After updating, reload the editor so it reconnects to the module.", "fw-notice-small"));

  const close = _el("button", "×", "fw-notice-close");
  close.type = "button";
  close.title = "Close";
  close.addEventListener("click", () => { box.hidden = true; });
  box.append(close);
  box.hidden = false;
}
