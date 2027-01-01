/**
 * The number a share link is stamped with: the lowest schema that says what the
 * link carries, so an older build that cannot play it says so. A part of the
 * generator page (src/pages/index.astro), fetched after the page is usable;
 * `page` is what the page lends it. The newest number the page can READ,
 * SHARE_SCHEMA_LATEST, stays there: an arriving link is read before any part.
 */
const SHARE_SCHEMA = 1;
// v0.0.254: 3 — a link carrying a Drive (master or any track). A pre-249
// build would play it clean and say nothing; the stamp makes it say so.
const SHARE_SCHEMA_DRIVEN = 3;
// 4 — a link carrying what a v0.0.254-261 build reads past in silence: the
// Pulse bass or Sync lead (v0.0.259; an older sanitiser swaps an unknown
// voice for the track's default), a Vowel filter (v0.0.257; the patch's
// type falls back to a biquad) or a texture grid (v0.0.262; the texture
// drifts instead). Those builds read a schema-3 link as their own, so
// only a new number makes them say the link is newer than they are.
const SHARE_SCHEMA_VOICED = 4;
// 5 (v0.0.275) — a link carrying the dissolved Randomise row: Pan, Timing,
// Dynamics, Octave wander, the voice wander, the Randomness patch or
// Passing notes that the LINK carries (in a compact link's diff, or away
// from the page's defaults in a whole tree). A v0.0.274-or-older build
// reads `vary` and nothing else, so it would play such a link with every
// aspect following Randomness; the stamp makes it say the link is newer.
const SHARE_SCHEMA_SPREAD = 5;
// 6: a link naming a dial by its address: a modulation connection, a
// sampling choice or a step rule. The address is dotted now (pad.level,
// dial-address.js); every earlier build reads only pad:level and drops the
// rest, so only a new number makes one say the link is newer than it is.
// Links minted with the old spelling open here exactly as they did.
const SHARE_SCHEMA_ADDRESSED = 6;
// Also 6 — a link carrying Polish (Glue or Tone). An older build reads past
// params.polish in silence and would play the piece unpolished, the same
// reason Drive took 3.
const SHARE_SCHEMA_POLISHED = 6;
// And 6 — a link carrying a track's Enters (27.0 beta 5). An older build
// drops the bar and brings the track in on its staged turn, in silence.
const SHARE_SCHEMA_ENTERS = 6;
// 7: a link whose chords are written ("bII7" as its symbol says). An older
// build keeps each chord's degree and drops the rest, so it would play the
// scale's own chords and say nothing.
const SHARE_SCHEMA_WRITTEN = 7;
// Also 7: a link carrying a walking bass. An older build drops it and plays
// the groove, in silence.
const SHARE_SCHEMA_WALKING = 7;
// 8: a link whose chords come from a song form, or say how many bars each
// lasts. An older build reads past both: it plays the opening chords round
// and round, each for the piece's chord length, and above sixteen chords
// it writes a loop of its own.
const SHARE_SCHEMA_FORM = 8;
// 9: a link whose melody sings blue notes or leaves bars free, or whose pad
// has a chord rhythm. An older build drops all three, in silence.
const SHARE_SCHEMA_FEEL = 9;
// 10: a link whose melody or bass listens, or that names an electric piano,
// a drawbar organ or an electric guitar. An older build plays its default
// voice, and neither player listens, in silence.
const SHARE_SCHEMA_PLAYERS = 10;
// 11: a link with an intro or an ending written for it, or a track that sits pieces out.
// An older build closes plainly, and draws every track in, in silence.
const SHARE_SCHEMA_ENDING = 11;
// 12: a link whose kit has pink or brown noise, or the acoustic kit's noise
// past its middle. An older build plays white, and the middle, in silence.
const SHARE_SCHEMA_NOISE = 12;
// 13: a link whose piece loosens up, whose bass keeps to a figure or whose
// melody is made from it. An older build plays none of them, in silence.
const SHARE_SCHEMA_FIGURE = 13;
// 14: a link whose tracks take turns or whose melody has phrases. An older
// build goes by energy and plays the melody without a form, in silence.
const SHARE_SCHEMA_TURNS = 14;
// 15: a link whose bass plays a pattern, whose kit is the drum machine, whose
// Squelch has an accent, a filter decay or a steepness of its own, or whose
// genre sweeps its spreads. An older build plays none of them, in silence.
const SHARE_SCHEMA_PATTERN = 15;
// 16: a link with the melody on Additive, or a voice rule whose draw is always
// a change. An older build plays its default voice, or draws by weight, in silence.
const SHARE_SCHEMA_ADDITIVE = 16;
/** The stamp the v0.0.171 keys (and a carried genre, v0.0.181) take. */
const SHARE_SCHEMA_ROUTED = 2;

