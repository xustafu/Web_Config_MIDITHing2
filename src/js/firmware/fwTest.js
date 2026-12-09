/**
 * Internal test page for the firmware update (fwtest.php). Not linked from the editor;
 * to be removed once the Firmware card exists (FIRMWARE_UPLOAD_PLAN.md, section 7).
 */

import * as teensy from "./teensyLoader.js";
import { fetchVersionJson, releaseFileName, releaseFileUrl } from "./releaseFiles.js";

const THING_MODE_MT2 = 2;
const $ = (id) => document.getElementById(id);

let image = null;   // from teensy.checkImage()
let dev = null;     // open HIDDevice
let busy = false;

function log(msg, cls) {
  const line = document.createElement("div");
  line.textContent = new Date().toLocaleTimeString() + "  " + msg;
  if (cls) line.className = cls;
  $("log").append(line);
  $("log").scrollTop = $("log").scrollHeight;
}

function refresh() {
  $("btn-write").disabled = busy || !image || !dev;
  $("btn-boot").disabled = busy || !dev;
  for (const id of ["btn-reboot", "btn-connect", "btn-release", "file"]) $(id).disabled = busy;
  $("dev-status").textContent = dev ? `Connected: ${dev.productName || "Teensy bootloader"} (Teensy 4.0)` : "Not connected";
}

function setImage(img, name) {
  image = img;
  $("file-status").textContent = img
    ? `${name}: ${(img.bytes / 1024).toFixed(1)} KB, ${img.blocks.length} blocks to write`
    : "No file";
  refresh();
}

function checkText(text, name) {
  try {
    const img = teensy.checkImage(text);
    log(`File OK: ${name}, ${img.bytes} bytes, ${img.blocks.length} blocks`, "ok");
    setImage(img, name);
  } catch (e) {
    log(`File refused: ${name}: ${e.message}`, "err");
    setImage(null);
  }
}

async function run(label, fn) {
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

$("btn-release").addEventListener("click", () => run("Load release", async () => {
  const v = await fetchVersionJson();
  if (!v) throw new Error("firmware/version.json is missing or invalid.");
  const name = releaseFileName(v, THING_MODE_MT2);
  log(`version.json: ${v.major}.${v.minor} ${v.label || ""} build ${v.build} (${v.commit}) → ${name}`);
  const res = await fetch(releaseFileUrl(v, THING_MODE_MT2), { cache: "no-store" });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  checkText(await res.text(), name);
}));

$("file").addEventListener("change", () => run("Choose file", async () => {
  const f = $("file").files[0];
  if (!f) return;
  if (!/\.hex$/i.test(f.name)) {
    log(`File refused: ${f.name}: MIDI Thing 2 firmware is a .hex file.`, "err");
    setImage(null);
    return;
  }
  checkText(await f.text(), f.name);
}));

$("btn-reboot").addEventListener("click", () => run("Restart in update mode", async () => {
  await teensy.rebootToBootloader();
  log("Restart sent. The module should leave the MIDI ports; then press \"Connect\".", "ok");
}));

$("btn-connect").addEventListener("click", () => run("Connect", async () => {
  dev = await teensy.connectBootloader();
  log(`Connected to ${dev.productName || "bootloader"}, Teensy 4.0 check passed.`, "ok");
}));

$("btn-write").addEventListener("click", () => run("Write", async () => {
  if (!confirm(`Write ${$("file-status").textContent} to the module?`)) return;
  const t0 = performance.now();
  log("Writing… do not unplug the module.");
  await teensy.flash(dev, image, (done, total) => {
    $("progress").max = total;
    $("progress").value = done;
    $("progress-text").textContent = `${done} / ${total}`;
  });
  log(`Written in ${((performance.now() - t0) / 1000).toFixed(1)} s. Restarting the module.`, "ok");
  await teensy.boot(dev);
  dev = null;
  log("Done. Reload the editor to see the new version.", "ok");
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
      log("Module in update mode disconnected.");
      refresh();
    }
  });
} else {
  log("This browser lacks Web Serial or WebHID: use Chrome or Edge on a computer.", "err");
  for (const id of ["btn-reboot", "btn-connect"]) $(id).hidden = true;
}
refresh();
