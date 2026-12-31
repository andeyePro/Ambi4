/**
 * patch-hints.js: what the voice editor says of a voice's dials. For the
 * modelled instruments (instrument-dials.js) each section's heading, then each
 * dial's label, how its value reads, and what you will hear; for every other
 * patch dial, what you will hear. Fetched with the editor, not with the engine:
 * a first visit does not download sentences it cannot show.
 */
export const INSTRUMENT_WORDS = {
  tine: ['Electric piano', {
    bark: ['Bark', 'times', 'How far the tine swings past its pickup. Low is a round, near-pure tone; high growls when a key is struck hard.'],
    touch: ['Touch', 'times', 'How much the bark depends on how hard you play. Low barks the same at any strength; high is mellow when soft and bites when loud.'],
    pickup: ['Pickup offset', 'plain', 'How far off centre the pickup sits. At 0 the note sounds an octave up and hollow; further off it is fuller, then rounder.'],
    ring: ['Tine ring', 'sec', 'How long the struck tine takes to die away at middle C. Lower notes last longer and higher ones less.'],
    tonebar: ['Tonebar', 'pct', 'How much of the note the tonebar carries. More of it leaves a long, soft tail behind the strike.'],
    tonebarRing: ['Tonebar ring', 'sec', 'How long the tonebar takes to die away at middle C: the length of the tail under a held chord.'],
    register: ['Register', 'pct', 'How much the high notes differ from the low ones: shorter, purer and less barking. At 0 every key behaves like middle C.'],
    bell: ['Bell', 'pct', 'The bright ping at the very front of a note. Turn it up for a chiming attack.'],
    bellPitch: ['Bell pitch', 'times', 'How far above the note the ping sits, as a multiple of its pitch.'],
    bellRing: ['Bell ring', 'sec', 'How long the ping lasts at middle C. Short is a tick, long is a chime over the note.'],
    hammer: ['Hammer', 'pct', 'The soft knock of the key and hammer under the start of a note.'],
    damper: ['Damper', 'pct', 'The small thud of the felt coming back when a note ends.'],
    bass: ['Bass', 'db', 'The amplifier\u2019s bass control. Turn it down to leave room for a bass player.'],
    treble: ['Treble', 'db', 'The amplifier\u2019s treble control. Turn it down for a darker, mellower piano.'],
    tremolo: ['Tremolo', 'pct', 'The slow swing of the sound from side to side. At 0 it stays still.'],
    tremoloRate: ['Tremolo rate', 'rate', 'How many times a second the tremolo swings from left to right and back.'],
    variation: ['Variation', 'pct', 'How unlike one another the keys are, and two strikes of one key. At 0 every note is exact.'],
  }],
};