export function createShareSchema(page) {
  const { defaultSpreads, isCompactShare, isPlainObject, SHARE_DIFF_KEY, SHARE_GENRE_KEY, SPREAD_FIELDS } = page;

  /**
   * The lowest schema that can carry these settings without losing anything.
   *
   * Read from the EFFECTIVE params, never from the payload's own shape: all
   * four keys are always present at their defaults (the sanitiser emits
   * them), and a compact link carries only a diff, so presence says nothing
   * either way. What matters is whether a value an older build would drop is
   * actually set.
   *
   * `carried` (v0.0.275) is the payload the link will hold, compact or whole;
   * the spread stamp reads it (see below). Omitted, the settings are read as
   * a whole-tree link.
   */
  function shareSchemaFor(params, engineDefaults, carried = null) {
    // The defaults are handed IN: this scope is outside the block that holds
    // engineModule, and reaching for it here threw at click time — which the
    // share handler's own catch turned into a link that silently never
    // arrived on the clipboard. page-boot caught it.
    const defaults = engineDefaults || null;
    if (/"order":"other"|"(voice|id)":"additive"|"additive":(0\.|[1-9])/.test(JSON.stringify(carried ?? params))) return SHARE_SCHEMA_ADDITIVE;
    if (/"(pattern":(0\.|1)|squelch":(?!{"decay":0.22,"accent":0,"steep":0}){|spreadShape":"|(voice|id)":"machine"|machine":(0\.|[1-9]))/.test(JSON.stringify(carried ?? params))) return SHARE_SCHEMA_PATTERN;
    if (/"(turns":{|phraseForm":"|(plays|leansIn)":(0\.|1))/.test(JSON.stringify(carried ?? params))) return SHARE_SCHEMA_TURNS;
    if (/"(loosens":{|(walkingFigure|fromBass)":(0\.|1))/.test(JSON.stringify(carried ?? params))) return SHARE_SCHEMA_FIGURE;
    if (/"noise(Type":"[pb]|":({"min":[^}]+"max":)?(1\.|2))/.test(JSON.stringify(carried ?? params))) return SHARE_SCHEMA_NOISE;
    const written = (Array.isArray(params.harmony?.seed) && params.harmony.seed.some((slot) => typeof slot?.quality === 'string'))
      || params.genreRules?.chordsAs === 'written'
      || carried?.[SHARE_GENRE_KEY]?.essence?.chordLanguage?.chordsAs === 'written';
    const formed = isPlainObject(params.harmony?.changes) || isPlainObject(params.genreRules?.changes)
      || isPlainObject(carried?.[SHARE_GENRE_KEY]?.essence?.chordLanguage?.changes)
      || (Array.isArray(params.harmony?.seed) && params.harmony.seed.some((slot) => typeof slot?.bars === 'number'));
    const own = carried?.[SHARE_GENRE_KEY]?.essence?.instrumentation?.perTrack;
    const sent = isCompactShare(carried) ? carried[SHARE_DIFF_KEY]?.tracks : params.tracks;
    const sentHarmony = isCompactShare(carried) ? carried[SHARE_DIFF_KEY]?.harmony : params.harmony;
    if ([sentHarmony?.ending, params.genreRules?.ending, carried?.[SHARE_GENRE_KEY]?.essence?.chordLanguage?.ending,
      sentHarmony?.intro, params.genreRules?.intro, carried?.[SHARE_GENRE_KEY]?.essence?.chordLanguage?.intro].some(Boolean)
      || [own, params.genreRules?.perTrack].some((t) => Object.values(t ?? {}).some((row) => row?.sitsOut > 0 || row?.spreadSteps > 0))) return SHARE_SCHEMA_ENDING;
    const MODELLED = ['epiano', 'drawbar', 'electric'];
    if ([sent, own, params.genreRules?.perTrack].some((t) => t?.bass?.walkingListens > 0 || t?.melody?.listens > 0
      || ['melody', 'pad', 'arp'].some((id) => MODELLED.includes(t?.[id]?.voice) || MODELLED.some((v) => Number(t?.[id]?.voiceWeights?.[v]) > 0)
        || (Array.isArray(t?.[id]?.voiceRule?.pool) && t[id].voiceRule.pool.some((row) => MODELLED.includes(row?.id ?? row)))))) return SHARE_SCHEMA_PLAYERS;
    if ([sent, own, params.genreRules?.perTrack].some((t) => t?.melody?.scaleCents?.length > 0 || t?.melody?.restBars > 0
      || t?.pad?.stabs?.length > 0 || t?.pad?.strum > 0
      || t?.bass?.walkingHolds > 0 || t?.bass?.walkingGhosts > 0 || t?.bass?.walkingTriplets > 0)) return SHARE_SCHEMA_FEEL;
    if (formed) return SHARE_SCHEMA_FORM;
    if (written) return SHARE_SCHEMA_WRITTEN;
    const routed = Array.isArray(params.routing) && params.routing.length > 0;
    const sampled = isPlainObject(params.sampling) && Object.keys(params.sampling).length > 0;
    const lfoSet = !!(defaults && defaults.lfo1 && isPlainObject(params.lfo1)
      && params.lfo1.bars !== defaults.lfo1.bars);
    const macroSet = !!(defaults && params.macro1 !== undefined
      && params.macro1 !== defaults.macro1);
    // v0.0.178: an essence re-ruling (tempo, swing, metres, modes, chord
    // change rates) is a genreRules key a pre-178 build reads past — the
    // link would play with only the chord rules — so it carries the stamp.
    const essenceRuled = isPlainObject(params.genreRules)
      && ['bpm', 'swing', 'timeSignatures', 'modes', 'harmonicRhythm', 'energyArc', 'extensionBias', 'dissonanceRange', 'densityBias', 'reverbTail', 'perTrack', 'modeNumerals', 'chordsAs', 'changes', 'intro', 'ending', 'loosens', 'turns', 'articulation', 'pocketMs', 'motifs', 'process'].some((k) => params.genreRules[k] !== undefined);
    const driven = (typeof params.drive === 'number' && params.drive > 0)
      || (isPlainObject(params.tracks) && Object.values(params.tracks)
        .some((t) => isPlainObject(t) && typeof t.drive === 'number' && t.drive > 0));
    const tracks = isPlainObject(params.tracks) ? params.tracks : {};
    const NEWER_VOICES = { bass: ['pulse'], melody: ['sync'] };
    const voiced = Object.entries(NEWER_VOICES).some(([id, ids]) => isPlainObject(tracks[id])
      && (ids.includes(tracks[id].voice)
        || (isPlainObject(tracks[id].voiceWeights) && ids.some((v) => Number(tracks[id].voiceWeights[v]) > 0))));
    const vowelled = isPlainObject(params.patches) && Object.values(params.patches).some((bank) => isPlainObject(bank)
      && Object.values(bank).some((patch) => isPlainObject(patch) && isPlainObject(patch.filter) && patch.filter.type === 'vowel'));
    const textureGrid = isPlainObject(tracks.texture) && ((Array.isArray(tracks.texture.sequencers) && tracks.texture.sequencers.length > 0)
      || isPlainObject(tracks.texture.sequencer));
    const polished = isPlainObject(params.polish)
      && ((typeof params.polish.glue === 'number' && params.polish.glue > 0)
        || (typeof params.polish.tone === 'number' && params.polish.tone !== 0));
    // v0.0.275: the spread stamp reads what the link CARRIES, not what the
    // settings hold. A compact link names an origin the receiver rebuilds
    // with its own compiler and presets — an older build rebuilds a
    // factory preset's pad voice wander 0.15 or a genre's bass pocket as
    // the vary it always was — so only a spread the DIFF carries is one an
    // older build would drop. The settings-against-page-defaults test this
    // replaces stamped 5 on every link from a genre draw or a preset with
    // a wander or pocket, which is nearly every link. A whole-tree link has
    // no origin, so there the page's defaults ARE what the receiver starts
    // from, and any departure from them is carried.
    const compact = isCompactShare(carried);
    const spreadTracks = compact
      ? (isPlainObject(carried[SHARE_DIFF_KEY]) && isPlainObject(carried[SHARE_DIFF_KEY].tracks) ? carried[SHARE_DIFF_KEY].tracks : {})
      : tracks;
    const fresh = defaultSpreads();
    // A diff entry an older build would play the same is not carried news
    // (2026-10-30, bug hunt): `passingNotes: null` removes what no older
    // origin can hold, and a user track arrives whole in a diff — an older
    // build starts one from no vary, i.e. every dial at its default.
    const userIds = new Set((Array.isArray(params.userTracks) ? params.userTracks : []).map((u) => u && u.id));
    const sameAsOld = (id, t, field) => (field === 'passingNotes'
      ? t[field] === null
      : userIds.has(id) && (field === 'macroPatch'
        ? Array.isArray(t[field]) && t[field].length === fresh[field].length && fresh[field].every((d) => t[field].includes(d))
        : JSON.stringify(t[field]) === JSON.stringify(fresh[field])));
    const spread = Object.entries(spreadTracks).some(([id, t]) => isPlainObject(t) && (compact
      ? ['passingNotes', 'macroPatch', ...SPREAD_FIELDS].some((field) => field in t && !sameAsOld(id, t, field))
      : (t.passingNotes !== undefined
        || SPREAD_FIELDS.some((field) => t[field] !== undefined && JSON.stringify(t[field]) !== JSON.stringify(fresh[field]))
        || (Array.isArray(t.macroPatch) && JSON.stringify(t.macroPatch) !== JSON.stringify(fresh.macroPatch)))));
    // Read as the spread stamp is: only an Enters the link itself carries (on a
    // track, or in a genre of the sender's own), not one a stock genre draws
    // at the other end.
    const ownGenre = compact && isPlainObject(carried[SHARE_GENRE_KEY]) ? carried[SHARE_GENRE_KEY] : null;
    const carriedTracks = [spreadTracks, ownGenre?.essence?.instrumentation?.perTrack];
    if (carriedTracks.some((tracks) => isPlainObject(tracks?.bass)
      && ['walking', 'walkingSlide', 'walkingSkips'].some((key) => tracks.bass[key] > 0))) return SHARE_SCHEMA_WALKING;
    if (polished) return SHARE_SCHEMA_POLISHED;
    const enters = carriedTracks
      .some((tracks) => Object.values(isPlainObject(tracks) ? tracks : {}).some((t) => isPlainObject(t) && typeof t.entersAt === 'number'));
    if (enters) return SHARE_SCHEMA_ENTERS;
    const stepRuled = isPlainObject(params.stepRule) && Object.keys(params.stepRule).length > 0;
    if (routed || sampled || stepRuled) return SHARE_SCHEMA_ADDRESSED;
    if (spread) return SHARE_SCHEMA_SPREAD;
    if (voiced || vowelled || textureGrid) return SHARE_SCHEMA_VOICED;
    // The plucked string (v0.0.251) predates schema 3, so 3 announces it to
    // every build that cannot play it.
    const plucked = ['melody', 'arp'].some((id) => isPlainObject(tracks[id]) && (tracks[id].voice === 'string'
      || (isPlainObject(tracks[id].voiceWeights) && Number(tracks[id].voiceWeights.string) > 0)));
    if (driven || plucked) return SHARE_SCHEMA_DRIVEN;
    return lfoSet || macroSet || essenceRuled ? SHARE_SCHEMA_ROUTED : SHARE_SCHEMA;
  }

  /** A link carrying a genre takes at least ROUTED: a pre-181 build reads past
   *  the genre and plays the diff on defaults. */
  return (params, engineDefaults, payload) => Math.max(payload[SHARE_GENRE_KEY] ? SHARE_SCHEMA_ROUTED : 0, shareSchemaFor(params, engineDefaults, payload));
}
