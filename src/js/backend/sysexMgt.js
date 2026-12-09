import { refreshWeb, setDefaultConfig, refreshGlobalSettings, showSlotResult, showSlotStatus } from "./refreshWeb.js";
import { MIDIoutput } from "./initMidi.js";
import { showModal } from "../domScripts.js";
import { calculateVoiceId } from "../helpers.js";
import { onMappingSlotUpdated } from "../mappingsUI.js";
import { onFirmwareInfoReply } from "../firmwareNotice.js";

/************************************************/
/*              RECEIVE SYSEX                   */
/************************************************/
/************************************************/
/*              RECEIVE SYSEX                   */
/************************************************/
/************************************************/
/*              RECEIVE SYSEX                   */
/************************************************/
/************************************************/
/*              RECEIVE SYSEX                   */
/************************************************/


let _moduleBase   = 0x0A; // 0x0A=MT2 (0x08|THING_mode 2), 0x0C=RP (0x08|4)  (firmware: Device = (usbDevNum<<4)|moduleBase)
let _targetDevNum = 0;    // 0-7

export function setModuleBase(base)   { _moduleBase   = base & 0x0F; }
export function setTargetDevNum(num)  { _targetDevNum = num  & 0x07; }
// Read back which device the editor is currently talking to. Needed by callers that
// take an explicit device number rather than using _targetDevNum implicitly -
// sendWipeSaves() in particular, so the UI can wipe the connected module instead of
// assuming device 0.
export function getTargetDevNum()     { return _targetDevNum; }

function _deviceByte() {
  return ((_targetDevNum & 0x07) << 4) | (_moduleBase & 0x0F);
}

// Callback fired once when an identity reply is received (set by sendIdentityRequest).
let _identityReplyCallback = null;
// Fallback timer for when no identity reply arrives — owned here (not by callers) so
// it can be cancelled the moment a real reply lands, guaranteeing onReply fires
// exactly once. Callers used to run their own independent `setTimeout(cb, 500)`
// alongside this — harmless if the reply was slow, but if the reply arrived quickly
// (the common case) that second timer fired anyway 500ms later with no idea the first
// had already happened, sending a second, fully redundant REQ_CONFIG. Two overlapping
// full 12-port config requests can come back with a truncated/garbled batch reply —
// confirmed live: a second reply visibly shorter than the first, chopped into 6-byte
// port records regardless, producing a port read as "no function" with a garbage
// param and crashing refreshWeb(). See caller sites in initMidi.js/domScripts.js.
let _identityFallbackTimer = null;

// Ports with a "function special case" bundle send (funct+midich+param, see sendSysex's
// is_port_midich/is_port_funct/is_port_param branch) in flight. Firmware treats that
// bundle as a port teardown+rebuild (MtCV2SysEx.cpp processPortFunction's "add to
// existing voice" path calls setupPortElement), and its *individual* (non-batch) reply
// can arrive mid-rebuild reporting a transient funct=0/NO-FUNC state before the real
// function is reapplied. Applying that straight into DeviceConfig.ports[].funct was
// harmless as a one-off display blink, but if the arrow was clicked again before the
// port settled, the next bundle send read the corrupted funct=0 back out and re-sent
// it — which firmware applied for real, permanently clearing the port's function.
// Only the batch REQ_CONFIG reply (always triggered ~200ms later via
// requestConfigDebounced) is trusted to clear a port from this map; a fallback timeout
// guards against a port getting stuck ignoring reports forever if that reply never
// comes (e.g. RequestConfig disabled, or a send path with no follow-up refresh).
let _pendingFunctPorts = new Map(); // port_num (0-indexed) -> fallback timeout id

function _markFunctPending(port_num) {
  if (_pendingFunctPorts.has(port_num)) clearTimeout(_pendingFunctPorts.get(port_num));
  const timer = setTimeout(() => _pendingFunctPorts.delete(port_num), 3000);
  _pendingFunctPorts.set(port_num, timer);
}

// Coalescing for the function bundle described above. Because PORTFUNCPARAMETER and
// PORTMIDICHAN are both sent *as* a PORTFUNCTION bundle, a rapid-fire interaction -
// arrow-clicking a CC number from 0 to 45, say - sends one full bundle per click, and
// the firmware treats every one of them as a port teardown+rebuild. That is the
// measured "same port-function command seven times" for a single interaction: the page
// stalls, the module's activity LED sits on, and (before the firmware-side autosave
// coalescing) each rebuild drove a complete EEPROM save-chain rewrite.
//
// Deferring is safe, and is in fact more correct than sending immediately: _storeWebData()
// has already updated DeviceConfig synchronously by this point, and the bundle is rebuilt
// from DeviceConfig when the timer fires - so the send that actually goes out carries the
// value the user settled on, not an intermediate one.
//
// Only the rapid-fire cases are coalesced. A function change (is_port_funct) is a single
// discrete click, the drum special case has ordering requirements against the VOICE
// messages that follow it, and the bulk sendToModule() path calls requestConfig()
// immediately afterwards - all three still send synchronously.
const FUNCT_BUNDLE_COALESCE_MS = 120; // < requestConfigDebounced's 200ms, so the bundle
                                      // always lands before the config request it races
let _pendingFunctBundles = new Map(); // port_num (0-indexed) -> {timer, type_and_num, is_port_midich}

function _scheduleFunctBundle(number, type_and_num, is_port_midich) {
  const existing = _pendingFunctBundles.get(number);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    _pendingFunctBundles.delete(number);
    _sendFunctBundle(number, type_and_num, is_port_midich, false);
  }, FUNCT_BUNDLE_COALESCE_MS);
  _pendingFunctBundles.set(number, { timer, type_and_num, is_port_midich });
}

// Send any coalesced bundles immediately. Call before anything that depends on the
// module already having the current config (a save-to-slot, or a full config request
// that is not the debounced one).
export function flushFunctBundles() {
  if (_pendingFunctBundles.size === 0) return;
  const pending = Array.from(_pendingFunctBundles.entries());
  _pendingFunctBundles.clear();
  pending.forEach(([number, info]) => {
    clearTimeout(info.timer);
    _sendFunctBundle(number, info.type_and_num, info.is_port_midich, false);
  });
}

