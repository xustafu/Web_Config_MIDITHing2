/**
 * Internal test page for the firmware update (fwtest.php). Not linked from the editor;
 * to be removed once the Firmware card exists (FIRMWARE_UPLOAD_PLAN.md, section 7).
 *
 * The module type is chosen at the top (the card will take it from the Identity Reply).
 * Both loaders (teensyLoader.js, rpLoader.js) have the same functions.
 *
 * 1. Choose the firmware: "Update from server" or a file. It is loaded and checked; the
 *    module is not touched. The "Start update" box appears.
 * 2. "Start update". Its click gives the user activation the browser's choosers need
 *    (it expires a few seconds after the click), so everything below runs from it:
 *    a. module already in update mode and remembered by Chrome (interrupted update):
 *       go straight to writing;
 *    b. the module's serial port: remembered, or the browser's chooser;
 *    c. restart in update mode;
 *    d. module in update mode: remembered (found within WAIT_REMEMBERED_MS), or the
 *       browser's chooser, opened at once; the module appears in it after a moment;
 *    e. write, restart.
 *    If Chrome refuses a chooser because the click is too old, the box asks for one more
 *    click ("Continue") and carries on from there.
 */

import * as teensy from "./teensyLoader.js";
import * as rp from "./rpLoader.js";
import { UpdateError } from "./updateError.js";
import { fetchVersionJson, releaseFileName, releaseFileUrl } from "./releaseFiles.js";

const LOADERS = { 2: teensy, 4: rp }; // by THING_mode
const WAIT_REMEMBERED_MS = 1500;
const $ = (id) => document.getElementById(id);

let mode = 2;
let loader = LOADERS[mode];
let file = null;  // { image, name }: the checked firmware
let dev = null;   // connected module in update mode
let busy = false;

function log(msg, cls) {
  const line = document.createElement("div");
  line.textContent = new Date().toLocaleTimeString() + "  " + msg;
  if (cls) line.className = cls;
  $("log").append(line);
  $("log").scrollTop = $("log").scrollHeight;
}

