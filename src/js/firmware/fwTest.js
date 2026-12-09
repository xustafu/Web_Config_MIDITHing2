/**
 * Internal test page for the firmware update (fwtest.php). Not linked from the editor;
 * to be removed once the Firmware card exists (FIRMWARE_UPLOAD_PLAN.md, section 7).
 *
 * 1. Choose the firmware: "Update from server" or a file. It is loaded and checked; the
 *    module is not touched. The "Start update" box appears.
 * 2. "Start update". Its click gives the user activation the browser's choosers need
 *    (it expires a few seconds after the click), so everything below runs from it:
 *    a. module already in update mode and remembered by Chrome (interrupted update):
 *       go straight to writing;
 *    b. the module's serial port: remembered, or the browser's chooser;
 *    c. restart in update mode (134 baud);
 *    d. module in update mode: remembered (found within WAIT_REMEMBERED_MS), or the
 *       browser's chooser, opened at once; the module appears in it after a moment;
 *    e. write, restart.
 *    If Chrome refuses a chooser because the click is too old, the box asks for one more
 *    click ("Continue") and carries on from there.
 */

import * as teensy from "./teensyLoader.js";
import { fetchVersionJson, releaseFileName, releaseFileUrl } from "./releaseFiles.js";

const THING_MODE_MT2 = 2;
const WAIT_REMEMBERED_MS = 1500;
const $ = (id) => document.getElementById(id);

let file = null;  // { image, name }: the checked firmware
let dev = null;   // open HIDDevice (module in update mode)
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
  $("btn-reboot").disabled = busy;
  $("btn-connect").disabled = busy;
  $("btn-write").disabled = busy || !dev || !file;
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

/**
 * Show the box with a message and an action button.
 * @returns {Promise<boolean>} true when the action is clicked (the code after the await
 *   still runs inside that click's user activation), false on Cancel
 */
function ask(text, action) {
  $("confirm-text").textContent = text;
  $("btn-start").textContent = action;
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

function check(text, name) {
  const image = teensy.checkImage(text); // throws UpdateError with the reason
  log(`File OK: ${name}, ${image.bytes} bytes, ${image.blocks.length} blocks to write.`, "ok");
  file = { image, name };
}

async function writeAndBoot() {
  const t0 = performance.now();
  log(`Writing ${file.name}… do not unplug the module.`);
  await teensy.flash(dev, file.image, progress);
  log(`Written in ${((performance.now() - t0) / 1000).toFixed(1)} s. Restarting the module.`, "ok");
  await teensy.boot(dev);
  dev = null;
  log("Done. Reload the editor to see the new version.", "ok");
}

/** Connect to the module in update mode; asks for one more click if Chrome needs it. */
async function connect() {
  try {
    dev = await teensy.connectBootloader();
  } catch (e) {
    if (!e.needsClick) throw e;
    log("The browser needs one more click to show the module in update mode.", "warn");
    if (!(await ask("Choose the module in update mode in the browser's list.", "Continue"))) {
      throw new Error("Cancelled. The module stays in update mode: start the update again.");
    }
    dev = await teensy.connectBootloader();
  }
  log("Connected to the module in update mode, Teensy 4.0 check passed.", "ok");
}

/** Everything after "Start update" (runs inside its click). */
async function startUpdate() {
  dev = await teensy.findBootloader();
  if (dev) {
    log("Module already in update mode (permission remembered): no restart needed.", "ok");
    return writeAndBoot();
  }

  let got;
  try {
    got = await teensy.getModulePort();
  } catch (e) {
    if (!(e instanceof teensy.UpdateError)) throw e;
    // Cancelled, or no running module: it may be in update mode already.
    log(e.message + " If the module is already in update mode, choose it in the next list.", "warn");
    await connect();
    return writeAndBoot();
  }
  log(got.remembered
    ? "Module found (permission remembered from an earlier update)."
    : "Module chosen in the browser's list.", "ok");

  await teensy.rebootToBootloader(got.port);
  log("Module restarting in update mode…");
  dev = await teensy.waitForBootloader(WAIT_REMEMBERED_MS);
  if (dev) {
    log("Module in update mode found (permission remembered).", "ok");
  } else {
    log("Choose the module in update mode in the browser's list (it appears there after a moment).");
    await connect();
  }
  await writeAndBoot();
}

/** After a firmware is chosen: the Start box. */
async function offerStart() {
  if (!(await ask(`Update the module with ${file.name}? Export your configuration first if you want a backup.`,
    "Start update"))) {
    log("Update cancelled.");
    return;
  }
  await startUpdate();
}

$("btn-server").addEventListener("click", () => run("Update from server", async () => {
  file = null;
  const v = await fetchVersionJson();
  if (!v) throw new Error("firmware/version.json is missing or invalid.");
  const name = releaseFileName(v, THING_MODE_MT2);
  log(`Release on the server: ${v.major}.${v.minor}${v.label ? " " + v.label : ""} build ${v.build} (${v.commit}): ${name}`);
  const res = await fetch(releaseFileUrl(v, THING_MODE_MT2), { cache: "no-store" });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  check(await res.text(), name);
  await offerStart();
}));

$("file").addEventListener("change", () => run("Choose file", async () => {
  file = null;
  const f = $("file").files[0];
  $("file").value = ""; // choosing the same file again fires "change" again
  if (!f) return;
  if (!/\.hex$/i.test(f.name)) throw new Error(`${f.name}: MIDI Thing 2 firmware is a .hex file.`);
  check(await f.text(), f.name);
  await offerStart();
}));

// Manual steps, for testing and recovery.
$("btn-reboot").addEventListener("click", () => run("Restart in update mode", async () => {
  const { port, remembered } = await teensy.getModulePort();
  log(remembered ? "Module found (permission remembered)." : "Module chosen in the browser's list.");
  await teensy.rebootToBootloader(port);
  log('Restart sent. The module should leave the MIDI ports; then press "Connect".', "ok");
}));

$("btn-connect").addEventListener("click", () => run("Connect", async () => {
  dev = await teensy.connectBootloader();
  log("Connected to the module in update mode, Teensy 4.0 check passed.", "ok");
}));

$("btn-write").addEventListener("click", () => run("Write", async () => {
  if (!confirm(`Write ${file.name} to the module?`)) return;
  await writeAndBoot();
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
