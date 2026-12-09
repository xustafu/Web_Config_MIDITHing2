/**
 * Intel HEX parser for firmware files (FIRMWARE_UPLOAD_PLAN.md, section 3.3).
 *
 * Only what firmware files use: data (00), end of file (01), extended segment address
 * (02), extended linear address (04). Start address records (03, 05) are ignored.
 * Every line's checksum is checked and the file must end with an end-of-file record,
 * so a truncated or damaged download is refused.
 *
 * No DOM, no device access: safe to run in Node for testing.
 */

export class HexError extends Error {}

/**
 * Parse an Intel HEX file into a flat image.
 * @param {string} text the file's contents
 * @param {number} base address that maps to image offset 0 (e.g. 0x60000000 for Teensy 4)
 * @param {number} size image size in bytes; data outside base … base+size is refused
 * @returns {{ data: Uint8Array, used: Uint8Array, start: number, end: number, bytes: number }}
 *   data: the image, 0xFF where the file has no data; used: 1 for each byte the file
 *   sets; start/end: lowest offset and one past the highest offset with data;
 *   bytes: number of data bytes in the file.
 */
export function parseIntelHex(text, base, size) {
  const data = new Uint8Array(size).fill(0xff);
  const used = new Uint8Array(size);
  let upper = 0; // from record 02 or 04
  let start = Infinity;
  let end = 0;
  let bytes = 0;
  let sawEof = false;

  const lines = String(text).split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].trim();
    if (line === "") continue;
    const where = `line ${n + 1}`;
    if (sawEof) throw new HexError(`Data after the end-of-file record (${where}).`);
    if (line[0] !== ":" || line.length < 11 || line.length % 2 === 0 || /[^0-9A-Fa-f]/.test(line.slice(1))) {
      throw new HexError(`Not an Intel HEX file (${where}).`);
    }
    const rec = new Uint8Array((line.length - 1) / 2);
    for (let i = 0; i < rec.length; i++) rec[i] = parseInt(line.substr(1 + i * 2, 2), 16);
    const len = rec[0];
    if (rec.length !== len + 5) throw new HexError(`Wrong record length (${where}).`);
    let sum = 0;
    for (const b of rec) sum = (sum + b) & 0xff;
    if (sum !== 0) throw new HexError(`Checksum error (${where}): the file is damaged.`);

    const addr16 = (rec[1] << 8) | rec[2];
    const type = rec[3];
    const payload = rec.subarray(4, 4 + len);
    switch (type) {
      case 0x00: {
        const addr = upper + addr16;
        const off = addr - base;
        if (off < 0 || off + len > size) {
          throw new HexError(
            `Data at address 0x${addr.toString(16).toUpperCase()} is outside this module's flash (${where}).`);
        }
        data.set(payload, off);
        used.fill(1, off, off + len);
        start = Math.min(start, off);
        end = Math.max(end, off + len);
        bytes += len;
        break;
      }
      case 0x01:
        sawEof = true;
        break;
      case 0x02:
        if (len !== 2) throw new HexError(`Bad segment address record (${where}).`);
        upper = ((payload[0] << 8) | payload[1]) * 16;
        break;
      case 0x04:
        if (len !== 2) throw new HexError(`Bad address record (${where}).`);
        upper = ((payload[0] << 8) | payload[1]) * 0x10000;
        break;
      case 0x03:
      case 0x05:
        break; // start address: not needed to write flash
      default:
        throw new HexError(`Unknown record type ${type} (${where}).`);
    }
  }
  if (!sawEof) throw new HexError("The file is incomplete (no end-of-file record).");
  if (bytes === 0) throw new HexError("The file contains no firmware data.");
  return { data, used, start, end, bytes };
}
