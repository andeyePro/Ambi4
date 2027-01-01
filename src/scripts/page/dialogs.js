/**
 * Two small dialogs, built when they are asked for: the list of keyboard
 * shortcuts, and "Back to factory" with the changes it would undo. A part of the generator page
 * (src/pages/index.astro), fetched after the page is usable; `page` is what the
 * page lends it.
 */

export function createDialogs({ asHeading, shortcutSlots, closeShortcutSheet, rememberFocus }) {
  /** The sheet: the factory-confirm dialog's shape, built on demand. */
  function openShortcuts() {
    if (document.getElementById('shortcut-sheet')) return;
    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor shortcut-sheet';
    panel.id = 'shortcut-sheet';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'shortcut-sheet-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'shortcut-sheet-title';
    title.textContent = 'Keyboard shortcuts';
    const list = document.createElement('dl');
    list.className = 'shortcut-list';
    const row = (keys, what) => {
      const dt = document.createElement('dt');
      dt.textContent = keys;
      const dd = document.createElement('dd');
      dd.textContent = what;
      list.append(dt, dd);
    };
    shortcutSlots().forEach((slot, i) => {
      row(String(i + 1), `${slot.name}${slot.kind === 'genre' ? ' ☆' : ''}`);
    });
    row('[  ]', 'Previous / next genre, or preset');
    row('S  A', 'Simple / Advanced tab');
    row('⌘Z  ⇧⌘Z', 'Undo / redo anything');
    row('↑  ↓', 'A focused dial up or down one step of its readout (1 bpm on Tempo); Page Up/Down ten');
    row('Backspace', 'A focused dial back to its default (Tempo, Swing, Reverb tail: the genre\u2019s or preset\u2019s own)');
    row('P', 'Pin a focused dial to Simple, or unpin it');
    row('?', 'This sheet');
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'Star genres with the ☆ beside the genre picker and they take the first numbers. ' +
      'The keys rest while Musical typing is on, because there they play notes.';
    const actions = document.createElement('div');
    actions.className = 'genre-fav-actions';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'secondary-button shortcut-sheet-close';
    done.textContent = 'Close';
    done.addEventListener('click', closeShortcutSheet);
    actions.append(done);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' || event.key === '?') {
        event.preventDefault();
        closeShortcutSheet();
      }
    });
    panel.append(title, list, note, actions);
    document.body.append(panel);
    done.focus();
  }

  /** Asks before `changes`, a list of lines, are undone by `run`. */
  function confirmFactory(what, changes, run, verb) {
    document.getElementById('factory-confirm')?.remove();
    // Opened from the leave-guard, a Go that settles the row removes the
    // button that opened it: the guard's own next control is the relative.
    const focusBack = rememberFocus(() => document.querySelector('#leave-guard button'), '#genre-select');
    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor factory-confirm';
    panel.id = 'factory-confirm';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'factory-confirm-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'factory-confirm-title';
    title.textContent = `${verb} — ${what}`;
    const lead = document.createElement('p');
    lead.className = 'hint factory-confirm-count';
    lead.textContent = `This undoes ${changes.length} changes.`;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Show them';
    const list = document.createElement('ul');
    list.className = 'factory-confirm-list';
    for (const line of changes) {
      const item = document.createElement('li');
      item.textContent = line;
      list.append(item);
    }
    details.append(summary, list);
    const actions = document.createElement('div');
    actions.className = 'genre-fav-actions';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'secondary-button factory-confirm-go';
    go.textContent = verb;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary-button factory-confirm-cancel';
    cancel.textContent = 'Cancel';
    go.addEventListener('click', () => { panel.remove(); run(); focusBack(); });
    cancel.addEventListener('click', () => { panel.remove(); focusBack(); });
    // v0.0.207: Esc is Cancel, as in every other dialog here.
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.preventDefault(); panel.remove(); focusBack(); }
    });
    actions.append(go, cancel);
    panel.append(title, lead, details, actions);
    document.body.append(panel);
    go.focus();
  }

  return { openShortcuts, confirmFactory };
}