// Build and send the funct+midich+param bundle for one port, reading DeviceConfig at
// call time so a deferred send carries the latest values.
function _sendFunctBundle(number, type_and_num, is_port_midich, is_send_to_module) {
  const port = DeviceConfig.ports[number];
  if (!port) return;
  var param = port.param;
  if (is_port_midich || (!is_send_to_module && port.isAddToVoice)) {
    for (var i = 0; i < DeviceConfig.ports.length; i++) {
      let p = DeviceConfig.ports[i];
      if (p.voice == param && i != port.port_num - 1) {
        param = p.port_num - 1;
        break;
      }
    }
  }
  var dec_data = new Uint8Array(6);
  dec_data[0] = port.funct;
  dec_data[1] = port.midi_ch;
  dec_data.set(_createParamArray(param), 2);
  _markFunctPending(number);
  _encodeAndSendPacket(type_and_num, PORTFUNCTION, dec_data);
}

// Shared tail of every send: 7-bit encode, wrap in the packet header, transmit, log.
function _encodeAndSendPacket(type_and_num, index, dec_data) {
  var enc_data = new Uint8Array(12);
  var enc_length = _encodeSysEx(dec_data, enc_data); // Decode 7 bit SysEx info from message
  enc_data = enc_data.slice(0, enc_length);

  var send_arr = new Uint8Array(enc_data.length + 4);
  send_arr[0] = _deviceByte(); // Device = (devNum<<4) | 0x08 | moduleID
  send_arr[1] = type_and_num;  // typeAndNumber - Port, MIDI Channel, Voice (3 bits) and number (5 bits)
  send_arr[2] = index;         // Parameter Number
  send_arr[3] = enc_length;    // Parameter Length (56 Max)
  send_arr.set(enc_data, 4);

  MIDIoutput.sendSysex(0x7d, Array.from(send_arr));

  //console log
  var b = [];
  Array.from(send_arr).forEach((x) => {
    b.push(x.toString(16).padStart(2, "0"));
  });
  var console_text = "F0 7D " + b.toString().replaceAll(",", " ").toUpperCase();
  if (LogSentSysex) console.log(console_text + " F7");
  if (LogSentSysex) console.log(" ");
}

/**
 * Send a MIDI Non-Realtime broadcast identity request (F0 7E 7F 06 01 F7).
 * The firmware responds regardless of its usbDevNumber filter, returning its
 * actual device number in the reply.  When the reply arrives, _targetDevNum
 * and _moduleBase are corrected and onReply() is called — exactly once, either
 * from the reply or (if none arrives) the fallbackDelay timeout, never both.
 * onReply gets the reply's THING_mode, or null when no reply arrived (timer or no output),
 * so callers can tell the two apart (firmwareNotice.js needs it).
 * @param {Function|null} onReply  called once with THING_mode or null
 * @param {Number} fallbackDelay  ms to wait for a reply before calling onReply anyway
 */
export function sendIdentityRequest(onReply = null, fallbackDelay = 500) {
  if (_identityFallbackTimer) { clearTimeout(_identityFallbackTimer); _identityFallbackTimer = null; }
  if (MIDIoutput == null) {
    if (onReply) onReply(null); // no MIDI output: skip straight to fallback
    return;
  }
  _identityReplyCallback = onReply;
  MIDIoutput.sendSysex(0x7e, [0x7f, 0x06, 0x01]); // F0 7E 7F 06 01 F7
  if (LogSentSysex) console.log("IDENTITY REQUEST: F0 7E 7F 06 01 F7");
  _identityFallbackTimer = setTimeout(() => {
    _identityFallbackTimer = null;
    const cb = _identityReplyCallback;
    _identityReplyCallback = null;
    if (cb) cb(null);
  }, fallbackDelay);
}

export function onSysexReceive(msg) {
  if (msg.data.length < 5) {
    console.log("Not MIDI Thing Sysex");
    return;
  }

  const sysex_start = msg.data[0];
  const edu         = msg.data[1];
  const sysex_end   = msg.data[msg.data.length - 1];

  if (sysex_start !== 0xf0 || sysex_end !== 0xf7) {
    if (LogRcvdSysex) console.log("Not MIDI Thing Sysex");
    return;
  }

  // --- Non-Realtime identity reply: F0 7E ch 06 02 7D thingMode saveVer ... F7 ---
  if (edu === 0x7e) {
    if (msg.data.length >= 7 &&
        msg.data[3] === 0x06 && msg.data[4] === 0x02 && msg.data[5] === 0x7d) {
      const devNum    = msg.data[2]; // seChannel = usbDeviceNumber (raw byte, not packed)
      const thingMode = msg.data[6]; // fam1 = THING_mode (firmware compile-time constant, varies per build)
      if (LogRcvdSysex) console.log("Identity reply: device", devNum, "THING_mode", thingMode);
      // Firmware up to 1.3 RC1 replies with seChannel = 0x7F ("disregard channel"), not its
      // USB device number. Taking that as device 7 made every later reply from device 0 be
      // dropped by the filter below: no ports shown. Such firmware has no device numbers at
      // all, so keep the estimate from the device name.
      if (devNum <= 7) setTargetDevNum(devNum);
      setModuleBase(0x08 | (thingMode & 0x07)); // bit3=msgType=1, bits[2:0]=moduleID
      if (_identityFallbackTimer) { clearTimeout(_identityFallbackTimer); _identityFallbackTimer = null; }
      const cb = _identityReplyCallback;
      _identityReplyCallback = null;
      if (cb) cb(thingMode);
    }
    return;
  }

  // --- MT2-specific SysEx: F0 7D Device TypeAndNumber Parameter Length Data F7 ---
  if (edu !== 0x7d) {
    if (LogRcvdSysex) console.log("Not MIDI Thing Sysex");
    return;
  }

  if (LogRcvdSysex) {
    console.log("SYSEX RECEIVED:");
    var b = [];
    msg.data.forEach((x) => b.push(x.toString(16).padStart(2, '0')));
    console.log(b.toString().replaceAll(",", " ").toUpperCase());
  }

  const device      = msg.data[2]; // Device = (usbDevNum<<4) | 0x08 | moduleID
  const rxDevNum    = (device >> 4) & 0x07;
  const type_and_num = msg.data[3];
  const parameter   = msg.data[4];
  var   length      = msg.data[5];
  var   enc_data    = msg.data.slice(6, 6 + length);

  // Filter by target USB device number (Device byte bits [6:4])
  if (rxDevNum !== _targetDevNum) {
    if (LogRcvdSysex) console.log("SysEx ignored: from device", rxDevNum, "(targeting", _targetDevNum, ")");
    return;
  }

  //if we receive 53 (hex 35) it's a batch sysex with all ports information in one message
  var type = (type_and_num == 53) ? BATCH_SYSEX : _extractType(type_and_num);
  var num = _extractNumber(type_and_num);

  enc_data = new Uint8Array(enc_data);
  var dec_data = new Uint8Array(enc_data.length);
  length = _decodeSysEx(enc_data, dec_data); // Decode 7 bit SysEx info from message
  dec_data = dec_data.slice(0, length);
  _processSysex(type, num, parameter, dec_data);

  //global constant to check last sysex received and refresh web
  LastSysexRcvd = new Date();
}

