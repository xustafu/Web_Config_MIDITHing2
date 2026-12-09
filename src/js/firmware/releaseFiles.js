/**
 * The firmware release on this server: firmware/version.json and the files next to it
 * (FIRMWARE_UPDATE_NOTICE.md, section 3). Shared by the update notice and the firmware
 * update. No DOM access beyond document.baseURI.
 */

export const VERSION_JSON_URL = new URL("firmware/version.json", document.baseURI);

// Modules the release workflow builds, by THING_mode. Any other module gets no notice
// and no update.
export const RELEASE_FILES = {
  // MIDI Thing V2 (Teensy 4.0). For now the notice's link opens the public GitHub release
  // page instead of the file on this server. Change it with each release.
  2: { prefix: "MIDIThing2", ext: "hex", releaseUrl: "https://github.com/Befaco/MIDIThing2/releases/tag/v1.3_RC8" },
  4: { prefix: "MidiThingyRP_2354", ext: "uf2" },  // MIDI Thingy (RP2354)
};

/** Same as release_info.py: <prefix>_v<major>.<minor>[-<label made safe for a file name>].<ext> */
export function releaseFileName(version, thingMode) {
  const f = RELEASE_FILES[thingMode];
  if (!f) return undefined;
  const suffix = String(version.label || "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[_-]+|[_-]+$/g, "");
  return `${f.prefix}_v${version.major}.${version.minor}${suffix ? "-" + suffix : ""}.${f.ext}`;
}

/**
 * Fetch version.json. Returns null when it is missing or invalid (no integer major/minor).
 * @returns {Promise<Object|null>}
 */
export async function fetchVersionJson() {
  try {
    const res = await fetch(VERSION_JSON_URL, { cache: "no-store" });
    if (!res.ok) return null;
    const json = await res.json();
    return json && Number.isInteger(json.major) && Number.isInteger(json.minor) ? json : null;
  } catch (e) {
    return null;
  }
}

/** URL of this module's file in the release, or undefined. */
export function releaseFileUrl(version, thingMode) {
  const name = releaseFileName(version, thingMode);
  return name ? new URL(name, VERSION_JSON_URL).href : undefined;
}
