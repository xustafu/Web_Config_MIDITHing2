/**
 * Traverse the HTML DOM up one parent at a time
 * Returns the parent element that meets the criteria
 *
 * @param {HTMLElement} el The element that got clicked
 * @param {Boolean} isClass Whether we should check for a class
 * @param {String} string The class or ID to look for
 *
 * @returns {HTMLElement}
 */
export function getParent(el, isClass, string) {
  let checker;
  do {
    // Stop at the top of the document instead of throwing. Previously, a null or
    // detached starting element (or simply no matching ancestor) walked off the end
    // and threw "Cannot read properties of null (reading 'parentElement')" from
    // inside this loop, which is opaque at the call site - and when that happened
    // during refreshWeb()'s port loop it aborted the whole UI refresh.
    el = el && el.parentElement;
    if (!el) return null;
    checker = isClass ? el.classList.value.includes(string) : el.id && el.id.includes(string);
  } while (!checker);

  return el;
}

/**
 * Box ID getter
 * @param {HTMLElement} el The element from which we start
 * @returns {String}
 */
export function getBoxId(el) {
  let boxParent, boxId;

  // Look for a parent in a try/catch pattern
  // If you don't do it like that it will complain
  // when the li is not in a box
  try {
    boxParent = getParent(el, false, 'box') || undefined;
  } catch (e) {
    // Message to clarify what's happening? // YAGO: not really necessary
  }

  return boxParent ? boxParent.id.substring(boxParent.id.lastIndexOf('box')) : undefined;
}

/**
 * Converts an RGB colour into hex from its r,g,b numbers
 * @param {String} rgb RGB representation of a colour
 */
export function rgbToHex(rgb) {
  const compToHex = a => {
    const hex = a.toString(16);
    return hex.length === 1 ? '0' + hex : hex;
  };
  const rgbArr = rgb.split('(')[1].split(')')[0].split(',');
  rgbArr[0] = parseInt(rgbArr[0]);
  rgbArr[1] = parseInt(rgbArr[1]);
  rgbArr[2] = parseInt(rgbArr[2]);

  return '#' + compToHex(rgbArr[0]) + compToHex(rgbArr[1]) + compToHex(rgbArr[2]);
}

export function calculateVoiceId(voice) {
  let voices = Array.from(new Set(DeviceConfig.ports.map((x) => x.voice)));
  voices = voices.filter((voices) => (voices !== 100 && voices !== -1)); //remove no voices functions
  //voices.sort((a,b)=>a-b);//so that the array is sorted numerically instead of lexicographically
  return "V"+(voices.indexOf(voice)+1);
}

// Note values by MIDI clock ticks (24 per quarter), for clockLengthLabel()
const CLOCK_NOTE_NAMES = { 3: '32nd', 6: '16th', 12: '8th', 24: '¼', 48: '½', 96: 'whole' };

/**
 * Pulse spacing of a clock port following MIDI clock. The firmware pulses every
 * div x mult ticks (IOPort::tickMIDIClock), so this reads "= 3/8 · dotted ¼" for 8th x 3:
 * the fraction stays in the selected unit, plus the note name when it is a plain or
 * dotted note value or a whole number of bars.
 *
 * @param {Number} div PORTCLKDIV in ticks (Res)
 * @param {Number} mult PORTCLKMULT (Every x)
 * @returns {String}
 */
export function clockLengthLabel(div, mult) {
  div = Number(div);
  mult = Number(mult) || 1;
  const ticks = div * mult;
  const bars = n => `${n} ${n === 1 ? 'bar' : 'bars'}`;
  if (div >= 96) return `= ${bars(ticks / 96)}`; // whole, double, long
  if (!CLOCK_NOTE_NAMES[div]) return `= ${ticks} ${ticks === 1 ? 'tick' : 'ticks'}`; // qn/24
  const label = `= ${mult}/${96 / div}`;
  if (mult === 1) return label;
  let name = '';
  if (ticks % 96 === 0) name = bars(ticks / 96);
  else if (CLOCK_NOTE_NAMES[ticks]) name = CLOCK_NOTE_NAMES[ticks];
  else if (ticks % 3 === 0 && CLOCK_NOTE_NAMES[ticks * 2 / 3]) name = `dotted ${CLOCK_NOTE_NAMES[ticks * 2 / 3]}`;
  return name ? `${label} · ${name}` : label;
}
