/**
 * MIDI Thing V2 (Teensy 4.0) firmware update: FIRMWARE_UPLOAD_PLAN.md, section 3.
 *
 *   checkImage(hexText)        file check, before the module is touched (3.3)
 *   getModulePort()            the module's serial port (remembered, or the browser's chooser)
 *   rebootToBootloader(port)   serial port at 134 baud: the module restarts in update mode (3.1)
 *   findBootloader(), waitForBootloader()  module in update mode, if Chrome remembers it
 *   connectBootloader()        WebHID connection to the HalfKay bootloader (3.2)
 *   flash(dev, image, cb)      write the blocks (3.4)
 *   boot(dev)                  restart the module with the new firmware (3.4)
 *
 * Protocol only, no DOM. getModulePort() and connectBootloader() may open a browser
 * chooser, so each must be called from its own user click (Chrome refuses a second
 * chooser from the same click).
 *
 * Written from the HalfKay protocol as teensy_loader_cli and TyTools use it; no code
 * copied (teensy_loader_cli and halfkay-webusb are GPLv3, see the plan, section 5).
 */

import { parseIntelHex, HexError } from "./intelHex.js";
import { UpdateError } from "./updateError.js";

export { UpdateError };
export const MODULE_NAME = "MIDI Thing 2";
export const FILE_EXT = "hex";

export const TEENSY_VID = 0x16c0;
export const PID_SERIAL = 0x0489;     // running firmware, USB_MIDI_SERIAL build
export const PID_HALFKAY = 0x0478;    // bootloader
const HALFKAY_USAGE_PAGE = 0xff9c;
const USAGE_TEENSY40 = 0x24;

const FLASH_BASE = 0x60000000;        // FlexSPI addresses in the .hex
const FLASH_SIZE = 2031616;           // Teensy 4.0 code area
const BLOCK_SIZE = 1024;
const HEADER_SIZE = 64;
const REPORT_SIZE = HEADER_SIZE + BLOCK_SIZE; // 1088
const FLASH_SIZE_TEENSY40 = 0x00200000;

const TIMEOUT_FIRST_MS = 45000;       // first 5 blocks: the chip erase happens there
const TIMEOUT_MS = 500;
const RETRY_MS = 10;

const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Check a firmware file for MIDI Thing V2 and prepare it for writing.
 * @param {string|ArrayBuffer} hexText the .hex file's contents
 * @returns {{ data: Uint8Array, blocks: number[], bytes: number, size: number }}
 *   blocks: offsets of the 1024-byte blocks to write (the first block always included)
 * @throws {UpdateError} with a message for the user
 */
export function checkImage(hexText) {
  if (typeof hexText !== "string") hexText = new TextDecoder().decode(hexText);
  let img;
  try {
    img = parseIntelHex(hexText, FLASH_BASE, FLASH_SIZE);
  } catch (e) {
    if (e instanceof HexError) throw new UpdateError("This is not a MIDI Thing 2 firmware file: " + e.message);
    throw e;
  }
  const d = img.data;
  const tagOk = d[0] === 0x46 && d[1] === 0x43 && d[2] === 0x46 && d[3] === 0x42; // "FCFB"
  const flashSize = (d[80] | (d[81] << 8) | (d[82] << 16) | (d[83] << 24)) >>> 0;
  if (!tagOk) throw new UpdateError("This is not a MIDI Thing 2 firmware file (no Teensy 4 boot header).");
  if (flashSize !== FLASH_SIZE_TEENSY40) {
    throw new UpdateError("This firmware is made for a different board, not for MIDI Thing 2.");
  }

  const blocks = [0];
  for (let off = BLOCK_SIZE; off < img.end; off += BLOCK_SIZE) {
    let hasData = false;
    for (let i = off; i < off + BLOCK_SIZE; i++) {
      if (img.used[i] && d[i] !== 0xff) { hasData = true; break; }
    }
    if (hasData) blocks.push(off);
  }
  return {
    data: d, blocks, bytes: img.bytes, size: img.end,
    summary: `${(img.bytes / 1024).toFixed(1)} KB, ${blocks.length} blocks to write`,
  };
}

/** True when this browser has the APIs the Teensy update needs. */
export function isSupported() {
  return typeof navigator !== "undefined" && "serial" in navigator && "hid" in navigator;
}

/**
 * The running module's serial port. If this site may already use exactly one, that one
 * is returned without a chooser (permission given on an earlier update). Otherwise the
 * browser's chooser opens, so call this first thing in a user click: the chooser needs
 * the click's user activation, which expires after a few seconds.
 * @returns {Promise<{ port: SerialPort, remembered: boolean }>}
 */
export async function getModulePort() {
  const granted = (await navigator.serial.getPorts()).filter((p) => {
    const i = p.getInfo();
    return i.usbVendorId === TEENSY_VID && i.usbProductId === PID_SERIAL;
  });
  if (granted.length === 1) return { port: granted[0], remembered: true };
  try {
    const port = await navigator.serial.requestPort({
      filters: [{ usbVendorId: TEENSY_VID, usbProductId: PID_SERIAL }],
    });
    return { port, remembered: false };
  } catch (e) {
    if (e.name === "NotFoundError") throw new UpdateError("No module was selected.");
    throw e;
  }
}

