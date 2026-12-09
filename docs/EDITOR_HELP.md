# MIDI Thing 2 Web Editor: Help

What each part of the editor does. Each entry has a **short** text (one line, fit for a
hover tooltip) and a **full** text (for a help page or a "?" popup), so the same source
works whichever format the help ends up in.

Sections are added as they get written.

---

## Clock port

### Res and Every ×: pulse spacing

**Short:** One pulse every N of the selected resolution. 8th × 3 = a pulse every dotted
quarter.

**Full:**

When a clock output follows MIDI clock, two settings decide how often it pulses:

- **Res** is the note value it counts in: 32nd, 16th, 8th, quarter, half, whole, double
  or long. **qn/24** counts single MIDI clock ticks, 24 per quarter note.
- **Every ×** says how many of those note values pass between pulses. Every × 1 pulses
  on every one; Every × 3 pulses on every third.

Under the two fields, a line shows the resulting spacing between pulses, as a fraction
of a whole note:

| Res | Every × | Shown | Meaning |
|---|---|---|---|
| quarter | 1 | `= 1/4` | a pulse every quarter note |
| 8th | 3 | `= 3/8 · dotted ¼` | a pulse every dotted quarter |
| 16th | 4 | `= 4/16 · ¼` | a pulse every quarter |
| 16th | 5 | `= 5/16` | a pulse every five 16ths |
| quarter | 8 | `= 8/4 · 2 bars` | a pulse every two bars |
| whole | 2 | `= 2 bars` | a pulse every two bars |
| qn/24 | 5 | `= 5 ticks` | a pulse every 5 MIDI clock ticks |

When the spacing is a plain note, a dotted note or a whole number of bars, its name
follows the fraction. Res values of a whole note or longer are shown in bars, and qn/24
in ticks. Bars are counted in 4/4.

The line turns grey when the output runs at its own BPM instead of following MIDI clock,
because Res and Every × don't apply then.

**Changed:** "Every ×" was called "Mult x" in earlier versions of the editor. It works the
same way: it was never a multiplier of the pulse rate, it lengthens the spacing.
