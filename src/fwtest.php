<?php
// Internal test page for the firmware update (FIRMWARE_UPLOAD_PLAN.md, section 7, steps 1-3).
// Not linked from the editor. Remove once the Firmware card exists.
require __DIR__ . '/includes/build.php';
header('Cache-Control: no-cache');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex" />
  <title>Firmware update test</title>
  <?= mt_import_map() ?>
  <style>
    body { font: 14px/1.4 system-ui, sans-serif; background: #1d1d1d; color: #ddd; max-width: 760px; margin: 24px auto; padding: 0 16px; }
    h1 { font-size: 20px; } h2 { font-size: 15px; margin: 20px 0 6px; color: #fff; }
    .note { color: #aaa; font-size: 13px; }
    button { font: inherit; padding: 6px 12px; margin: 4px 6px 4px 0; cursor: pointer; }
    button:disabled { cursor: default; opacity: .5; }
    .status { margin: 4px 0; color: #fc6; }
    progress { width: 60%; vertical-align: middle; }
    #log { background: #111; border: 1px solid #333; height: 260px; overflow: auto; padding: 8px; font: 12px/1.5 monospace; white-space: pre-wrap; }
    #log .ok { color: #8d8; } #log .err { color: #f77; } #log .warn { color: #fc6; }
    .sep { margin: 0 8px; color: #888; }
    button.attention { outline: 2px solid #fc6; }
    .confirm { margin: 8px 0; padding: 8px 10px; border: 1px solid #fc6; }
    .unplug-warning { margin: 8px 0; padding: 10px 12px; background: #a00; color: #fff; font-weight: bold; }
    .confirm-warning { display: block; margin: 4px 0; color: #f77; font-weight: bold; }
    details { margin-top: 16px; } summary { cursor: pointer; color: #aaa; }
  </style>
</head>
<body>
  <h1>Firmware update test</h1>
  <p class="note">Internal test page. Chrome or Edge on a computer. To recover a module by hand: Teensy
    Loader app for MIDI Thing 2, BOOTSEL button and drag-and-drop of the .uf2 for MIDI Thingy.</p>

  <h2>Module</h2>
  <label><input type="radio" name="module" value="2" checked /> MIDI Thing 2 (.hex)</label>
  <label class="sep"><input type="radio" name="module" value="4" /> MIDI Thingy (.uf2)</label>

  <h2>Update</h2>
  <button id="btn-server" type="button">Update from server</button>
  <span class="sep">or</span>
  <input id="file" type="file" />
  <div class="note">Choose the firmware, then press "Start update". The first time on a computer the browser
    shows two lists: the module, then the module in update mode. If it asks for one more click, press
    "Continue". An interrupted update is finished the same way.</div>
  <div id="unplug-warning" class="unplug-warning" role="alert" hidden>
    Updating: DO NOT UNPLUG THE MODULE, switch off its power or close this page until it says "Done".
  </div>
  <div id="confirm" class="confirm" hidden>
    <span id="confirm-text"></span>
    <span id="confirm-warning" class="confirm-warning" hidden>Do not unplug the module or switch off its power
      during the update.</span>
    <button id="btn-start" type="button">Start update</button>
    <button id="btn-cancel" type="button">Cancel</button>
  </div>
  <div><progress id="progress" value="0" max="1"></progress> <span id="progress-text"></span></div>

  <details>
    <summary>Manual steps</summary>
    <button id="btn-reboot" type="button">Restart module in update mode</button>
    <button id="btn-connect" type="button">Connect</button>
    <button id="btn-write" type="button">Write last checked file</button>
    <button id="btn-boot" type="button">Restart module without writing</button>
    <div class="note">Restart, Connect, then Write (uses the last firmware chosen above).</div>
  </details>
  <div id="dev-status" class="status">Not connected</div>

  <h2>Log</h2>
  <div id="log"></div>
  <p class="note"><a href="./" style="color:#9cf">Back to the editor</a> (reload it after an update).</p>

  <script type="module" src="<?= mt_asset('./js/firmware/fwTest.js') ?>"></script>
</body>
</html>