/**
 * Restart the running module into its bootloader: open its serial port at 134 baud
 * and close it again.
 * @param {SerialPort} port from getModulePort()
 */
export async function rebootToBootloader(port) {
  try {
    await port.open({ baudRate: 134 });
  } catch (e) {
    throw new UpdateError(
      "Could not open the module's serial port. Close any other program using it " +
      "(Arduino serial monitor, TyCommander, Teensy Loader) and try again. (" + e.message + ")");
  }
  try {
    await port.close();
  } catch (e) {
    // The module may already be gone: it restarts as soon as it sees 134 baud.
  }
}

function _isTeensy40(dev) {
  return dev.collections.some((c) => c.usagePage === HALFKAY_USAGE_PAGE && c.usage === USAGE_TEENSY40);
}

/**
 * A module in update mode that this site may already use, opened; null if none.
 * Needs no user click.
 * @returns {Promise<HIDDevice|null>}
 */
export async function findBootloader() {
  const dev = (await navigator.hid.getDevices())
    .find((d) => d.vendorId === TEENSY_VID && d.productId === PID_HALFKAY && _isTeensy40(d));
  if (!dev) return null;
  if (!dev.opened) await dev.open();
  return dev;
}

/**
 * Wait for findBootloader() to find the module after a restart.
 * @param {number} timeoutMs
 * @returns {Promise<HIDDevice|null>} null when none appeared: Chrome may not have
 *   permission for it yet, then connectBootloader() from a user click is needed.
 */
export async function waitForBootloader(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const dev = await findBootloader();
    if (dev) return dev;
    await _sleep(200);
  }
  return null;
}

/**
 * Connect to the bootloader. Uses a device already granted to this site if there is
 * one, otherwise opens the HID chooser (call from a user click).
 * @returns {Promise<HIDDevice>} open device, checked to be a Teensy 4.0
 */
export async function connectBootloader() {
  const found = await findBootloader();
  if (found) return found;
  let picked;
  try {
    picked = await navigator.hid.requestDevice({
      filters: [{ vendorId: TEENSY_VID, productId: PID_HALFKAY, usagePage: HALFKAY_USAGE_PAGE }],
    });
  } catch (e) {
    // SecurityError / NotAllowedError: no user activation left, a new click is needed.
    throw new UpdateError("Could not open the device chooser: " + e.message,
      { needsClick: e.name === "SecurityError" || e.name === "NotAllowedError" });
  }
  if (!picked.length) throw new UpdateError("No module in update mode was selected.");
  const dev = picked.find(_isTeensy40);
  if (!dev) throw new UpdateError("The selected device is not a MIDI Thing 2 in update mode.");
  if (!dev.opened) await dev.open();
  return dev;
}

async function _send(dev, report, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = deadline - Date.now();
    let timer;
    const timeout = new Promise((_, rej) => {
      timer = setTimeout(() => rej(new UpdateError("timeout")), Math.max(left, 1));
    });
    try {
      await Promise.race([dev.sendReport(0, report), timeout]);
      return;
    } catch (e) {
      if (e instanceof UpdateError || !dev.opened || Date.now() >= deadline) throw e;
      await _sleep(RETRY_MS); // bootloader busy: try again
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Write the image. The first block erases the chip.
 * @param {HIDDevice} dev from connectBootloader()
 * @param {{ data: Uint8Array, blocks: number[] }} image from checkImage()
 * @param {(done: number, total: number) => void} [onProgress]
 */
export async function flash(dev, image, onProgress) {
  const total = image.blocks.length;
  for (let n = 0; n < total; n++) {
    const off = image.blocks[n];
    const report = new Uint8Array(REPORT_SIZE);
    report[0] = off & 0xff;
    report[1] = (off >> 8) & 0xff;
    report[2] = (off >> 16) & 0xff;
    report.set(image.data.subarray(off, off + BLOCK_SIZE), HEADER_SIZE);
    try {
      await _send(dev, report, n < 5 ? TIMEOUT_FIRST_MS : TIMEOUT_MS);
    } catch (e) {
      throw new UpdateError(
        `Writing stopped at block ${n + 1} of ${total} (${e.message}). The module stays in ` +
        "update mode: connect again and repeat the update.");
    }
    if (onProgress) onProgress(n + 1, total);
  }
}

/** Restart the module from the bootloader. Errors are ignored: the device leaves the bus. */
export async function boot(dev) {
  const report = new Uint8Array(REPORT_SIZE);
  report[0] = 0xff;
  report[1] = 0xff;
  report[2] = 0xff;
  try {
    await _send(dev, report, TIMEOUT_MS);
  } catch (e) {
    // expected when the module restarts before the report completes
  }
  try {
    await dev.close();
  } catch (e) {
    // already gone
  }
}
