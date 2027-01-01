/**
 * New… in a track's voice picker: the four doors to another sound. A part of
 * the generator page (src/pages/index.astro), fetched after the page is
 * usable; `page` is what the page lends it.
 */
import { STARTING_PATCHES, startingPatchFor } from '../starting-patches.js';

export function createNewVoice(page) {
  const {
    asHeading, closeBlendEditor, engine, engineCaps, ENGINE_WORDS, getVoicesTable, isPlainObject, patchIsEdited,
    persistSettings, refreshVoiceSelect, rememberFocus, renderVoiceEditor, scheduleScopeRender, soundingVoice,
    startedVoice, voiceLabel, voiceSetOf,
  } = page;

  let newChooserFocusBack = null;
  function closeNewVoiceChooser(options) {
    const panel = document.getElementById('voice-new-chooser');
    if (!panel) return;
    panel.remove();
    const back = newChooserFocusBack;
    newChooserFocusBack = null;
    if (back && !(options && options.refocus === false)) back();
  }

  /** The panel's own row of actions: Back (inside a door) and Close. */
  function newChooserActions(onBack) {
    const actions = document.createElement('div');
    actions.className = 'blend-actions';
    if (onBack) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'secondary-button new-voice-back';
      back.textContent = '‹ Back';
      back.addEventListener('click', onBack);
      actions.append(back);
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'secondary-button new-voice-close';
    close.textContent = 'Close';
    close.addEventListener('click', closeNewVoiceChooser);
    actions.append(close);
    return actions;
  }

  /** One choice: a name, and one line under it saying what it is — or why not. */
  function newChooserButton(name, words, { disabled = false, title = '', data = {} } = {}) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-button new-voice-door';
    for (const [key, value] of Object.entries(data)) button.dataset[key] = value;
    const strong = document.createElement('span');
    strong.className = 'new-voice-name';
    strong.textContent = name;
    button.append(strong);
    if (words) {
      const line = document.createElement('span');
      line.className = 'new-voice-words';
      line.textContent = words;
      button.append(line);
    }
    button.disabled = disabled;
    if (title) button.title = title;
    return button;
  }

  /** A stock voice, picked exactly as the picker would pick it. */
  function pickStockFromNew(track, voiceId) {
    const select = document.getElementById(`track-voice-${track}`);
    closeNewVoiceChooser();
    if (!select) return;
    select.value = voiceId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /**
   * A starting patch onto a track, at the ENGINE: the host voice picked
   * (holding the voice rule, as any pick does), its stored patch replaced
   * outright — cleared first, since patches merge — and any edit of that
   * voice parked under Edited, so nothing is lost. The editor opens on it.
   */
  function applyStartingPatch(track, id) {
    const made = startingPatchFor(page.voicesExports?.VOICES || {}, voiceSetOf(track), id);
    if (!made || !page.settings.tracks[track]) return false;
    const { voice, patch } = made;
    if (patchIsEdited(track, voice) && isPlainObject(page.settings.patches[track]?.[voice])) {
      if (!isPlainObject(page.settings.voiceDrafts)) page.settings.voiceDrafts = {};
      if (!isPlainObject(page.settings.voiceDrafts[track])) page.settings.voiceDrafts[track] = {};
      page.settings.voiceDrafts[track][voice] = structuredClone(page.settings.patches[track][voice]);
    }
    delete page.settings.tracks[track].userVoice;
    delete page.settings.tracks[track].voiceWeights;
    page.settings.tracks[track].voice = voice;
    const held = isPlainObject(page.settings.tracks[track].voiceRule)
      ? { ...page.settings.tracks[track].voiceRule, chance: 0 }
      : null;
    if (held) page.settings.tracks[track].voiceRule = held;
    if (!isPlainObject(page.settings.patches[track])) page.settings.patches[track] = {};
    page.settings.patches[track][voice] = structuredClone(patch);
    if (engineCaps.patchClear) engine.setParams({ patches: { [track]: { [voice]: null } } });
    engine.setParams({
      tracks: { [track]: { voice, voiceWeights: null, ...(held ? { voiceRule: held } : {}) } },
      patches: { [track]: { [voice]: structuredClone(patch) } },
    });
    startedVoice.set(track, { voice, id, name: STARTING_PATCHES[id].name });
    persistSettings();
    soundingVoice.delete(track);
    refreshVoiceSelect(track);
    scheduleScopeRender(track, true);
    closeNewVoiceChooser();
    const editor = document.getElementById(`voice-editor-${track}`);
    const toggle = document.getElementById(`voice-edit-toggle-${track}`);
    if (editor && !editor.hidden) renderVoiceEditor(track);
    else if (toggle) toggle.click();
    return true;
  }

  async function openNewVoiceChooser(track) {
    const reopening = document.getElementById('voice-new-chooser')?.contains(document.activeElement);
    const keep = reopening ? newChooserFocusBack : null;
    closeNewVoiceChooser({ refocus: false });
    closeBlendEditor();
    newChooserFocusBack = keep || rememberFocus(`#track-voice-${track}`, '#genre-select');
    await getVoicesTable();
    const select = document.getElementById(`track-voice-${track}`);
    if (!select || !page.settings.tracks[track]) return;
    const voiceSet = voiceSetOf(track);
    // Every voice this track can be given: the retired ones are not (retired-voices.js).
    const bank = Object.fromEntries(Object.entries(page.voicesTable?.[voiceSet] || {})
      .filter(([id]) => !page.engineModule.isRetiredVoice(voiceSet, id)));
    const starts = STARTING_PATCHES;
    const categories = Array.isArray(page.voicesExports?.VOICE_CATEGORIES) ? page.voicesExports.VOICE_CATEGORIES : [];
    const categoryLabels = isPlainObject(page.voicesExports?.CATEGORY_LABELS) ? page.voicesExports.CATEGORY_LABELS : {};
    const trackName = page.TRACK_LABELS[track] || track;
    const hostFor = (entry) => (entry.hosts && bank[entry.hosts[voiceSet]] ? entry.hosts[voiceSet] : null);
    // The voice sets that can still play one: a retired host offers nothing.
    const playedOn = (entry) => Object.entries(entry.hosts || {})
      .filter(([set, id]) => !page.engineModule.isRetiredVoice(set, id)).map(([set]) => set);
    const tracksNaming = (entry) => playedOn(entry).map((id) => page.TRACK_LABELS[id] || id).join(', ');
    const entriesOf = (door) => Object.entries(starts).filter(([, entry]) => entry.door === door && playedOn(entry).length);
    const noiseVoices = Object.keys(bank).filter((id) => bank[id].category === 'noise');

    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor new-voice-chooser';
    panel.id = 'voice-new-chooser';
    panel.dataset.track = track;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'voice-new-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'voice-new-title';
    const body = document.createElement('div');
    body.className = 'new-voice-list';
    const actionSlot = document.createElement('div');
    panel.append(title, body, actionSlot);

    const show = (heading, door, fill) => {
      title.textContent = heading;
      panel.dataset.door = door;
      body.innerHTML = '';
      fill();
      actionSlot.replaceChildren(newChooserActions(door === 'doors' ? null : showDoors));
      body.querySelector('button:not(:disabled), select')?.focus();
    };

    function showDoors() {
      show(`New — ${trackName}`, 'doors', () => {
        const instrument = newChooserButton('Instrument', 'Every voice this track has, by kind: keys, plucked, mallets…', { data: { door: 'instrument' } });
        instrument.addEventListener('click', showInstrument);
        const synthAny = entriesOf('synth').some(([, entry]) => hostFor(entry));
        const synth = newChooserButton('Synth',
          synthAny ? 'Start from a plain sound of each kind, then shape it.' : `No plain synth plays on ${trackName}: pick an instrument instead.`,
          { disabled: !synthAny, data: { door: 'synth' } });
        synth.addEventListener('click', showSynth);
        const noiseAny = noiseVoices.length > 0 || entriesOf('noise').some(([, entry]) => hostFor(entry));
        const noise = newChooserButton('Noise',
          noiseAny ? 'White, pink and brown, and this track\'s noise textures.' : 'Noise plays on the Texture track.',
          { disabled: !noiseAny, data: { door: 'noise' } });
        noise.addEventListener('click', showNoise);
        // CLAUDE.md: a control that cannot do what it says says so.
        const sample = newChooserButton('Sample', 'You cannot play your own recordings here yet. Match a sample, in the track’s editor, sets a voice to sound like one.',
          { disabled: true, data: { door: 'sample' } });
        body.append(instrument, synth, noise, sample);
      });
    }

    function showInstrument() {
      show(`Instrument — ${trackName}`, 'instrument', () => {
        const pick = document.createElement('select');
        pick.className = 'genre-select';
        pick.id = `new-voice-instrument-${track}`;
        pick.setAttribute('aria-label', `Instrument for ${trackName}`);
        const first = document.createElement('option');
        first.value = '';
        first.textContent = 'Pick an instrument…';
        pick.append(first);
        const order = [...categories, null];
        for (const category of order) {
          const ids = Object.keys(bank).filter((id) => (category === null
            ? !categories.includes(bank[id].category)
            : bank[id].category === category));
          if (!ids.length) continue;
          const group = document.createElement('optgroup');
          group.label = category === null ? 'Other' : (categoryLabels[category] || category);
          for (const id of ids) {
            const option = document.createElement('option');
            option.value = id;
            option.textContent = voiceLabel(track, id);
            group.append(option);
          }
          pick.append(group);
        }
        pick.addEventListener('change', () => {
          if (pick.value) pickStockFromNew(track, pick.value);
        });
        const hint = document.createElement('p');
        hint.className = 'hint';
        hint.textContent = 'Each plays as it ships. Its dials are in the track\'s editor.';
        body.append(pick, hint);
      });
    }

    function showSynth() {
      show(`Synth — ${trackName}`, 'synth', () => {
        for (const [id, entry] of entriesOf('synth')) {
          const host = hostFor(entry);
          const label = ENGINE_WORDS[entry.engine]?.label || entry.name;
          const button = newChooserButton(label,
            host ? entry.words : `Not on ${trackName}: ${label} plays on ${tracksNaming(entry)}.`,
            {
              disabled: !host,
              title: host ? `${entry.name}: played by ${voiceLabel(track, host)}, its dials opened at the plain starting point.` : '',
              data: { start: id },
            });
          if (host) button.addEventListener('click', () => applyStartingPatch(track, id));
          body.append(button);
        }
      });
    }

    function showNoise() {
      show(`Noise — ${trackName}`, 'noise', () => {
        let colours = 0;
        for (const [id, entry] of entriesOf('noise')) {
          const host = hostFor(entry);
          if (!host) continue;
          colours += 1;
          const button = newChooserButton(entry.name, entry.words, {
            title: `${entry.name}: ${voiceLabel(track, host)} with its weather taken out.`,
            data: { start: id },
          });
          button.addEventListener('click', () => applyStartingPatch(track, id));
          body.append(button);
        }
        for (const id of noiseVoices) {
          const button = newChooserButton(voiceLabel(track, id), 'A noise texture, as it ships.', { data: { voice: id } });
          button.addEventListener('click', () => pickStockFromNew(track, id));
          body.append(button);
        }
        if (colours) {
          const hint = document.createElement('p');
          hint.className = 'hint';
          hint.textContent = 'Rain, wind and surf: start from a colour, then shape it with the Motion and Burst dials in the editor.';
          body.append(hint);
        }
      });
    }

    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeNewVoiceChooser();
    });
    document.body.append(panel);
    showDoors();
  }

  return { openNewVoiceChooser };
}