function refresh() {
  const unsupported = !loader.isSupported();
  for (const el of document.querySelectorAll("input[name=module]")) el.disabled = busy;
  $("btn-server").disabled = busy || unsupported;
  $("file").disabled = busy || unsupported;
  $("file").accept = "." + loader.FILE_EXT;
  $("btn-reboot").disabled = busy || unsupported;
  $("btn-connect").disabled = busy || unsupported;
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
function ask(text, action, { warning = false } = {}) {
  $("confirm-text").textContent = text;
  $("confirm-warning").hidden = !warning;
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

function check(buf, name) {
  const image = loader.checkImage(buf); // throws UpdateError with the reason
  log(`File OK: ${name}, ${image.summary}.`, "ok");
  file = { image, name };
}

function connected() {
  const serial = loader.deviceSerial ? loader.deviceSerial(dev) : null;
  log(`Connected to the module in update mode${serial ? ` (USB serial ${serial})` : ""}.`, "ok");
}

async function writeAndBoot() {
  const t0 = performance.now();
  log(`Writing ${file.name}… DO NOT UNPLUG THE MODULE.`, "warn");
  await loader.flash(dev, file.image, progress);
  log(`Written${mode === 4 ? " and verified" : ""} in ${((performance.now() - t0) / 1000).toFixed(1)} s. Restarting the module.`, "ok");
  await loader.boot(dev);
  dev = null;
  log("Done. Reload the editor to see the new version.", "ok");
}

function listHint() {
  return loader.BOOTLOADER_LIST_NAME ? ` (listed as "${loader.BOOTLOADER_LIST_NAME}")` : "";
}

const LIST_CLOSED_BY_ITSELF_MS = 1500;

/**
 * Connect to the module in update mode. Asks for one more click if Chrome refused the
 * list (click too old), or if the list closed by itself almost at once, which happens
 * when another window takes the focus (e.g. Windows opening the module's drive).
 */
async function connect() {
  const t0 = Date.now();
  try {
    dev = await loader.connectBootloader();
  } catch (e) {
    log(`List closed after ${((Date.now() - t0) / 1000).toFixed(1)} s: ${e.message}`, "warn");
    // The pick may have been granted even though the browser reported an error.
    const granted = await loader.findBootloader().catch(() => null);
    if (granted) {
      dev = granted;
      log("The module in update mode is available anyway (permission granted).", "ok");
      connected();
      return;
    }
    const closedByItself = e instanceof UpdateError && Date.now() - t0 < LIST_CLOSED_BY_ITSELF_MS;
    if (!e.needsClick && !closedByItself) throw e;
    log(e.needsClick
      ? "The browser needs one more click to show the module in update mode."
      : "The browser's list closed by itself (another window took the focus).", "warn");
    if (!(await ask(`Choose the module in update mode${listHint()} in the browser's list.`, "Continue"))) {
      throw new Error("Cancelled. The module stays in update mode: start the update again.");
    }
    dev = await loader.connectBootloader();
  }
  connected();
}

/** Everything after "Start update" (runs inside its click), with the unplug warning shown. */
async function startUpdate() {
  $("unplug-warning").hidden = false;
  try {
    await _startUpdate();
  } finally {
    $("unplug-warning").hidden = true;
  }
}

async function _startUpdate() {
  dev = await loader.findBootloader();
  if (dev) {
    log("Module already in update mode (permission remembered): no restart needed.", "ok");
    connected();
    return writeAndBoot();
  }

  let got;
  try {
    got = await loader.getModulePort();
  } catch (e) {
    if (!(e instanceof UpdateError) || e.needsClick) throw e;
    // Cancelled, or no running module: it may be in update mode already.
    log(e.message + " If the module is already in update mode, choose it in the next list.", "warn");
    await connect();
    return writeAndBoot();
  }
  log(got.remembered
    ? "Module found (permission remembered from an earlier update)."
    : "Module chosen in the browser's list.", "ok");

  await loader.rebootToBootloader(got.port);
  log("Module restarting in update mode…");
  dev = await loader.waitForBootloader(loader.WAIT_REMEMBERED_MS || WAIT_REMEMBERED_MS);
  if (dev) {
    log("Module in update mode found (permission remembered).", "ok");
    connected();
  } else if (loader.ASK_BEFORE_BOOTLOADER_LIST) {
    log("Module in update mode. Windows may open a window for its drive: come back here and press \"Continue\".", "warn");
    if (!(await ask(`Windows may have opened a window for the module's drive; you can close it. ` +
      `Press Continue, then choose the module${listHint()} in the browser's list.`, "Continue"))) {
      throw new Error("Cancelled. The module stays in update mode until it is unplugged; start the update again.");
    }
    await connect();
  } else {
    log(`Choose the module in update mode${listHint()} in the browser's list (it appears there after a moment).`);
    await connect();
  }
  await writeAndBoot();
}

/** After a firmware is chosen: the Start box. */
async function offerStart() {
  if (!(await ask(`Update the ${loader.MODULE_NAME} with ${file.name}? Export your configuration first if you want a backup.`,
    "Start update", { warning: true }))) {
    log("Update cancelled.");
    return;
  }
  await startUpdate();
}

for (const el of document.querySelectorAll("input[name=module]")) {
  el.addEventListener("change", () => {
    mode = Number(el.value);
    loader = LOADERS[mode];
    file = null;
    dev = null;
    log(`Module type: ${loader.MODULE_NAME} (.${loader.FILE_EXT}).`);
    if (!loader.isSupported()) log("This browser lacks the APIs this update needs: use Chrome or Edge on a computer.", "err");
    refresh();
  });
}

$("btn-server").addEventListener("click", () => run("Update from server", async () => {
  file = null;
  const v = await fetchVersionJson();
  if (!v) throw new Error("firmware/version.json is missing or invalid.");
  const name = releaseFileName(v, mode);
  log(`Release on the server: ${v.major}.${v.minor}${v.label ? " " + v.label : ""} build ${v.build} (${v.commit}): ${name}`);
  const res = await fetch(releaseFileUrl(v, mode), { cache: "no-store" });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  check(await res.arrayBuffer(), name);
  await offerStart();
}));

$("file").addEventListener("change", () => run("Choose file", async () => {
  file = null;
  const f = $("file").files[0];
  $("file").value = ""; // choosing the same file again fires "change" again
  if (!f) return;
  if (!f.name.toLowerCase().endsWith("." + loader.FILE_EXT)) {
    throw new Error(`${f.name}: ${loader.MODULE_NAME} firmware is a .${loader.FILE_EXT} file.`);
  }
  check(await f.arrayBuffer(), f.name);
  await offerStart();
}));

// Manual steps, for testing and recovery.
$("btn-reboot").addEventListener("click", () => run("Restart in update mode", async () => {
  const { port, remembered } = await loader.getModulePort();
  log(remembered ? "Module found (permission remembered)." : "Module chosen in the browser's list.");
  await loader.rebootToBootloader(port);
  log('Restart sent. The module should leave the MIDI ports; then press "Connect".', "ok");
}));

$("btn-connect").addEventListener("click", () => run("Connect", async () => {
  dev = await loader.connectBootloader();
  connected();
}));

$("btn-write").addEventListener("click", () => run("Write", async () => {
  if (!confirm(`Write ${file.name} to the module?`)) return;
  await writeAndBoot();
}));

$("btn-boot").addEventListener("click", () => run("Restart", async () => {
  await loader.boot(dev);
  dev = null;
  log("Restart sent: the module should start its current firmware again.", "ok");
}));

const onDisconnect = (e) => {
  if (dev && (e.device === dev || e.device === dev.usb)) {
    dev = null;
    if (!busy) log("Module in update mode disconnected.");
    refresh();
  }
};
if ("hid" in navigator) navigator.hid.addEventListener("disconnect", onDisconnect);
if ("usb" in navigator) navigator.usb.addEventListener("disconnect", onDisconnect);
if (!loader.isSupported()) log("This browser lacks the APIs this update needs: use Chrome or Edge on a computer.", "err");
refresh();
