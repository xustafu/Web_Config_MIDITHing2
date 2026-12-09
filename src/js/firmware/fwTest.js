/**
 * Internal test page for the firmware update (fwtest.php). Not linked from the editor;
 * to be removed once the Firmware card exists (FIRMWARE_UPLOAD_PLAN.md, section 7).
 *
 * One click ("Update from server" / "Upload file"):
 *   1. the module's serial port: remembered permission, or the browser's chooser. This
 *      comes first because a chooser needs the click's user activation, which expires
 *      after a few seconds. Choosing the port does not touch the module.
 *   2. load and check the firmware file;
 *   3. "Start update" (a button on the page, not confirm(): its click gives a fresh user
 *      activation), then restart the module in update mode (134 baud);
 *   4. wait briefly for the module in update mode. If Chrome remembers it, continue by
 *      itself; otherwise open the chooser right away, still within the Start click's
 *      activation. The chooser lists the module as soon as it appears. Only if Chrome
 *      refuses the chooser (activation expired) does the "Connect" button take over;
 *   5. write, restart.
 * If the module is already in update mode (interrupted update) and Chrome remembers it,
 * steps 1 and 3 are skipped.
 */

import * as teensy from "./teensyLoader.js";
import { fetchVersionJson, releaseFileName, releaseFileUrl } from "./releaseFiles.js";

const THING_MODE_MT2 = 2;
const WAIT_REMEMBERED_MS = 1500; // then open the chooser while the Start click still counts
const $ = (id) => document.getElementById(id);

let picked = null;  // { image, name }: file chosen with "Choose file…", checked
let pending = null; // { image, name }: update waiting for "Connect"
let dev = null;     // open HIDDevice
let manualImage = null; // last checked file, for the manual Write
let busy = false;

function log(msg, cls) {
  const line = document.createElement("div");
  line.textContent = new Date().toLocaleTimeString() + "  " + msg;
  if (cls) line.className = cls;
  $("log").append(line);
  $("log").scrollTop = $("log").scrollHeight;
}

function refresh() {
  $("btn-server").disabled = busy;
  $("file").disabled = busy;
  $("btn-upload").disabled = busy || !picked;
  $("btn-connect").disabled = busy;
  $("btn-connect").classList.toggle("attention", !!pending);
  $("btn-reboot").disabled = busy;
  $("btn-write").disabled = busy || !dev || !manualImage;
  $("btn-boot").disabled = busy || !dev;
  $("dev-status").textContent = dev ? "Connected to the module in update mode" : "Not connected";
}

function progress(done, total) {
  $("progress").max = total;
  $("progress").value = done;
  $("progress-text").textContent = `${done} / ${total}`;
}

async function run(label, fn) {
  if (busy) return;
  busy = true;
  refresh();
  try {
    await fn();
  } catch (e) {
    log(`${label}: ${e.message}`, "err");
    console.error(e);
  } finally {
    busy = false;
    refresh();
  }
}

function check(text, name) {
  const image = teensy.checkImage(text); // throws UpdateError with the reason
  log(`File OK: ${name}, ${image.bytes} bytes, ${image.blocks.length} blocks to write.`, "ok");
  manualImage = { image, name }; // the manual Write uses the last file checked
  return manualImage;
}

async function loadFromServer() {
  const v = await fetchVersionJson();
  if (!v) throw new Error("firmware/version.json is missing or invalid.");
  const name = releaseFileName(v, THING_MODE_MT2);
  log(`Release on the server: ${v.major}.${v.minor}${v.label ? " " + v.label : ""} build ${v.build} (${v.commit}): ${name}`);
  const res = await fetch(releaseFileUrl(v, THING_MODE_MT2), { cache: "no-store" });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return check(await res.text(), name);
}

/** Show the Start/Cancel panel; resolves true on Start (inside its click), false on Cancel. */
function askStart(name) {
  $("confirm-text").textContent =
    `Update the module with ${name}? Export your configuration first if you want a backup.`;
  $("confirm").hidden = false;
  return new Promise((resolve) => {
    const done = (ok) => {
      $("confirm").hidden = true;
      $("btn-start").onclick = $("btn-cancel").onclick = null;
      resolve(ok);
    };
    $("btn-start").onclick = () => done(true);
    $("btn-cancel").onclick = () => done(false);
  });
}

