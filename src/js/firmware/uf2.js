/**
 * UF2 parser and checks for MIDI Thingy (RP2354) firmware: FIRMWARE_UPLOAD_PLAN.md,
 * section 8.3. Constants from the Pico SDK's boot/uf2.h.
 *
 * No DOM, no device access: safe to run in Node for testing.
 */

const MAGIC_START0 = 0x0a324655;
const MAGIC_START1 = 0x9e5d5157;
const MAGIC_END = 0x0ab16f30;
const FLAG_NOT_MAIN_FLASH = 0x00000001;
const FLAG_FAMILY_ID_PRESENT = 0x00002000;

const FAMILY_RP2350_ARM_S = 0xe48bff59;
// Extra block picotool may add for the RP2350 drag-and-drop erratum (E10); not part of
// the image, skipped (see plan, section 8.4).
const FAMILY_ABSOLUTE = 0xe48bff57;

export const FLASH_BASE = 0x10000000;
export const FLASH_LIMIT = 0x10100000; // 1 MB: the image must end well before the saves (8.5)
export const SECTOR_SIZE = 4096;
const PAYLOAD = 256;

export class Uf2Error extends Error {}

/**
 * Check a UF2 file and build the flash image.
 * @param {ArrayBuffer|Uint8Array} buf the file's contents
 * @returns {{ data: Uint8Array, sectors: number[], bytes: number, size: number, blocks: number }}
 *   data: image from FLASH_BASE, 0xFF where the file has no data, a whole number of
 *   sectors long; sectors: offsets of the 4 KB sectors the file touches, ascending;
 *   bytes: payload bytes; size: one past the highest offset with data; blocks: UF2 blocks.
 * @throws {Uf2Error} with a message for the user
 */
export function parseUf2(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length === 0 || u8.length % 512 !== 0) {
    throw new Uf2Error("Not a UF2 file, or the file is incomplete.");
  }
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const count = u8.length / 512;
  const blocks = [];
  let numBlocks = -1;

  for (let i = 0; i < count; i++) {
    const o = i * 512;
    const at = `block ${i + 1}`;
    if (dv.getUint32(o, true) !== MAGIC_START0 || dv.getUint32(o + 4, true) !== MAGIC_START1 ||
        dv.getUint32(o + 508, true) !== MAGIC_END) {
      throw new Uf2Error(`Not a UF2 file, or the file is damaged (${at}).`);
    }
    const flags = dv.getUint32(o + 8, true);
    const addr = dv.getUint32(o + 12, true);
    const size = dv.getUint32(o + 16, true);
    const blockNo = dv.getUint32(o + 20, true);
    const nb = dv.getUint32(o + 24, true);
    const family = dv.getUint32(o + 28, true);

    if (!(flags & FLAG_FAMILY_ID_PRESENT)) throw new Uf2Error(`The file has no chip type (${at}).`);
    if (family === FAMILY_ABSOLUTE) continue;
    if (family !== FAMILY_RP2350_ARM_S) {
      // Never name the chip to the user (plan, rule at the top).
      throw new Uf2Error("This firmware is made for a different board, not for MIDI Thingy.");
    }
    if (flags & FLAG_NOT_MAIN_FLASH) throw new Uf2Error(`The file has data that is not for the flash (${at}).`);
    if (size !== PAYLOAD) throw new Uf2Error(`Unexpected block size (${at}).`);
    if (numBlocks === -1) numBlocks = nb;
    if (nb !== numBlocks || blockNo >= nb) throw new Uf2Error(`Block numbering is inconsistent (${at}).`);
    if (addr % PAYLOAD !== 0 || addr < FLASH_BASE || addr + PAYLOAD > FLASH_LIMIT) {
      throw new Uf2Error(
        `Data at address 0x${addr.toString(16).toUpperCase()} is outside the firmware area (${at}).`);
    }
    blocks.push({ o, addr, blockNo });
  }

  if (blocks.length === 0) throw new Uf2Error("The file contains no firmware data.");
  if (blocks.length !== numBlocks) {
    throw new Uf2Error(`The file is incomplete: ${blocks.length} of ${numBlocks} blocks.`);
  }
  const seen = new Uint8Array(numBlocks);
  for (const b of blocks) {
    if (seen[b.blockNo]) throw new Uf2Error(`Block ${b.blockNo} appears twice.`);
    seen[b.blockNo] = 1;
  }

  let end = 0;
  for (const b of blocks) end = Math.max(end, b.addr - FLASH_BASE + PAYLOAD);
  const data = new Uint8Array(Math.ceil(end / SECTOR_SIZE) * SECTOR_SIZE).fill(0xff);
  const touched = new Set();
  for (const b of blocks) {
    const off = b.addr - FLASH_BASE;
    data.set(u8.subarray(b.o + 32, b.o + 32 + PAYLOAD), off);
    touched.add(off - (off % SECTOR_SIZE));
  }
  const sectors = [...touched].sort((a, b) => a - b);
  return { data, sectors, bytes: blocks.length * PAYLOAD, size: end, blocks: blocks.length };
}