function _extractType(type_and_number) {
  // type is first 3 bits of type_and_number (8 bits)
  return (type_and_number & 0xe0) >> 5;
}

function _extractNumber(type_and_number) {
  // number is last 5 bits of type_and_number (8 bits)
  return ((type_and_number & 0x1f) << 3) >> 3;
}

function _processSysex(type, number, param, data) {
  if (type == GENERAL)
    _processGeneralSysex(param, data);
  else if (type == PORT && param == PORTFUNCTION) 
    _processPortFunctionSysex(number, data, false);
  else if (type > 4)
    showModal('error', "Error: type of Sysex command not recognized, must be GENERAL, PORT, MIDI CH. or VOICE");
  else if (type == BATCH_SYSEX) {
    _processBatchSysex(param, data);
    _fixVoices();
  }
  else
    _processParamSysex(type, number, param, data);
}

function _processGeneralSysex(param, data) {
  if (!SYSEX_OBJ[0][param]) {
    if (LogRcvdSysex) console.log("Unknown GENERAL param " + param + " — ignored");
    return;
  }
  var command = SYSEX_OBJ[0][param].index;
  switch (command) {
    case 0: //"SET_DEF_CONFIG":
      if (LogRcvdSysex) console.log("Set predef num." + data[0]);
      if (LogRcvdSysex) console.log(" ");
      setDefaultConfig(data[0]);
      break;
    case 1: //"REQ_CONFIG":
      if (LogRcvdSysex) console.log("Request Config " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 2: { //"SAVE_CONFIG_TO_SLOT": device echoes [result, blocksFree]
      const ok = data[0] === 1;
      const free = data[1];
      if (LogRcvdSysex) console.log("Save to slot " + (ok ? "OK" : "FAILED") + ", " + free + " blocks free");
      if (LogRcvdSysex) console.log(" ");
      showSlotResult('save', ok, free);
      // A save may have just occupied a previously-free slot — refresh the Load list.
      if (ok) sendGeneralSysex(REQ_SLOT_STATUS, 0);
      break;
    }
    case 3: { //"LOAD_CONFIG_FROM_SLOT": device echoes [result, blocksFree]
      const ok = data[0] === 1;
      const free = data[1];
      if (LogRcvdSysex) console.log("Load from slot " + (ok ? "OK" : "FAILED") + ", " + free + " blocks free");
      if (LogRcvdSysex) console.log(" ");
      showSlotResult('load', ok, free);
      // A successful load replaces the device's entire live config — pull it fresh.
      if (ok) {
        sendSysex("GENERAL", 0, "REQ_CONFIG", 0);
        refreshWeb();
      }
      break;
    }
    case 27: //"REQ_FIRMWARE_INFO": firmware version reply, see firmwareNotice.js
      onFirmwareInfoReply(data);
      break;
    case 4: //"SET_LEARN_MODE":
      if (LogRcvdSysex) console.log("Set Learn Mode " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 5: //"MIDI_MERGE":
      if (LogRcvdSysex) console.log("Midi Merge " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 6: //"SER_DEV_OPTIONS":
      _storeGeneralData(SER_DEV_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("SER_DEV_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 7: //"USB_DEV_OPTIONS":
      _storeGeneralData(USB_DEV_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("USB_DEV_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 8: //"USB_HOST1_OPTIONS":
      _storeGeneralData(USB_HOST1_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("USB_HOST1_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 9: //"USB_HOST2_OPTIONS":
      _storeGeneralData(USB_HOST2_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("USB_HOST2_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 10: //"USB_HOST3_OPTIONS":
      _storeGeneralData(USB_HOST3_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("USB_HOST3_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 11: //"USB_HOST4_OPTIONS":
      _storeGeneralData(USB_HOST4_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("USB_HOST4_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 12: //"SER_DEV_OUT_OPTIONS":
      _storeGeneralData(SER_DEV_OUT_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("SER_DEV_OUT_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 13: //"SER_DEV_IN_OPTIONS":
      _storeGeneralData(SER_DEV_IN_OPTIONS, data[0]);
      if (LogRcvdSysex) console.log("SER_DEV_IN_OPTIONS " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      break;
    case 14: //"USE_MIDI_CLOCK":
      _storeGeneralData(USE_MIDI_CLOCK, data[0]);
      if (LogRcvdSysex) console.log("USE_MIDI_CLOCK " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      refreshGlobalSettings();
      break;
    case 15: //"CLOCK_PERIOD": 4-byte Uint32
      _storeGeneralData(CLOCK_PERIOD, new DataView(data.buffer).getUint32(0, true));
      if (LogRcvdSysex) console.log("CLOCK_PERIOD " + new DataView(data.buffer).getUint32(0, true));
      if (LogRcvdSysex) console.log(" ");
      refreshGlobalSettings();
      break;
    case 16: //"USB_DEV_NUMBER":
      if (LogRcvdSysex) console.log("USB_DEV_NUMBER " + data[0]);
      if (LogRcvdSysex) console.log(" ");
      setTargetDevNum(data[0]); // keep _targetDevNum in sync with what firmware reports
      break;
    case 18: { //"REQ_SLOT_STATUS": device echoes [maskLow, maskHigh] — bit i = save slot i holds data
      const usedMask = data[0] | (data[1] << 8);
      if (LogRcvdSysex) console.log("Slot status mask: " + usedMask.toString(2).padStart(10, '0'));
      if (LogRcvdSysex) console.log(" ");
      showSlotStatus(usedMask);
      break;
    }
    case 21: { //"MAPPING_DEFAULT_SINGLE_PAR" (genComMappingDefaultSinglePar) reply: data = [slot, fieldId, value...]
      const slot = data[0];
      const fieldId = data[1];
      const entry = SYSEX_OBJ[MAPPING][fieldId];
      if (!entry) {
        if (LogRcvdSysex) console.log("Unknown MAPPING field id " + fieldId + " — ignored");
        break;
      }
      const valueBytes = data.slice(2);
      const value = new DataView(valueBytes.buffer, valueBytes.byteOffset)["get" + entry.type](0, true);
      if (LogRcvdSysex) console.log("MAPPING slot " + slot + " " + entry.attr + "=" + value);
      if (LogRcvdSysex) console.log(" ");
      _storeMappingData(slot, fieldId, value);
      onMappingSlotUpdated(slot);
      break;
    }
    default:
      if (LogRcvdSysex) console.log("GENERAL sysex unhandled, command index: " + command);
      break;
  }
}

function _processPortFunctionSysex(port_num, data, is_batch) {
  if (is_batch) {
    if (_pendingFunctPorts.has(port_num)) {
      clearTimeout(_pendingFunctPorts.get(port_num));
      _pendingFunctPorts.delete(port_num);
    }
  } else if (_pendingFunctPorts.has(port_num)) {
    // Transient mid-rebuild echo for a port we're still waiting to settle — ignore it,
    // the pending batch reply is what gets trusted. See _pendingFunctPorts above.
    if (LogRcvdSysex) console.log("Ignored transient port function reply for port "+(port_num+1)+" (settling)");
    return;
  }
  //function number
  const funct = data[0];
  var port = DeviceConfig.ports[port_num];
  port.funct = funct;
  //midi channel
  port.midi_ch = (data[1] == "0") ? 1 : data[1];
  var value = 0;
  if (is_batch) {
    // 4-byte little-endian param (matches the non-batch getUint32(true) below) — data
    // here is a plain Array (built in _processBatchSysex), not a Uint8Array, so no
    // .buffer/DataView available; >>>0 keeps it unsigned since data[5]<<24 can set the
    // sign bit for values >=128 (uncommon for real param values, but this is otherwise
    // silently wrong for them, same class of bug as the old double-counted formula).
    value = (data[2] | (data[3] << 8) | (data[4] << 16) | (data[5] << 24)) >>> 0;
  } else {
    //decode param data
    var buf = data.slice(2).buffer;
    var view = new DataView(buf);
    value = view.getUint32(0, true);
  }
  port.param = value;
  //voice values
  var isVoiceFunction = (data[0] >= 1 && data[0] <= 7);
  port.isVoiceFunction = isVoiceFunction;
  port.isNewVoice = (isVoiceFunction && port.port_num-1 == port.param);
  port.isAddToVoice = isVoiceFunction && port.port_num-1 != port.param;
  port.voice = (isVoiceFunction ? port.param : 100);
  port.voice_rep = calculateVoiceId(port.voice);
  // Unknown function id = firmware/editor version skew: the module supports a port
  // function this build doesn't know about. The two `||` fallbacks below keep that from
  // throwing (FirmwareFunctions2Web[funct] would be undefined -> .toUpperCase() throws;
  // DEF_FUNCT_VALUES[funct] would be undefined -> .volts throws, and that one is not
  // gated by LogRcvdSysex, so it would kill the whole config parse). Warn unconditionally
  // so the skew is visible: the fallback silently substitutes MIDINOFUNCTION defaults, so
  // without this the only symptom is a port showing plausible-but-wrong settings.
  const _knownFunct = (FirmwareFunctions2Web[funct] !== undefined) &&
                      (DEF_FUNCT_VALUES[funct] !== undefined);
  if (!_knownFunct) {
    console.warn("Unknown port function id " + funct + " from firmware at port " +
                 port.port_num + " - this editor build may be older than the module. " +
                 "Falling back to MIDINOFUNCTION defaults; displayed values for this " +
                 "port will not reflect the module.");
  }
  //console log
  var funct_name = FirmwareFunctions2Web[funct] || "unknown(" + funct + ")";
  if (LogRcvdSysex && port.isVoiceFunction) console.log("Set port function "+funct_name.toUpperCase()+" at port "+port.port_num+" and voice "+port.voice_rep);
  if (LogRcvdSysex && !port.isVoiceFunction) console.log("Set port function "+funct_name.toUpperCase()+" at port "+port.port_num+" and param "+port.param);
  if (LogRcvdSysex) console.log(" ");
  //set default values
  var def_funct = DEF_FUNCT_VALUES[funct] || DEF_FUNCT_VALUES[MIDINOFUNCTION];
  port.volts = def_funct.volts;
  port.min = def_funct.min;
  port.clip_min = def_funct.min;
  port.max = def_funct.max;
  port.clip_max = def_funct.max;
  //save port object
  DeviceConfig.ports[port_num] = port;
  if (funct_name == "gate"){
    DeviceConfig.voices_port[port.voice].vo_min_note = 0;
    DeviceConfig.voices_port[port.voice].vo_max_note = 120;
  }
  return;
}

function _processBatchSysex(num_ports, array) {
  // 6 bytes per port. A different length means bytes were lost in transit (seen when
  // two config dumps overlap): every record after the gap is shifted, decoding into
  // garbage functions/voices that then crash refreshWeb(). Keep the previous port
  // setup rather than apply it.
  if (array.length !== num_ports * 6) {
    console.warn("Ports batch is " + array.length + " bytes, expected " + (num_ports * 6) +
                 " - message damaged in transit, ignored. Request the config again.");
    return;
  }
  const ports = [];
  for (let i = 0; i < array.length; i++) {
    const last = ports[ports.length - 1];
    if (!last || last.length === 6) {
      ports.push([array[i]]);
    } else {
      last.push(array[i]);
    }
  }
  ports.forEach((port, i) => {
    _processPortFunctionSysex(i, port, true);
  });
  //refreshWeb();
}

function _processParamSysex(type, number, param, data) {
  //if type == 2 && number > 16 it's a voice param at midi channel (number-16)
  if ((type == MIDICH) && (number > 16)) {
    _processMIDIparam(number, param, data); 
    return;
  }
  if (!SYSEX_OBJ[type] || !SYSEX_OBJ[type][param]) {
    if (LogRcvdSysex) console.log("Unknown param", param, "for type", type, "— ignored");
    return;
  }
  const buf = data.buffer;
  const view = new DataView(buf, 0);
  const value = eval("view.get"+SYSEX_OBJ[type][param].type+"(0, true)");
  const attr = SYSEX_OBJ[type][param].attr;
  switch (type) {
    case PORT:
      DeviceConfig.ports[number][attr] = value;
      if (attr == "min" && DeviceConfig.ports[number].funct == MIDIVOICEGATE)
         DeviceConfig.ports[number].clip_max = value;
      //console log 
      if (LogRcvdSysex) console.log("Set PORT PARAM at port "+(number+1)+", "+attr+"="+value);
      break;
    case MIDICH:
      DeviceConfig.midi_channels[number - 1][attr] = value;
      //console log 
      if (LogRcvdSysex) console.log("Set MIDICH PARAM at midi ch."+(number)+", "+attr+"="+value);
      break;
    case VOICE:
      DeviceConfig.voices[number][attr] = value;
      //console log 
      if (LogRcvdSysex) console.log("Set VOICE PARAM at voice "+number+", "+attr+"="+value);
      break;
    default: 
      showModal('error', "Error: type of Sysex command not recognized, must be GENERAL, PORT, MIDI CH. or VOICE");
      break;
  }
}

function _processMIDIparam(number, param, data) {
  //special case: if we receive a sysex MIDI with number > 16, then
  // its a voice param used in all voices at the same midi channel (number-16)
  const midi_ch = Number(number)-17;
  const buf = data.buffer;
  const view = new DataView(buf, 0);
  const value = eval("view.get"+SYSEX_OBJ[VOICE][param].type+"(0, true)");
  const attr = SYSEX_OBJ[VOICE][param].attr;
  DeviceConfig.voices_midi_ch[midi_ch-1][attr] = value;
  //console log
  if (LogRcvdSysex) console.log("Set MIDICH PARAM at midi ch."+midi_ch+", "+attr+"="+value);
}

function _fixVoices(){
  DeviceConfig.ports.forEach((port, i) => {
    port.voice_rep = calculateVoiceId(port.voice);
    DeviceConfig.ports[i] = port;
  });
}

/*! \brief Decode System Exclusive messages.
 SysEx messages are encoded to guarantee transmission of data bytes higher than
 127 without breaking the MIDI protocol. Use this static method to reassemble
 your received message.
 \param inSysEx The SysEx data received from MIDI in.
 \param outData    The output buffer where to store the decrypted message.
 \param inLength The lenght of the input buffer.
 \return The lenght of the output buffer.
 @see encodeSysEx @see getSysExArrayLength
 Code inspired from Ruin & Wesen's SysEx encoder/decoder - http://ruinwesen.com
 */
function _decodeSysEx(inSysEx, outData) {
  var inLength = inSysEx.length;
  var count = 0;
  var msbStorage = 0;
  var byteIndex = 0;

  for (var i = 0; i < inLength; ++i) {
    if (i % 8 == 0) {
      msbStorage = inSysEx[i];
      byteIndex = 6;
    } else {
      var body = inSysEx[i];
      var msb = ((msbStorage >> byteIndex--) & 1) << 7;
      outData[count++] = msb | body;
    }
  }
  return count;
}


/************************************************/
/*           MIDI REALTIME MESSAGES             */
/************************************************/

// MIDI Start (0xFA): arms the RP2040 internal clock timer via startFreeClock().
// Must be sent after switching to internal clock mode or after changing BPM,
// because genComUseMIDIClock and genComClockPERIOD SysEx handlers on RP2040
// do not call startFreeClock() (unlike the Teensy build which auto-starts).
export function sendMidiStart() {
  if (MIDIoutput == null) return;
  MIDIoutput.send([0xFA]);
  if (LogSentSysex) console.log("MIDI START (0xFA) sent");
}

export function sendMidiStop() {
  if (MIDIoutput == null) return;
  MIDIoutput.send([0xFC]);
  if (LogSentSysex) console.log("MIDI STOP (0xFC) sent");
}

// Sends genComWipeSaves (param 17, value=1) to a specific USB device number.
// Device byte = (devNum << 4) | _moduleBase  e.g. devNum=0 → 0x0C for RP2354.
// This intentionally bypasses _targetDevNum so the command can target any
// device on the bus regardless of which one the editor is currently connected to.
export function sendWipeSaves(devNum) {
  if (MIDIoutput == null) return;
  const entry = SYSEX_OBJ[GENERAL][WIPE_SAVES];
  if (!entry) { console.error('sendWipeSaves: WIPE_SAVES missing from SYSEX_OBJ'); return; }
  const dec_data = new Uint8Array(entry.length);
  new DataView(dec_data.buffer)['set' + entry.type.trim()](0, 1, true); // value 1 = execute
  const enc_data = new Uint8Array(entry.length + 2);
  const enc_length = _encodeSysEx(dec_data, enc_data);
  const send_arr = new Uint8Array(enc_length + 4);
  send_arr[0] = ((devNum & 0x07) << 4) | _moduleBase; // custom device byte
  send_arr[1] = 0;              // GENERAL type (0) + number (0)
  send_arr[2] = entry.index;   // genComWipeSaves = 17 (0x11)
  send_arr[3] = enc_length;
  send_arr.set(enc_data.slice(0, enc_length), 4);
  MIDIoutput.sendSysex(0x7d, Array.from(send_arr));
  if (LogSentSysex) {
    const hex = Array.from(send_arr).map(x => x.toString(16).padStart(2,'0')).join(' ');
    console.log('WIPE SAVES device ' + devNum + ': F0 7D ' + hex.toUpperCase() + ' F7');
  }
}

/************************************************/
/*                SEND SYSEX                    */
/************************************************/
/************************************************/
/*                SEND SYSEX                    */
/************************************************/
/************************************************/
/*                SEND SYSEX                    */
/************************************************/
/************************************************/
/*                SEND SYSEX                    */
/************************************************/

export function bpmToPeriod(bpm)       { return Math.round(60000000 / bpm); }
export function periodToBpm(period_us) { return 60000000 / period_us; }

export function sendGeneralSysex(param, value) {
  if (MIDIoutput == null) return;
  const entry = SYSEX_OBJ[GENERAL][param];
  if (!entry) { console.error('sendGeneralSysex: unknown param', param); return; }
  value = Number(value);
  _storeGeneralData(param, value);
  const dec_data = new Uint8Array(entry.length);
  new DataView(dec_data.buffer)['set' + entry.type.trim()](0, value, true);
  const enc_data = new Uint8Array(entry.length + 2);
  const enc_length = _encodeSysEx(dec_data, enc_data);
  const send_arr = new Uint8Array(enc_length + 4);
  send_arr[0] = _deviceByte();
  send_arr[1] = 0; // GENERAL type (0) + number (0)
  send_arr[2] = entry.index;
  send_arr[3] = enc_length;
  send_arr.set(enc_data.slice(0, enc_length), 4);
  MIDIoutput.sendSysex(0x7d, Array.from(send_arr));
  if (LogSentSysex) {
    const hex = Array.from(send_arr).map(x => x.toString(16).padStart(2, '0')).join(' ');
    console.log('GENERAL SYSEX SENT: F0 7D ' + hex.toUpperCase() + ' F7');
  }
}

// MidiOption bit layout, mirroring the firmware's union MidiOption (MIDIDevice.h):
// bit0 In, bit1 Out, bit2 Thru, bit3 Clock, bit4 SysEx.
const DEV_OPT_SYSEX_BIT = 0x10;

// One-shot guard: only ever attempt the SysEx-routing repair below once per session,
// so a module that ignores or rejects the write can't put us in a send/reply loop.
let _usbSysExRepairTried = false;

function _storeGeneralData(param, value) {
  switch (param) {
    case SER_DEV_OPTIONS:
    case USB_DEV_OPTIONS:
    case USB_HOST1_OPTIONS:
    case USB_HOST2_OPTIONS:
    case USB_HOST3_OPTIONS:
    case USB_HOST4_OPTIONS:
    case SER_DEV_OUT_OPTIONS:
    case SER_DEV_IN_OPTIONS:
      DeviceConfig.device_options[param - SER_DEV_OPTIONS] = value;
      // If SysEx output is disabled on the USB device port, the firmware answers
      // SysEx over TRS only and this editor goes deaf over USB. Repair it by OR-ing
      // the bit into the value we just *read*, so the user's other routing bits
      // survive. initMidi.js used to write a hardcoded mask here instead, before
      // reading anything, which clobbered them - see
      // USB_DEV_OPTIONS_CLOBBER_NOTES.md. Reaching this at all requires the reply to
      // have arrived some other way (the connect handler listens on every input,
      // including TRS, for exactly this case).
      if (param === USB_DEV_OPTIONS && !(value & DEV_OPT_SYSEX_BIT) && !_usbSysExRepairTried) {
        _usbSysExRepairTried = true;
        console.warn("USB device port has SysEx output disabled (0x" + value.toString(16) +
                     "); re-enabling it without touching the other routing bits.");
        sendGeneralSysex(USB_DEV_OPTIONS, value | DEV_OPT_SYSEX_BIT);
      }
      break;
    case USE_MIDI_CLOCK:
      DeviceConfig.global_use_midi_clock = !!value;
      break;
    case CLOCK_PERIOD:
      DeviceConfig.global_clock_period = value;
      break;
  }
}

// Sends one field of a mapping slot (genComMappingDefaultSinglePar). Doesn't fit
// sendGeneralSysex (single value at a fixed Parameter=index) or sendSysex (port/voice/
// channel-number-in-TypeAndNumber) — mapping's [slot, fieldId, value...] all ride
// together in the 7-bit-encoded payload, with Parameter fixed at MAPPING_DEFAULT_SINGLE_PAR.
export function sendMappingParam(slot, fieldId, value) {
  if (MIDIoutput == null) return;
  const entry = SYSEX_OBJ[MAPPING][fieldId];
  if (!entry) { console.error('sendMappingParam: unknown field', fieldId); return; }
  value = Number(value);

  const dec_data = new Uint8Array(2 + entry.length);
  dec_data[0] = slot & 0xff;
  dec_data[1] = fieldId & 0xff;
  new DataView(dec_data.buffer, 2)['set' + entry.type](0, value, true);

  const enc_data = new Uint8Array(dec_data.length + 2);
  const enc_length = _encodeSysEx(dec_data, enc_data);
  const send_arr = new Uint8Array(enc_length + 4);
  send_arr[0] = _deviceByte();
  send_arr[1] = 0;                  // TypeAndNumber = GENERAL(0), number 0
  send_arr[2] = MAPPING_DEFAULT_SINGLE_PAR; // Parameter = 21
  send_arr[3] = enc_length;
  send_arr.set(enc_data.slice(0, enc_length), 4);
  MIDIoutput.sendSysex(0x7d, Array.from(send_arr));

  _storeMappingData(slot, fieldId, value);

  if (LogSentSysex) {
    const hex = Array.from(send_arr).map(x => x.toString(16).padStart(2, '0')).join(' ');
    console.log('MAPPING SYSEX SENT: F0 7D ' + hex.toUpperCase() + ' F7');
  }
}

// Resets one mapping slot to its factory preset (genComMappingDefaultRestore). Slots with
// no preset (21-31) come back disabled. The module replies with the slot's restored
// fields as ordinary MAPPING_DEFAULT_SINGLE_PAR messages, which update DeviceConfig.
export function sendMappingRestore(slot) {
  if (MIDIoutput == null) return;
  // The reply omits fields at their default value, so start the local copy from
  // defaults rather than leaving earlier values in place.
  DeviceConfig.mappings[slot] = new MappingConfig(slot);
  const dec_data = new Uint8Array([slot & 0xff]);
  const enc_data = new Uint8Array(dec_data.length + 2);
  const enc_length = _encodeSysEx(dec_data, enc_data);
  const send_arr = new Uint8Array(enc_length + 4);
  send_arr[0] = _deviceByte();
  send_arr[1] = 0;                       // TypeAndNumber = GENERAL(0), number 0
  send_arr[2] = MAPPING_DEFAULT_RESTORE; // Parameter = 22
  send_arr[3] = enc_length;
  send_arr.set(enc_data.slice(0, enc_length), 4);
  MIDIoutput.sendSysex(0x7d, Array.from(send_arr));
  if (LogSentSysex) {
    const hex = Array.from(send_arr).map(x => x.toString(16).padStart(2, '0')).join(' ');
    console.log('MAPPING RESTORE SENT: F0 7D ' + hex.toUpperCase() + ' F7');
  }
}

// Requests one mapping slot's full config. Reuses the existing genComReqConfig
// machinery (ttt = request type, nnnnn = slot number) — sendGeneralSysex already
// encodes REQ_CONFIG's Uint16 payload correctly for this.
// ttt must be 5 (sysexTypeMappingDefault): firmware processRequestCommand() only
// answers 5. This sent 4, the retired user mapping bank, which falls through to
// `default: break` with no reply - so opening the Mappings tab never re-read any slot.
const REQ_TYPE_MAPPING_DEFAULT = 5;
export function requestMappingSlot(slot) {
  sendGeneralSysex(REQ_CONFIG, (REQ_TYPE_MAPPING_DEFAULT << 5) | (slot & 0x1f));
}

function _storeMappingData(slot, fieldId, value) {
  const attr = SYSEX_OBJ[MAPPING][fieldId]?.attr;
  if (!attr) return;
  if (!DeviceConfig.mappings[slot]) DeviceConfig.mappings[slot] = new MappingConfig(slot);
  DeviceConfig.mappings[slot][attr] = value;
}

export function sendParameterSysex(element) {
  var type = element.dataset.mtType;
  var parameter = element.dataset.mtParameter;
  var port_num = Number(element.dataset.mtPort);
  var value = element.value;
  // A radio pair shares one parameter: only the checked one carries its value.
  // Sending both (as sendToModule's bulk loop did) let the last one, value 1, always
  // win - forcing "Use MIDI Clock" on clock ports and LFOs on every JSON load.
  if (element.type == "radio" && !element.checked) return;
  var number = _extractNum(type, port_num);
  if (element.type == "checkbox") {
    element.checked ? (value = 1) : (value = 0);
    //"NoteOffOsc is sent reversed. Checked sends false, not checked sends true"
    if (parameter == "NoteOffOsc") element.checked ? (value = 0) : (value = 1);
  }
  const is_adsr_funct = [MIDIVOICEADSR, MIDIVOICEVEL].includes(DeviceConfig.ports[port_num].funct);
  const is_global_adsr = is_adsr_funct && !DeviceConfig.voices[number].use_local_config_adsr;
  const adsr_params = [
    "ADSRTPredelay", "ADSRLMax", "ADSRTAttack", "ADSRTDecay", "ADSRLSustain", "ADSRRSustain",
    "ADSRTRelease", "ADSRAffectOSC", "ADSRCurveType", "ADSRRetrigMode", "VelAffectADSR"];
  const is_global_adsr_param = adsr_params.includes(parameter) && is_global_adsr;
  if (type == "VOICE" && is_global_adsr_param) {
    var midich = Number(DeviceConfig.ports[port_num].midi_ch);
    sendSysex(type, midich + 17, parameter, value, is_global_adsr_param);
    refreshWeb();
    return;
  }
  sendSysex(type, number, parameter, value, is_global_adsr_param);
  var is_drum_funct = (DeviceConfig.ports[port_num].funct == MIDIDRUMTRIG);
  if (type == "VOICE" && parameter == "VO_MinNote" && (is_drum_funct || is_adsr_funct)) {
    //if drum function and we send clip_min, send also clip_max with same value.
    //Note 0 means "all notes" (range 0-120), as in the OLED menu (doSelectGateNote).
    sendSysex("VOICE", number, "VO_MaxNote", (Number(value) == 0) ? 120 : value);
  }
}

function _extractNum(type, port) {
  var number = Number(port);
  switch (type) {
    case "PORT":
    default:
      //already calculated
      break;
    case "VOICE":
      var voice_port = DeviceConfig.ports[number].voice;
      // from used voices at port we get which one is the used one
      // Ex: voice number at port 8 can be voice 2. Convert voice_port to voice_num.
      number = DeviceConfig.voices_port_used.indexOf(voice_port);
      break;
    case "MIDICH":
      number = DeviceConfig.ports[number].midi_ch;
      break;
  }
  return number;
}


export function sendSysex(dtype, number, dparam, value, is_global_adsr, is_send_to_module=false) {
  if (LogSentSysex) console.log("SYSEX SENT: ");
  if (MIDIoutput == null) return;
  try {
    var type = eval(dtype);
    var param = eval(dparam);
    var index = SYSEX_OBJ[type][param].index;
    var data_type = SYSEX_OBJ[type][param].type;
    var length = SYSEX_OBJ[type][param].length;
    var attr = SYSEX_OBJ[type][param].attr;
    var type_and_num = 32 * (is_global_adsr ? MIDICH : type) + Number(number);
    value = Number(value);
  } catch (error) {
    showModal('error', "Error: SYSEX_OBJ["+dtype+"] or SYSEX_OBJ["+dtype+"]["+dparam+"] not found.");
    console.error(error);
    return;
  }

  if (type == VOICE) {
    switch (param) {
      case LFOPreDelay:
      case ADSRTPredelay:
      case ADSRTAttack:
      case ADSRTDecay:
      case ADSRTRelease:
        value = value * 10;
        break;
      case LFOPeriod:
        value = 10000 / value;
      default:
        break;
    }
  }
  if (type == PORT && param == PORTPERIOD)
    value = parseInt(60000000 / value)
  if (type == PORT && param == PORTGLIDETIME)
    value = value * 10; // UI in ms, firmware in 1/10 ms

  _storeWebData(type, number, attr, value, is_global_adsr, is_send_to_module);

  var dec_data = new Uint8Array(10);
  var send_drum_funct = (type == PORT && param == PORTFUNCTION && value == MIDIDRUMTRIG);
  var is_port_midich = (type == PORT && param == PORTMIDICHAN);
  var is_port_funct = (type == PORT && param == PORTFUNCTION);
  var is_port_param = (type == PORT && param == PORTFUNCPARAMETER);
  if (is_global_adsr && type == VOICE && number >= 18)
    number = number - 18

  // The bundle's payload (funct/midich/param, including the add-to-voice param
  // resolution that used to live here) is now built inside _sendFunctBundle, so that a
  // coalesced send reads DeviceConfig at transmit time rather than at schedule time.
  if (is_port_param || is_port_funct || is_port_midich) {
    // function special case - funct+midich+param always travel together as one
    // PORTFUNCTION bundle, which firmware treats as a port teardown+rebuild.
    // Coalesce the rapid-fire cases (CC/RPN/NRPN number and MIDI channel arrows);
    // send the discrete ones synchronously. See _scheduleFunctBundle above.
    const coalesce = !is_send_to_module && !send_drum_funct && !is_port_funct;
    if (coalesce) {
      _scheduleFunctBundle(number, type_and_num, is_port_midich);
      return;
    }
    _sendFunctBundle(number, type_and_num, is_port_midich, is_send_to_module);
    if (send_drum_funct) _sendDrumVoiceNotes(number);
    return;
  } else {
    var buf = dec_data.buffer;
    var view = new DataView(buf, 0);
    eval("view.set" + data_type + "(0," + value + ",true)");
    dec_data = dec_data.slice(0, length);
  }

  _encodeAndSendPacket(type_and_num, index, dec_data);
}

// Drum special case: convert gate to drum by sending vo min note == vo max note.
// Split out of sendSysex so it can follow the bundle send in the correct order.
function _sendDrumVoiceNotes(number) {
  // from used voices at port we get which one is the used one. Ex: voice number at
  // port 8 can be voice 2. Convert voice_port to voice_num.
  const v = DeviceConfig.ports[number].voice;
  const free_index = DeviceConfig.voices_port_free.indexOf(v);
  if (free_index >= 0) {
    DeviceConfig.voices_port_used.push(v);
    DeviceConfig.voices_port_free.splice(free_index, 1);
  }
  const voice_num = DeviceConfig.voices_port_used.indexOf(v);
  sendSysex("VOICE", voice_num, "VO_MinNote", 60);
  sendSysex("VOICE", voice_num, "VO_MaxNote", 60);
}

function _createParamArray(param)
{
  var funct_arr = new ArrayBuffer(4);
  new ArrayBuffer(4);
  var funct_view = new DataView(funct_arr);
  funct_view.setUint32(0, param, true);
  funct_arr = new Uint8Array(funct_arr);
  return funct_arr;
}

function _storeWebData(type, number, attr, value, is_global_adsr, is_send_to_module = false){
  if (is_global_adsr && type == VOICE){
    //special case of voice parameters of global ADSR 
    DeviceConfig.voices_midi_ch[number - 18][attr] = value;
    if (LogSentSysex) console.log("Set GLOBAL MIDICH PARAM at midi ch."+(number-17)+", "+attr+"="+value);
  } else {
    switch (type) {
      case PORT:
        if (attr == "funct"){
          // reset default values - but not when replaying a loaded config
          // (sendToModule): DeviceConfig then holds the file's values, which the
          // reset would wipe before the parameter sends that follow read them.
          if (!is_send_to_module) _resetValues(number);
          if (value == MIDIDRUMTRIG){
            // special case of DRUM function. clip_min and clip_max get 0-120
            DeviceConfig.voices_port[number].vo_min_note = 60;
            DeviceConfig.voices_port[number].vo_max_note = 60;
          }
          if (LogSentSysex) console.log("Set FUNCT "+FirmwareFunctions2Web[value]+" at port "+(number+1));
        }else {
          DeviceConfig.ports[number][attr] = value;
          // On a clock port the function parameter is the divider: firmware re-applies
          // the parameter as the divider on every PORTFUNCTION (e.g. a MIDI channel
          // change), so a stale param would undo the divider just set.
          if (attr == "clk_div" && DeviceConfig.ports[number].funct == MIDICLOCK)
            DeviceConfig.ports[number].param = value;
          if (LogSentSysex) console.log("Set PORT PARAM at port"+(number+1)+", "+attr+"="+value);
        }
        break;
      case VOICE:
        var port_num = DeviceConfig.voices_port_used[number];
        DeviceConfig.voices_port[port_num][attr] = value;
        DeviceConfig.voices[number][attr] = value;
        if (LogSentSysex) console.log("Set VOICE PARAM at voice "+number+", "+attr+"="+value);
        break;
      case MIDICH:
        DeviceConfig.midi_channels[number-1][attr] = value;
        if (LogSentSysex) console.log("Set MIDICH PARAM at midi ch."+(number)+", "+attr+"="+value);
        break;
      default:
        break;
    }
  }
}

function _resetValues(num)
{
  DeviceConfig.ports[num].clip_min = 0;
  DeviceConfig.ports[num].clip_max = 0;
  DeviceConfig.ports[num].cal_min = 0;
  DeviceConfig.ports[num].cal_max = 0;
  DeviceConfig.ports[num].delay = 0;
  DeviceConfig.ports[num].pulse_time = 10;
  DeviceConfig.ports[num].period = 1000000;
  DeviceConfig.ports[num].clk_div = 24;
  DeviceConfig.ports[num].clk_pulse_width = 99;
  DeviceConfig.ports[num].clk_mult = 1;
  DeviceConfig.ports[num].start_stop_clock = true;
  DeviceConfig.ports[num].use_midi_clock = true;
  DeviceConfig.ports[num].gate_pulse = false;
  DeviceConfig.voices_port[num] = new VoiceConfig();
  var index = DeviceConfig.voices_port_used.indexOf(num);
  if (index >= 0) DeviceConfig.voices[index] = new VoiceConfig();
}

/*! \brief Encode System Exclusive messages.
 SysEx messages are encoded to guarantee transmission of data bytes higher than
 127 without breaking the MIDI protocol. Use this static method to convert the
 data you want to send.
 \param inData The data to encode. Uint8Array 
 \param outSysEx The output buffer where to store the encoded message. Uint8Array (size inData*8/7+1)
 \param inLength The lenght of the input buffer.
 \return The lenght of the encoded output buffer.
 @see decodeSysEx
 Code inspired from Ruin & Wesen's SysEx encoder/decoder - http://ruinwesen.com
 */
function _encodeSysEx(inData, outSysEx) {
  var inLength = inData.length;
  var outLength = 0; // Num bytes in output array.
  var count = 0; // Num 7bytes in a block.
  var outIndex = 0;
  var inIndex = 0;
  outSysEx[0] = 0;
  
  for (var i = 0; i < inLength; ++i) {
    var data = inData[i];
    var msb = data >> 7;
    var body = data & 0x7f;

    outSysEx[0 + outIndex] = outSysEx[0 + outIndex] | (msb << (6 - count));
    outSysEx[1 + count + outIndex] = body;

    if (count++ == 6) {
      outIndex += 8;
      outLength += 8;
      outSysEx[0 + outIndex] = 0;
      count = 0;
    }
  }
  return outLength + count + (count != 0 ? 1 : 0);
}