async function writeAndBoot(file) {
  const t0 = performance.now();
  log(`Writing ${file.name}… do not unplug the module.`);
  await teensy.flash(dev, file.image, progress);
  log(`Written in ${((performance.now() - t0) / 1000).toFixed(1)} s. Restarting the module.`, "ok");
  await teensy.boot(dev);
  dev = null;
  pending = null;
  log("Done. Reload the editor to see the new version.", "ok");
}

/** The one-click update. getFile() runs after the port is chosen. */
async function update(getFile) {
  // 1. Module in update mode already (and remembered)? Otherwise its serial port.
  let port = null;
  dev = await teensy.findBootloader();
  if (dev) {
    log("Module already in update mode (permission remembered): no restart needed.", "ok");
  } else {
    log("Looking for the module…");
    let got;
    try {
      got = await teensy.getModulePort();
    } catch (e) {
      log(e.message, "err");
      log('If the module is already in update mode, press "Connect".');
      pending = await getFile();
      return;
    }
    port = got.port;
    log(got.remembered
      ? "Module found (permission remembered from an earlier update)."
      : "Module chosen in the browser's list.", "ok");
  }

  // 2. File, checked before the module is touched.
  const file = await getFile();

  // 3. Confirm with a click on the page, then restart in update mode.
  log(`Ready: press "Start update" to write ${file.name}.`);
  if (!(await askStart(file.name))) {
    log("Update cancelled.");
    return;
  }
  if (port) {
    await teensy.rebootToBootloader(port);
    log("Module restarting in update mode…");
    // 4. Remembered: found by itself. Otherwise the chooser, while the Start click counts.
    dev = await teensy.waitForBootloader(WAIT_REMEMBERED_MS);
    if (dev) {
      log("Module in update mode found (permission remembered).", "ok");
    } else {
      log("Choose the module in update mode in the browser's list (it appears there after a moment).");
      try {
        dev = await teensy.connectBootloader();
      } catch (e) {
        if (!e.needsClick) throw e;
        pending = { ...file, confirmed: true };
        log('Chrome did not open the list by itself: press "Connect" and choose the module there.', "warn");
        return;
      }
      log("Connected to the module in update mode, Teensy 4.0 check passed.", "ok");
    }
  }

  // 5. Write.
  await writeAndBoot(file);
}

$("btn-server").addEventListener("click", () => run("Update from server", () => update(loadFromServer)));

$("file").addEventListener("change", () => run("Choose file", async () => {
  picked = null;
  const f = $("file").files[0];
  if (!f) return;
  if (!/\.hex$/i.test(f.name)) throw new Error(`${f.name}: MIDI Thing 2 firmware is a .hex file.`);
  picked = check(await f.text(), f.name);
}));

$("btn-upload").addEventListener("click", () => run("Upload file", () => update(async () => picked)));

$("btn-connect").addEventListener("click", () => run("Connect", async () => {
  dev = await teensy.connectBootloader();
  log("Connected to the module in update mode, Teensy 4.0 check passed.", "ok");
  if (pending) {
    if (!pending.confirmed && !confirm(`Update the module with ${pending.name}?`)) {
      log("Update cancelled. The module stays in update mode.");
      pending = null;
      return;
    }
    await writeAndBoot(pending);
  }
}));

// Manual steps, for testing and recovery.
$("btn-reboot").addEventListener("click", () => run("Restart in update mode", async () => {
  const { port, remembered } = await teensy.getModulePort();
  log(remembered ? "Module found (permission remembered)." : "Module chosen in the browser's list.");
  await teensy.rebootToBootloader(port);
  log('Restart sent. The module should leave the MIDI ports; then press "Connect".', "ok");
}));

$("btn-write").addEventListener("click", () => run("Write", async () => {
  if (!confirm(`Write ${manualImage.name} to the module?`)) return;
  await writeAndBoot(manualImage);
}));

$("btn-boot").addEventListener("click", () => run("Restart", async () => {
  await teensy.boot(dev);
  dev = null;
  log("Restart sent: the module should start its current firmware again.", "ok");
}));

if (teensy.isSupported()) {
  navigator.hid.addEventListener("disconnect", (e) => {
    if (dev && e.device === dev) {
      dev = null;
      if (!busy) log("Module in update mode disconnected.");
      refresh();
    }
  });
} else {
  log("This browser lacks Web Serial or WebHID: use Chrome or Edge on a computer.", "err");
  busy = true;
}
refresh();