const HINTS = {
  'source.osc1': 'The waveform: a pure sine at the left, then triangle, saw and square, brighter and buzzier as it goes. Between two shapes is a blend of them.',
  'source.osc2': 'A second waveform layered on the first; Mix sets how much of it you hear.',
  'source.shape1': 'The waveform: a pure sine at the left, then triangle, saw and square, brighter and buzzier as it goes. Between two shapes is a blend of them.',
  'source.shape2': 'A second waveform layered on the first; Mix sets how much of it you hear.',
  'source.mix': 'The balance between the two oscillators: all OSC 1 at the left, all OSC 2 at the right.',
  'source.detune': 'How far apart the oscillators sit, in cents: none is one clean tone, a little is warmth, a lot beats and shimmers.',
  'source.octave': 'Which octave the voice plays in: down for weight, up for sparkle.',
  'source.pitch': 'Tunes the kit up or down in semitones: lower is heavier, higher is tighter.',
  'source.noise': 'How much noise rides on the drum: none is a pure tone, full is mostly snap and hiss.',
  'source.fold': 'Folds the wave back on itself as it grows: a little adds edge, a lot turns it snarling and metallic.',
  'source.tilt': 'The colour of the noise bed: brown and rumbling at the left, flat white at the right.',
  'source.bandCentre': 'Where the resonant band sits — the pitch you hear in the bed. Low is a rumble, high is a hiss.',
  'source.bandWidth': 'How wide that band is, in octaves. Narrow whistles at one pitch; wide is closer to open weather.',
  'source.sweepRate': 'How fast the band sweeps up and down. Off at the left; a slow breath a little way in.',
  'source.sweepDepth': 'How far that sweep travels. At zero the band holds still whatever the sweep rate says.',
  'source.gust': 'A slow random walk on level and brightness — the wind picking up and dying back.',
  'source.gustRate': 'How quickly those gusts come and go.',
  'source.burst': 'How many grains land per second: droplets at the bottom, a downpour at the top.',
  'source.burstSharp': 'The character of each grain — soft damp drops at the left, dry bright crackle at the right.',
  'source.swell': 'Stretches the attack into a crescendo — small is a gentle rise, full is storm-scale.',
  'source.glide': 'How far each call slides in pitch, in semitones. Negative falls, positive rises.',
  'source.glideCurve': 'The shape of that slide: even at the left, snapping to the target end at the right.',
  'source.formant1': 'The lower of the two resonances that give the call its vowel — its body.',
  'source.formant2': 'The upper resonance. Far above the first reads as a whistle; close to it, as a hoot.',
  'source.cadence': 'Calls per bar — a single long note at the left, chattering at the right.',
  'source.irregular': 'How unevenly those calls are spaced. Zero is metronomic; higher sounds like a living thing.',
  'filter.type': 'Which part gets through: low-pass the bottom, high-pass the top, band-pass one slice, notch all but one; vowel shapes it like a mouth saying u, o, a, e or i.',
  'filter.cutoff': 'How much of the top end gets through: left is muffled and dark, right is open and bright.',
  'filter.q': 'A peak at the cutoff: a little gives body, a lot rings and whistles.',
  'filter.vowel': 'With the Vowel filter: which vowel the sound speaks, u at the left through o, a and e to i. Between two letters is a blend of them.',
  'filter.envAmount': 'How far each note opens the filter as it starts: none is steady, full is a bright wah on every attack.',
  'adsr.attack': 'How long a note takes to reach full: short is a strike, long is a swell.',
  'adsr.decay': 'How quickly a note falls from its peak to the level it holds.',
  'adsr.sustain': 'The level a note holds while it lasts: none is a pluck, full is a held tone.',
  'adsr.release': 'How long a note takes to fade once it ends: short stops dead, long rings on.',
  'sends.reverb': 'How much of this voice goes to the shared reverb: dry and close at the left, in a hall at the right.',
  'sends.delay': 'How much of this voice goes to the shared echo: none at the left, repeating in time at the right.',
  'fm.ratio': 'How fast the modulator wobbles the carrier, as a multiple of the note: whole numbers sound harmonic and organ-like, in-between numbers ring like bells and metal.',
  'fm.depth': 'How hard the wobble drives the tone: none is a plain sine, 1 is this voice’s own sound, more adds brightness and grit.',
  'fm.bite': 'How long the brightness lasts after the note starts: short is a snap that mellows at once, long stays bright into the tail.',
  'additive.p1': 'The fundamental: the note itself. Lower it and the upper partials carry the tone.',
  'additive.p2': 'The second partial, an octave up: more of it is fuller and brighter.',
  'additive.p3': 'The third partial, an octave and a fifth up: the hollow, reedy colour.',
  'additive.p4': 'The fourth partial this voice is built from (two octaves up on the stab, nearer two and a third on glass): adds shine without changing the pitch.',
  'additive.p5': 'The fifth partial this voice is built from (two octaves and a fifth on the stab, near a flat seventh on glass): a higher, thinner glint.',
  'additive.p6': 'The sixth partial this voice is built from (three octaves up on the organ stab): pure top, air and edge.',
  'additive.p7': 'The seventh partial this voice is built from, higher still: more edge.',
  'additive.p8': 'The eighth partial this voice is built from, the highest: pure top and air.',
  'additive.stretch': 'Pulls the upper partials further from where this voice puts them: zero is this voice’s own sound, right goes sharp and bell-like, left flat and dull.',
  'modal.material': 'What the struck object is made of: metal rings with the overtones of a tube, wood is short and hollow like a bar, glass is pure and high, bell is deep and clangorous.',
  'modal.hardness': 'How hard the mallet strikes: soft is dull with little click, hard is bright with a sharp click and stronger upper overtones.',
  'modal.damping': 'How quickly the ring dies away: left rings on freely, right is choked as if a hand rests on it.',
  'pluck.damping': 'How long the string rings: free and long at the left, muted at the right as if a palm rests on it.',
  'pluck.brightness': 'The tone of the string: dark and soft like a thumb at the left, bright and twangy like a pick at the right.',
  'pluck.position': 'Where the string is plucked: near the bridge at the left is thin and nasal, the middle at the right is round and hollow.',
  'pulse.width': 'How wide the pulse is: thin and nasal near either end, hollow and square in the middle. On a synced saw it does nothing.',
  'pulse.ratio': 'The synced pitch over the note: 1 is a plain tone, higher drags a bright, vocal peak up through the harmonics.',
  'pulse.slave': 'The shape of the synced oscillator: a saw is buzzy and bright, a pulse is hollower and follows Width.',
};

/** What a patch dial says: its words here, or its registry row's own. */
export function patchHint(field, row) {
  const [section, key] = field.split('.');
  return INSTRUMENT_WORDS[section]?.[1][key]?.[2] || HINTS[field] || (row && row.hint) || '';
}
