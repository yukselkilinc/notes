const KEY = 'horizon.v1';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return node;
};
const button = (textContent, onclick, className = 'btn') => el('button', { type: 'button', textContent, onclick, className });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const darkPref = matchMedia('(prefers-color-scheme:dark)');

let state = load();
let query = '';
let goalTab = 'active';
let toastTimer = 0;
let editing = false;
let searching = false;
let hideAchieved = false;
let typedText = ''; // the search field exactly as typed
let beforeSearch = 0; // where the page was scrolled when search began
const selected = new Set();
const PIN_LIMIT = 5;

function clean(n) {
  if (!n || typeof n !== 'object' || typeof n.id !== 'string') return null;
  return {
    id: n.id,
    title: String(n.title || ''),
    body: String(n.body || ''),
    kind: n.kind === 'note' ? 'note' : 'goal',
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(n.deadline) ? n.deadline : '',
    steps: Array.isArray(n.steps) ? n.steps.filter(Boolean).map(s => ({ text: String(s.text || ''), done: !!s.done })) : [],
    focus: Number(n.focus) || 0,
    weight: Math.min(5, Math.max(0, Math.round(Number(n.weight) || 0))),
    done: !!n.done,
    achieved: n.done ? Number(n.achieved) || 0 : 0,
    folder: typeof n.folder === 'string' ? n.folder : '',
    order: Number(n.order) || 0,
    rank: Number(n.rank) || Number(n.created) || Date.now(),
    priority: Math.min(3, Math.max(0, Math.round(Number(n.priority) || 0))),
    deleted: Number(n.deleted) || 0,
    created: Number(n.created) || Date.now(),
    updated: Number(n.updated) || Date.now()
  };
}

function cleanFolders(list) {
  return (Array.isArray(list) ? list : []).filter(f => f && typeof f.id === 'string').map(f => ({ id: f.id, name: String(f.name || 'Untitled'), kind: f.kind === 'note' ? 'note' : 'goal' }));
}

function load() {
  const prefs = { theme: 'auto' };
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    const data = JSON.parse(raw);
    if (data && Array.isArray(data.notes)) return { notes: data.notes.map(clean).filter(Boolean), folders: cleanFolders(data.folders), prefs: { ...prefs, theme: data.theme || 'auto', ...data.prefs } };
  } catch (e) {
    try { if (raw) localStorage.setItem(KEY + '.damaged', raw); } catch (_) {}
  }
  return { notes: [], folders: [], prefs };
}

const isEmpty = n => n.kind === 'note' && !n.title.trim() && !n.body.trim();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ notes: state.notes.filter(n => !isEmpty(n)), folders: state.folders, prefs: state.prefs }));
  } catch (e) {
    toast('Could not save on this device.', 'Save backup', exportAll);
  }
}

const get = id => state.notes.find(n => n.id === id);
const live = () => state.notes.filter(n => !n.deleted && !isEmpty(n));
const goals = () => live().filter(n => n.kind === 'goal');

function daysLeft(date) {
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
}

const iso = d => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const pretty = date => new Date(date + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function dueText(n) {
  if (!n.deadline) return 'No due date';
  const d = daysLeft(n.deadline);
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  if (d < 0) return `${unit(-d, 'day')} overdue`;
  return `${d} days left`;
}

function after(amount, what) {
  const d = new Date();
  d.setHours(12);
  if (what === 'days') d.setDate(d.getDate() + amount);
  else {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + amount);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  }
  return iso(d);
}

const pinnedCount = except => goals().filter(n => n.focus && !n.done && n !== except).length;
const pinWarning = () => alert(`You already have ${PIN_LIMIT} pinned goals. Unpin one first, then pin this one.`);

function setFocus(n, on) {
  if (on && pinnedCount(n) >= PIN_LIMIT) { pinWarning(); return false; }
  n.focus = on ? Date.now() : 0;
  return true;
}

const progress = n => {
  const total = n.steps.length;
  const done = n.steps.filter(s => s.done).length;
  return { total, done, pct: total ? Math.round(done / total * 100) : 0 };
};

const bar = pct => el('span', { className: 'track' }, Object.assign(el('i'), { style: `width:${pct}%` }));

function go(route, replace) {
  const depth = history.state ? history.state.depth : 0;
  if (!replace && searching && query) history.replaceState({ ...history.state,
    search: { typedText, hideAchieved, before: beforeSearch, scroll: $('main').scrollTop } }, '');
  history[replace ? 'replaceState' : 'pushState']({ ...route, depth: replace ? depth : depth + 1 }, '');
  leaveModes();
  render();
}

const openItem = id => go({ view: 'item', id }, history.state.view === 'item');
const back = view => history.state.depth > 0 ? history.back() : go({ view }, true);

function toast(message, action, run) {
  const t = $('toast');
  t.firstChild.textContent = message;
  t.lastChild.textContent = action || '';
  t.lastChild.hidden = !action;
  t.lastChild.onclick = () => { t.hidden = true; run(); };
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.hidden = true, 5000);
}

function segmented(label, options, value, onpick) {
  const group = el('div', { className: 'seg', role: 'group', ariaLabel: label });
  const draw = selected => group.replaceChildren(...options.map(([key, text]) => {
    const b = button(text, () => { draw(key); onpick(key); group.querySelector('[aria-pressed=true]').focus(); }, '');
    b.setAttribute('aria-pressed', key === selected);
    return b;
  }));
  draw(value);
  return group;
}

const ICONS = {
  folder: 'M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.3H19a1.5 1.5 0 0 1 1.5 1.5v8.7a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  info: 'M12 11v7M12 6.5h.01',
  pin: 'M9 4h6l-1 6 3 4H7l3-4zM12 14v6',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  pencil: 'M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3',
  eye: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L21 21',
  grip: 'M5 8h14M5 12h14M5 16h14',
  eyeOff: 'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M4 3l16 18'
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<path d="${ICONS[name]}"/>`;
  return svg;
}

function iconButton(name, label, onclick) {
  const b = button('', onclick, `round ${name}`);
  b.append(icon(name));
  b.ariaLabel = b.title = label;
  return b;
}

const section = (title, ...kids) => el('section', { className: 'group' }, title && el('h2', { textContent: title }), kids);
const cells = (...kids) => el('div', { className: 'cells' }, kids);

function switchRow(text, checked, onchange) {
  const input = el('input', { type: 'checkbox', className: 'switch', checked, role: 'switch' });
  input.onchange = () => onchange(input.checked, input);
  return el('label', { className: 'cell' }, el('span', { textContent: text }), input);
}

function dateCells(value, onpick) {
  const input = el('input', { type: 'date', value });
  const options = [['None', ''], ['1 Week', after(7, 'days')], ['1 Month', after(1, 'months')], ['3 Months', after(3, 'months')], ['6 Months', after(6, 'months')], ['1 Year', after(12, 'months')]];
  const chips = el('div', { className: 'cell chips', role: 'group', ariaLabel: 'Quick due dates' });
  const mark = () => [...chips.children].forEach((c, i) => c.setAttribute('aria-pressed', options[i][1] === input.value));
  const set = v => { input.value = v; mark(); onpick(v); };
  input.onchange = () => set(input.value);
  chips.append(...options.map(([text, v]) => button(text, () => set(v), 'chip')));
  mark();
  return [el('label', { className: 'cell' }, el('span', { textContent: 'Due Date' }), input), chips];
}

function priorityCell(value, onpick) {
  return el('div', { className: 'cell priority' }, el('span', { textContent: 'Priority' }),
    segmented('Priority', [[0, 'None'], [1, '!'], [2, '!!'], [3, '!!!']], value, onpick));
}

// --- Sheets: pulled down to close, as on iOS ---
function showSheet(label, content) {
  const d = $('composer');
  d.ariaLabel = label;
  restSheet(d);
  d.replaceChildren(content);
  d.scrollTop = 0;
  d.showModal();
}

function restSheet(d) {
  clearTimeout(d.leaving);
  d.leaving = 0;
  d.classList.remove('settling');
  d.style.translate = '';
  d.style.removeProperty('--dim');
}

// Slides the sheet off the bottom of the screen, then closes it.
function dismissSheet() {
  const d = $('composer');
  if (!d.open || d.leaving) return;
  if (matchMedia('(min-width:761px), (prefers-reduced-motion:reduce)').matches) return d.close();
  document.activeElement?.blur();
  d.classList.add('settling');
  d.style.translate = '0 100%';
  d.style.setProperty('--dim', '0');
  d.leaving = setTimeout(() => { d.leaving = 0; d.close(); restSheet(d); }, 280);
}

{
  const d = $('composer');
  let drag = null;
  d.addEventListener('touchstart', e => {
    drag = null;
    if (e.touches.length > 1 || d.leaving || d.scrollTop > 0 || !matchMedia('(max-width:760px)').matches) return;
    const t = e.touches[0];
    drag = { x: t.clientX, y: t.clientY, on: false, at: 0, trail: [] };
  }, { passive: true });
  d.addEventListener('touchmove', e => {
    if (!drag) return;
    const t = e.touches[0], dx = t.clientX - drag.x, dy = t.clientY - drag.y;
    if (!drag.on) {
      if (dy < -4 || (Math.abs(dx) > 8 && Math.abs(dx) > dy)) return drag = null;
      if (dy < 8) return e.cancelable && dy > 0 && e.preventDefault();
      drag.on = true;
      drag.y = t.clientY;
      // The keyboard goes away as soon as the sheet starts to move.
      document.activeElement?.blur();
      d.classList.remove('settling');
      d.style.animation = 'none';
    }
    if (e.cancelable) e.preventDefault();
    drag.at = Math.max(0, t.clientY - drag.y);
    drag.trail.push([e.timeStamp, t.clientY]);
    while (drag.trail.length > 2 && e.timeStamp - drag.trail[0][0] > 90) drag.trail.shift();
    d.style.translate = `0 ${drag.at}px`;
    d.style.setProperty('--dim', .35 * Math.max(0, 1 - drag.at / d.offsetHeight));
  }, { passive: false });
  const release = e => {
    const g = drag;
    drag = null;
    if (!g || !g.on) return;
    swallowClick();
    const [first, last] = [g.trail[0], g.trail[g.trail.length - 1]];
    // A finger that rested before lifting has no speed left.
    const speed = first && e.timeStamp - last[0] < 100 ? (last[1] - first[1]) / Math.max(16, last[0] - first[0]) : 0;
    // A downward flick closes it; so does letting go past 40% of its height, unless heading back up.
    const close = e.type === 'touchend' && ((speed > .4 && g.at > 30) || (speed > -.15 && g.at > d.offsetHeight * .4));
    if (close) return dismissSheet();
    d.classList.add('settling');
    d.style.translate = '';
    d.style.removeProperty('--dim');
  };
  d.addEventListener('touchend', release);
  d.addEventListener('touchcancel', release);
  d.addEventListener('close', () => { if (!d.open) { restSheet(d); d.style.animation = ''; } });
}

// The folders a swiped goal can move to.
function moveSheet(id) {
  const n = get(id);
  const name = n.title || 'Untitled';
  const from = getFolder(n.folder);
  const move = to => {
    Object.assign(get(id), { folder: to ? to.id : '', order: -Date.now(), updated: Date.now() });
    save();
    dismissSheet();
    render(true);
    toast(to ? `Moved to “${to.name}”.` : 'Removed from folder.');
  };
  const choice = (to, text) => {
    const here = (from ? from.id : '') === (to ? to.id : '');
    const b = button('', () => {
      if (here) return dismissSheet();
      if (confirm(to ? `Move “${name}” ${from ? `from “${from.name}” ` : ''}to “${to.name}”?` : `Remove “${name}” from “${from.name}”?`)) move(to);
    }, 'cell action choice');
    b.append(el('span', { textContent: text }), el('span', { className: 'check', textContent: here ? '✓' : '' }));
    if (here) b.setAttribute('aria-current', 'true');
    return b;
  };
  showSheet('Move to Folder', el('form', { onsubmit: e => e.preventDefault() },
    el('header', { className: 'sheetbar' }, button('Cancel', dismissSheet), el('h2', { textContent: 'Move' }), el('span')),
    section('', cells(choice(null, 'No Folder'), foldersOf(n.kind).map(f => choice(f, f.name)))),
    section('', cells(button('New Folder…', () => {
      // Naming a new folder is already a confirmation.
      const made = createFolder(n.kind);
      if (made) move(made);
    }, 'cell action')))));
  $('composer').focus();
}

function composeGoal() {
  const d = $('composer');
  const current = history.state.view === 'folder' && getFolder(history.state.id);
  const folder = current && current.kind === 'goal' ? current.id : '';
  const draft = { deadline: '', focus: false, priority: 0 };
  const title = el('input', { className: 'cell', placeholder: 'e.g. Run a 10 km race', ariaLabel: 'What do you want to achieve?', required: true, maxLength: 200 });
  const form = el('form', {
    onsubmit: e => {
      e.preventDefault();
      const name = title.value.trim();
      if (!name) return title.focus();
      const n = clean({ id: uid(), kind: 'goal', title: name, deadline: draft.deadline, folder, order: -Date.now(), priority: draft.priority });
      state.notes.push(n);
      if (draft.focus) setFocus(n, true);
      save();
      d.close();
      openItem(n.id);
    }
  },
    el('header', { className: 'sheetbar' }, button('Cancel', dismissSheet), el('h2', { textContent: 'New Goal' }), el('button', { className: 'btn solid', textContent: 'Add' })),
    section('What Do You Want to Achieve?', cells(title)),
    section('', cells(dateCells('', v => draft.deadline = v), switchRow('Pin to Top', false, (on, input) => {
      if (on && pinnedCount() >= PIN_LIMIT) { input.checked = false; pinWarning(); }
      draft.focus = input.checked;
    }), priorityCell(0, v => draft.priority = v))));
  showSheet('New Goal', form);
  // On touch screens, opening the keyboard while the sheet slides in pushes it out of view.
  if (matchMedia('(pointer:fine)').matches) title.focus();
  else d.focus();
}

function newNote() {
  const current = history.state.view === 'folder' && getFolder(history.state.id);
  const n = clean({ id: uid(), kind: 'note', folder: current && current.kind === 'note' ? current.id : '' });
  state.notes.push(n);
  openItem(n.id);
  const title = $('title');
  if (title) title.focus();
}

const topbar = (...kids) => el('div', { className: 'topbar' }, kids);
const heading = (text, intro) => el('header', { className: 'head' }, el('h1', { textContent: text }), el('p', { textContent: intro }));
const emptyState = (title, text, action) => el('div', { className: 'empty' }, el('h2', { textContent: title }), text && el('p', { textContent: text }), action);
// A search field like iOS's own: dictation while empty, a clear button once there is text.
function searchBox(label, draw) {
  const input = el('input', { type: 'search', id: 'search', placeholder: 'Search', ariaLabel: label, value: typedText, enterKeyHint: 'search', autocomplete: 'off',
    oninput: e => { typedText = e.target.value; query = typedText.trim().toLowerCase(); document.body.classList.toggle('typed', !!query); draw(); $('main').scrollTop = 0; },
    onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
    onfocus: holdHigh });
  const write = text => { input.value = text; input.dispatchEvent(new Event('input')); };
  const clear = button('', () => { write(''); input.focus(); }, 'clear');
  clear.ariaLabel = 'Clear text';
  const field = el('div', { className: 'search-field',
    onpointerdown: () => field.animate([{ scale: 1 }, { scale: 1.03 }, { scale: 1 }], { duration: 260, easing: 'ease-out' }) }, input, clear);
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (Speech) {
    const mic = iconButton('mic', 'Dictate', () => dictate(Speech, mic, write));
    mic.className = 'mic';
    field.append(mic);
  }
  // Neither button may take focus, or the keyboard would drop.
  for (const b of field.querySelectorAll('button')) b.onmousedown = e => e.preventDefault();
  return field;
}

let listening = null;

function stopDictation() {
  listening?.abort();
  listening = null;
}

function dictate(Speech, mic, write) {
  if (listening) return listening.stop();
  const session = listening = new Speech();
  const unavailable = () => toast('Dictation isn’t available here. Use the microphone on your keyboard.');
  session.lang = navigator.language;
  session.interimResults = true;
  session.onresult = e => write([...e.results].map(r => r[0].transcript).join('').replace(/\.$/, ''));
  session.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') unavailable(); };
  session.onend = () => {
    mic.classList.remove('on');
    if (listening === session) listening = null;
  };
  try {
    session.start();
    mic.classList.add('on');
  } catch {
    listening = null;
    unavailable();
  }
}

function searchRow(label, draw) {
  return el('div', { className: 'search-row' }, searchBox(label, draw), iconButton('close', 'Cancel search', () => endSearch()));
}

function achievedStrip(count, draw) {
  if (!searching || !query) return null;
  const toggle = button(hideAchieved ? 'Show' : 'Hide', () => { hideAchieved = !hideAchieved; draw(); }, '');
  toggle.onmousedown = e => e.preventDefault(); // keeps the keyboard up
  return el('div', { className: 'found-done' }, el('span', { textContent: `${count} Achieved` }), toggle);
}

const REMOVE_AFTER = 2000;
const removing = new Map(); // step -> what happens when its time is up

// The x waits two seconds, drawing a ring around itself; pressing it again keeps the step.
function stepRemover(id, step, gone) {
  const x = button('', () => {
    const pending = removing.get(step);
    if (pending) {
      clearTimeout(pending.timer);
      removing.delete(step);
    } else {
      const next = { id, since: performance.now(), gone };
      next.timer = setTimeout(() => {
        removing.delete(step);
        const goal = get(id), at = goal?.steps.indexOf(step) ?? -1;
        if (at < 0) return;
        goal.steps.splice(at, 1);
        goal.updated = Date.now();
        save();
        next.gone();
      }, REMOVE_AFTER);
      removing.set(step, next);
    }
    show();
  }, 'step-remove');
  x.innerHTML = '<svg class="ring" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13" pathLength="100"/></svg>';
  x.append(icon('close'));
  const show = () => {
    const pending = removing.get(step);
    x.classList.toggle('waiting', !!pending);
    x.ariaLabel = x.title = pending ? 'Keep step' : 'Remove step';
    // A redrawn row picks the ring up where it had got to.
    if (pending) x.style.setProperty('--since', `${pending.since - performance.now()}ms`);
  };
  const pending = removing.get(step);
  if (pending) pending.gone = gone;
  show();
  return x;
}

const matches = n => !query || [n.title, n.body, ...n.steps.map(s => s.text)].join(' ').toLowerCase().includes(query);

function toggleDone(id) {
  const n = get(id);
  const before = { done: n.done, achieved: n.achieved, focus: n.focus };
  Object.assign(n, { done: !n.done, achieved: n.done ? 0 : Date.now(), focus: 0, updated: Date.now() });
  save();
  render(true);
  toast(n.done ? 'Goal achieved. Well done!' : 'Goal reopened.', 'Undo', () => { Object.assign(get(id), before, { focus: before.focus && pinnedCount(get(id)) < PIN_LIMIT ? before.focus : 0, updated: Date.now() }); save(); render(true); });
}

const getFolder = id => state.folders.find(f => f.id === id);
const foldersOf = kind => state.folders.filter(f => f.kind === kind);
const notes = () => live().filter(n => n.kind === 'note');
const byDate = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999') || b.rank - a.rank;
const noteKey = n => n.order || n.updated;
const byNote = (a, b) => noteKey(b) - noteKey(a);
const PRIORITY = ['', '!', '!!', '!!!'];

function askName(current) {
  const name = prompt(current ? 'Rename folder' : 'Name your new folder', current || '');
  return name && name.trim().slice(0, 60);
}

function createFolder(kind) {
  const name = askName();
  if (!name) return null;
  const folder = { id: uid(), name, kind };
  state.folders.push(folder);
  save();
  return folder;
}

function leaveModes() {
  hideAchieved = false;
  stopDictation();
  editing = false;
  searching = false;
  query = typedText = '';
  selected.clear();
}

function openDrawer(kind, anchor) {
  const d = $('drawer');
  const key = kind === 'goal' ? 'showGoalFolders' : 'showNoteFolders';
  const inFolder = history.state.view === 'folder';
  const item = (name, text, run) => {
    // Fingers and the mouse are handled by the slide gesture; this click is the keyboard's.
    const b = button('', e => { if (!e.detail) pick(b); }, 'cell action');
    b.run = run;
    b.append(icon(name), el('span', { textContent: text }));
    return b;
  };
  d.replaceChildren(el('span', { id: 'lens' }), cells(
    item('pencil', 'Edit', () => { leaveModes(); editing = true; render(true); }),
    inFolder ? null : item(state.prefs[key] ? 'eyeOff' : 'eye', state.prefs[key] ? 'Hide Folders' : 'Show Folders', () => {
      leaveModes();
      goalTab = 'active';
      state.prefs[key] = !state.prefs[key];
      save();
      render(true);
      const shown = document.querySelector('.folders');
      if (shown) shown.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }),
    item('search', 'Search', () => { beforeSearch = $('main').scrollTop; searching = true; render(); $('search').focus({ preventScroll: true }); })));
  // The menu grows out of the corner of the bar and covers both of its buttons.
  const at = anchor.parentElement.lastElementChild.getBoundingClientRect();
  d.classList.remove('closing');
  jelly.rest();
  Object.assign(d.style, { top: at.top + 'px', right: document.documentElement.clientWidth - at.right + 'px' });
  d.openedAt = performance.now();
  d.showModal();
  d.focus();
}

// A moment after opening before anything can be chosen, so the tap on "…" can't also hit Edit.
const settled = () => performance.now() - $('drawer').openedAt > 300;

function pick(item) {
  if (!settled()) return;
  $('drawer').close();
  item.run();
}

// The menu gives when the finger is pulled past either end, more below than above, and springs back.
const jelly = {
  pos: 0, speed: 0, aim: 0, flick: 0, frame: 0,
  pull(y, vy) {
    const d = $('drawer');
    const give = (far, limit) => limit * (1 - 1 / (far * .3 / limit + 1));
    // Nothing gives until the finger is past the edge. There is little room above, so less slack there.
    const under = y - d.offsetTop - d.offsetHeight - 24, over = d.offsetTop - y - 2;
    this.aim = under > 0 ? give(under, 40) : over > 0 ? -give(over, 10) : 0;
    this.flick = this.aim ? Math.max(-2, Math.min(6, vy * 4)) : 0;
    this.run();
  },
  release() { this.aim = this.flick = 0; this.run(); },
  rest() {
    cancelAnimationFrame(this.frame);
    this.pos = this.speed = this.aim = this.flick = this.frame = 0;
    $('drawer').style.transform = '';
  },
  run() {
    if (this.frame || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const step = () => {
      const d = $('drawer');
      this.speed = (this.speed + (this.aim + this.flick - this.pos) * .14) * .72;
      this.pos += this.speed;
      this.flick *= .85;
      if (!d.open || (!this.aim && Math.abs(this.pos) < .1 && Math.abs(this.speed) < .1)) return this.rest();
      const far = Math.abs(this.pos), grow = far * .35 / d.offsetHeight;
      const move = this.pos * .3 - (this.pos < 0 ? far * .35 : 0);
      d.style.transform = `translateY(${move}px) scale(${1 - grow * .25}, ${1 + grow})`;
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
};

// One continuous gesture: press "…", slide onto an item, lift.
let press = null;

function pressMenu(e, opening) {
  if (e.button) return;
  e.preventDefault();
  press = { id: e.pointerId, x: e.clientX, y: e.clientY, lastY: e.clientY, time: e.timeStamp, moved: false, opening, item: null, run: null, away: false };
  if (opening) return;
  const r = $('drawer').getBoundingClientRect();
  press.away = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  if (!press.away) glideLens(e);
}

function glideLens(e) {
  const d = $('drawer'), lens = $('lens');
  const item = document.elementFromPoint(e.clientX, e.clientY)?.closest('#drawer .cell') || null;
  press.item = item;
  for (const b of d.querySelectorAll('.cell')) b.classList.toggle('hot', b === item);
  lens.classList.toggle('on', !!item);
  if (!item) return;
  let top = 0, left = 0;
  for (let n = item; n && n !== d; n = n.offsetParent) { top += n.offsetTop; left += n.offsetLeft; }
  Object.assign(lens.style, { width: item.offsetWidth + 'px', height: item.offsetHeight + 'px', transform: `translate(${left}px, ${top}px)` });
}

addEventListener('pointermove', e => {
  if (!press || e.pointerId !== press.id) return;
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) press.moved = true;
  if (!press.moved || press.away || !settled()) return;
  const vy = (e.clientY - press.lastY) / Math.max(8, e.timeStamp - press.time);
  press.lastY = e.clientY;
  press.time = e.timeStamp;
  glideLens(e);
  jelly.pull(e.clientY, vy);
});

function liftMenu(e) {
  if (!press || e.pointerId !== press.id) return;
  const d = $('drawer'), { item, moved, opening, away } = press;
  jelly.release();
  let run = null;
  if (e.type === 'pointerup') {
    // Elsewhere: a tap closes the menu, a finger that wandered leaves it open.
    if (away) run = moved ? null : closeDrawer;
    else if (item && settled() && (moved || !opening)) run = () => pick(item);
  }
  if (!item || !run) { $('lens')?.classList.remove('on'); for (const b of d.querySelectorAll('.cell')) b.classList.remove('hot'); }
  // A finger finishes in "touchend", which iOS needs in order to raise the keyboard.
  if (e.pointerType === 'touch' && e.type === 'pointerup') press.run = run;
  else { press = null; run?.(); }
}
addEventListener('pointerup', liftMenu);
addEventListener('pointercancel', liftMenu);

addEventListener('touchend', e => {
  if (!press) return;
  e.preventDefault(); // no second, synthetic click on whatever is underneath
  const { run } = press;
  press = null;
  run?.();
}, { passive: false });

addEventListener('click', e => {
  if (e.detail && $('drawer').contains(e.target)) { e.stopPropagation(); e.preventDefault(); }
}, true);

function closeDrawer() {
  const d = $('drawer');
  if (!d.open || d.classList.contains('closing')) return;
  d.classList.add('closing');
  setTimeout(() => { if (d.classList.contains('closing')) d.close(); d.classList.remove('closing'); }, 160);
}

function listBar(kind, { backTo, add, any }) {
  const left = el('div', { className: 'tools' }, backTo ? iconButton('back', backTo, () => back(kind + 's')) : null);
  const right = el('div', { className: 'tools' });
  if (editing) {
    const bin = iconButton('trash', 'Move selected to trash', () => trashSelected(kind));
    bin.id = 'bin';
    bin.classList.add('danger');
    bin.hidden = !selected.size;
    left.append(bin);
    right.append(button('Done', () => { leaveModes(); render(true); }, 'pill'));
  } else if (any) {
    const more = iconButton('more', 'More options', e => { if (!e.detail) openDrawer(kind, e.currentTarget); });
    more.onpointerdown = e => {
      if (e.button) return;
      openDrawer(kind, more);
      pressMenu(e, true);
    };
    right.append(more, iconButton('plus', kind === 'goal' ? 'New goal' : 'New note', add));
  }
  return left.childElementCount || right.childElementCount ? topbar(left, right) : null;
}

function trashSelected(kind) {
  const items = [...selected].map(get).filter(Boolean);
  if (!items.length || !confirm(`Move ${unit(items.length, kind)} to the trash?`)) return;
  const before = items.map(n => [n.id, n.focus]);
  for (const n of items) Object.assign(n, { deleted: Date.now(), focus: 0 });
  selected.clear();
  save();
  render(true);
  toast(`Moved ${unit(items.length, kind)} to trash.`, 'Undo', () => {
    for (const [id, focus] of before) Object.assign(get(id), { deleted: 0, focus: focus && pinnedCount() < PIN_LIMIT ? focus : 0 });
    save();
    render(true);
  });
}

function selectTick(id, name) {
  const b = el('button', { type: 'button', className: 'tick select', textContent: '✓', ariaLabel: `Select ${name}`, onclick: () => toggleSelect(id, b) });
  b.setAttribute('aria-pressed', selected.has(id));
  return b;
}

function toggleSelect(id, tick) {
  if (!selected.delete(id)) selected.add(id);
  tick.setAttribute('aria-pressed', selected.has(id));
  $('bin').hidden = !selected.size;
}

// One list row. In edit mode a tap selects instead of opening.
function itemRow(n, kind, content) {
  const name = n.title || 'Untitled';
  const li = el('li', { className: `row ${kind}` + (n.done ? ' done' : '') });
  Object.assign(li.dataset, { id: n.id, name });
  const tick = editing ? selectTick(n.id, name)
    : kind === 'goal' ? el('button', { type: 'button', className: 'tick', textContent: '✓', title: n.done ? 'Reopen' : 'Mark achieved', ariaLabel: `${n.done ? 'Reopen' : 'Mark achieved'}: ${name}`, onclick: () => toggleDone(n.id) })
    : null;
  li.append(...[tick, el('button', { type: 'button', className: 'open', onclick: () => editing ? toggleSelect(n.id, tick) : openItem(n.id) },
    content, editing ? null : el('span', { className: 'chevron', ariaHidden: 'true' }))].filter(Boolean));
  return li;
}

function goalRow(n, showDate) {
  const p = progress(n);
  const late = !n.done && n.deadline && daysLeft(n.deadline) < 0;
  const soon = !n.done && n.deadline && !late && daysLeft(n.deadline) <= 7;
  const due = n.done ? 'Achieved' : showDate ? (n.deadline ? pretty(n.deadline) : 'No due date') : dueText(n);
  const row = itemRow(n, 'goal', el('span', { className: 'grow' },
    el('b', {}, n.priority ? el('span', { className: 'prio', textContent: PRIORITY[n.priority] + ' ', ariaLabel: `Priority ${n.priority} ` }) : null, n.title || 'Untitled'),
    el('small', {}, el('span', { className: late ? 'due late' : soon ? 'due soon' : 'due', textContent: due }), p.total ? ` · ${p.done} of ${p.total} steps` : ''),
    p.total ? bar(p.pct) : null));
  if (!editing && !searching) swipeable(row, n);
  return row;
}

// --- Swiping a goal, as in Reminders ---
// Right: Pin, Tomorrow, 1 Week. Left: Details, Delete. A long pull runs the outermost one.
// Width of one button on each side.
const SLOT = { lead: 80, trail: 62 };
let openSwipe = null; // the row whose buttons are showing

function trashOne(id) {
  const n = get(id);
  const focus = n.focus;
  Object.assign(n, { deleted: Date.now(), focus: 0 });
  save();
  render(true);
  toast('Moved goal to trash.', 'Undo', () => {
    Object.assign(get(id), { deleted: 0, focus: focus && pinnedCount() < PIN_LIMIT ? focus : 0 });
    save();
    render(true);
  });
}

function changeGoal(id, apply, said) {
  const n = get(id);
  const before = { deadline: n.deadline, focus: n.focus };
  if (apply(n) === false) return;
  n.updated = Date.now();
  save();
  render(true);
  toast(said(n), 'Undo', () => { Object.assign(get(id), before); save(); render(true); });
}

const due = days => () => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return iso(d);
};

function swipeActions(n) {
  const id = n.id;
  const move = date => () => changeGoal(id, g => { g.deadline = date(); }, g => `Due ${pretty(g.deadline)}.`);
  return {
    // Outermost first on each side.
    lead: n.done ? [] : [
      [n.focus ? 'Unpin' : 'Pin', 'pin', () => changeGoal(id, g => setFocus(g, !g.focus), g => g.focus ? 'Pinned.' : 'Unpinned.'), 'pin'],
      ['Tomorrow', 'tomorrow', move(due(1))],
      ['1 Week', 'week', move(due(7))]
    ],
    trail: [['Delete', 'delete', () => trashOne(id), 'trash'], ['Details', 'details', () => openItem(id), 'info'], ['Move', 'move', () => moveSheet(id), 'folder']]
  };
}

function swipeable(li, n) {
  li.classList.add('swipe');
  let face, groups, x = 0, start = null;

  // The parts are only made once a row is first pulled sideways.
  const build = () => {
    if (face) return;
    face = el('div', { className: 'face' });
    face.append(...li.childNodes);
    const actions = swipeActions(n);
    groups = {};
    for (const side of ['lead', 'trail']) {
      groups[side] = el('div', { className: `acts ${side}` });
      const buttons = actions[side].map(([label, name, run, glyph]) => {
        const b = button('', () => { settle(0); run(); }, `act ${name}`);
        const pill = el('span', { className: 'pill-face' });
        if (glyph) pill.append(icon(glyph));
        else pill.textContent = label;
        b.append(pill);
        b.ariaLabel = label;
        b.run = run;
        return b;
      });
      groups[side].append(...(side === 'trail' ? buttons.reverse() : buttons));
      groups[side].main = side === 'trail' ? buttons[buttons.length - 1] : buttons[0];
    }
    li.append(groups.lead, groups.trail, face);
  };

  const width = side => groups[side].children.length * SLOT[side];
  const isFull = at => Math.abs(at) > Math.max(width(at > 0 ? 'lead' : 'trail') + 30, li.offsetWidth * .6) && width(at > 0 ? 'lead' : 'trail') > 0;

  // Draws the row pulled "at" pixels, buttons growing in one after another from the edge.
  const draw = at => {
    x = at;
    face.style.setProperty('--dx', at + 'px');
    li.classList.toggle('moved', at !== 0);
    const full = isFull(at);
    li.classList.toggle('full', full);
    for (const side of ['lead', 'trail']) {
      const group = groups[side], pulled = side === 'lead' ? at : -at;
      const buttons = side === 'trail' ? [...group.children].reverse() : [...group.children];
      const slot = SLOT[side];
      group.style.visibility = pulled > 0 ? 'visible' : 'hidden';
      buttons.forEach((b, i) => {
        const grown = Math.max(0, Math.min(1, (pulled - i * slot) / slot));
        const main = b === group.main;
        const wide = !full ? slot : side === 'lead' ? (main ? pulled : 0) : (main ? pulled - (buttons.length - 1) * slot : slot);
        b.style.width = Math.max(0, wide) + 'px';
        b.style.opacity = full && !main ? (side === 'lead' ? 0 : .35) : grown;
        b.firstChild.style.scale = .4 + .6 * grown;
      });
    }
  };

  const settle = to => {
    if (!face) return;
    li.classList.add('settling');
    draw(to);
    openSwipe = to ? li : openSwipe === li ? null : openSwipe;
  };
  li.closeSwipe = () => settle(0);

  li.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary) return;
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, from: x, active: false, lastX: e.clientX, time: e.timeStamp, speed: 0 };
  });
  li.addEventListener('pointermove', e => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!start.active) {
      if (Math.abs(dy) > 10) return start = null;
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      start.active = true;
      build();
      if (openSwipe && openSwipe !== li) openSwipe.closeSwipe();
      li.setPointerCapture(e.pointerId);
      li.classList.remove('settling');
    }
    start.speed = (e.clientX - start.lastX) / Math.max(8, e.timeStamp - start.time);
    start.lastX = e.clientX;
    start.time = e.timeStamp;
    let at = start.from + dx;
    if (at > 0 && !width('lead')) at = at * .15; // nothing on this side: just give a little
    const was = li.classList.contains('full');
    li.classList.toggle('snap', isFull(at) !== was);
    draw(at);
    if (isFull(at) !== was && navigator.vibrate) navigator.vibrate(10);
  });
  const lift = e => {
    if (!start || e.pointerId !== start.id) return;
    const { active, from, speed } = start;
    start = null;
    if (!active) return;
    swallowClick();
    li.classList.remove('snap');
    const side = x > 0 ? 'lead' : 'trail';
    if (e.type === 'pointercancel') return settle(from);
    if (isFull(x)) {
      const run = groups[side].main.run;
      li.classList.add('settling');
      // The row finishes its journey before the action happens.
      if (side === 'trail') draw(-li.offsetWidth);
      else settle(0);
      setTimeout(() => { openSwipe = null; run(); }, 220);
      return;
    }
    const opening = Math.abs(x) > width(side) / 2 || speed * (x > 0 ? 1 : -1) > .5;
    settle(width(side) && opening && !(from && Math.abs(x) < Math.abs(from) - 20) ? (x > 0 ? 1 : -1) * width(side) : 0);
  };
  li.addEventListener('pointerup', lift);
  li.addEventListener('pointercancel', lift);
  // A tap on a row that is open only closes it.
  li.addEventListener('click', e => {
    if (openSwipe !== li || !face.contains(e.target)) return;
    e.stopPropagation();
    e.preventDefault();
    settle(0);
  }, true);
}

// A touch anywhere else puts an open row away, and does nothing more.
addEventListener('pointerdown', e => {
  if (!openSwipe || openSwipe.contains(e.target)) return;
  if (openSwipe.isConnected) {
    openSwipe.closeSwipe();
    if (!e.target.closest('li.swipe')) swallowClick(600);
  }
  openSwipe = null;
}, true);

function noteRow(n) {
  const line = n.body.split('\n').map(s => s.trim()).find(Boolean);
  return itemRow(n, 'note', el('span', { className: 'grow' },
    el('b', { textContent: n.title || 'Untitled' }),
    line ? el('small', { textContent: line }) : null));
}

const listOf = (rows, key) => {
  const ul = el('ul', { className: 'cells drop' }, rows);
  ul.dataset.group = key || '';
  return ul;
};

const group = (title, items, key, showDate) => items.length || editing && (key === 'pinned' || key === 'none')
  ? section(title, listOf(items.map(n => goalRow(n, showDate)), key)) : null;

function welcome() {
  const steps = [['Add a Goal', 'Name something you want to achieve.'], ['Break It Into Steps', 'Open the goal and list small actions.'], ['Tick It Off', 'Tap the circle when you are done.']];
  return el('div', { className: 'welcome' },
    el('h2', { textContent: 'Welcome to Horizon' }),
    el('p', { textContent: 'A calm place for your goals and notes. Here is how it works:' }),
    el('ol', {}, steps.map(([title, text]) => el('li', {}, el('b', { textContent: title }), el('span', { textContent: text })))),
    button('Create My First Goal', composeGoal, 'btn solid'));
}

function dayTitle(date) {
  const sameYear = date.slice(0, 4) === String(new Date().getFullYear());
  return new Date(date + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
}

const thisWeek = date => !!date && daysLeft(date) >= 0 && daysLeft(date) <= 7;

// Pinned first, then by date: this week together, every other day on its own.
function datedGroups(open) {
  const sorted = [...open].sort(byDate);
  const rest = sorted.filter(n => !n.focus);
  const days = list => [...new Set(list.map(n => n.deadline))].map(date => group(dayTitle(date), list.filter(n => n.deadline === date), date));
  const week = rest.filter(n => thisWeek(n.deadline));
  return [
    group('Pinned', sorted.filter(n => n.focus), 'pinned'),
    ...days(rest.filter(n => n.deadline && daysLeft(n.deadline) < 0)),
    group('Due This Week', week, 'week'),
    ...days(rest.filter(n => n.deadline && daysLeft(n.deadline) > 7)),
    group('No Due Date', rest.filter(n => !n.deadline), 'none')
  ];
}

// A goal dragged somewhere new takes the date of that place.
function dropGoal(li, list) {
  const n = get(li.dataset.id);
  const to = list.dataset.group;
  const before = goals().map(g => [g.id, g.deadline, g.focus, g.rank]);
  const old = { deadline: n.deadline, focus: !!n.focus };
  if (to === 'pinned') {
    if (!n.focus && !setFocus(n, true)) return render(true);
  } else n.focus = 0;
  if (to === 'none') n.deadline = '';
  else if (to === 'week') {
    // The date of the goal it was put above; at the end of the week, of the one before it.
    const beside = other => other && get(other.dataset.id).deadline;
    n.deadline = beside(li.nextElementSibling) || beside(li.previousElementSibling) || (thisWeek(n.deadline) ? n.deadline : iso(new Date()));
  } else if (to !== 'pinned') n.deadline = to; // pinning leaves the date alone
  const now = Date.now();
  document.querySelectorAll('.dated li[data-id]').forEach((row, i) => get(row.dataset.id).rank = now - i);
  n.updated = now;
  save();
  render(true);
  const changes = [];
  if (old.focus !== !!n.focus) changes.push(n.focus ? 'pinned' : 'unpinned');
  if (old.deadline !== n.deadline) changes.push(n.deadline ? `due ${pretty(n.deadline)}` : 'no due date');
  if (changes.length) toast(`“${n.title || 'Untitled'}”: ${changes.join(', ')}.`, 'Undo', () => {
    for (const [id, deadline, focus, rank] of before) Object.assign(get(id), { deadline, focus, rank });
    save();
    render(true);
  });
}

// Notes swap their sort keys, so notes outside this list keep their places.
function reorderNotes(ids) {
  const keys = ids.map(id => noteKey(get(id))).sort((a, b) => b - a);
  for (let i = 1; i < keys.length; i++) if (keys[i] >= keys[i - 1]) keys[i] = keys[i - 1] - 1;
  ids.forEach((id, i) => get(id).order = keys[i]);
  save();
  render(true);
}

const idsIn = list => [...list.children].map(li => li.dataset.id);

function foldersSection(kind) {
  const items = kind === 'goal' ? goals().filter(n => !n.done) : notes();
  const list = listOf(foldersOf(kind).map(f => {
    const li = el('li', { className: 'row folder' }, el('button', { type: 'button', className: 'open', onclick: () => go({ view: 'folder', id: f.id }) },
      el('span', { className: 'grow' }, el('b', { textContent: f.name })),
      el('span', { className: 'tally', textContent: items.filter(n => n.folder === f.id).length }),
      editing ? null : el('span', { className: 'chevron', ariaHidden: 'true' })));
    Object.assign(li.dataset, { id: f.id, name: f.name });
    return li;
  }));
  const holder = el('div', {}, foldersOf(kind).length ? list : null);
  if (editing) sortable(holder, (li, ul) => {
    state.folders = [...idsIn(ul).map(getFolder), ...state.folders.filter(f => f.kind !== kind)];
    save();
    render(true);
  });
  const node = section('Folders', holder, editing ? null : cells(button('New Folder', () => { if (createFolder(kind)) render(true); }, 'cell action')));
  node.classList.add('folders');
  return node;
}

function folderView(id) {
  const folder = getFolder(id);
  const kind = folder.kind;
  const goal = kind === 'goal';
  const content = el('div');
  const draw = () => {
    const inside = (goal ? goals() : notes()).filter(n => n.folder === id);
    const open = goal ? inside.filter(n => !n.done).sort((a, b) => a.order - b.order || a.created - b.created) : inside.sort(byNote);
    const shown = open.filter(matches);
    const achieved = goal ? inside.filter(n => n.done).filter(matches).sort((a, b) => b.updated - a.updated) : [];
    const holder = el('div', {}, shown.length ? section('', listOf(shown.map(n => goal ? goalRow(n, true) : noteRow(n)))) : null);
    if (editing) sortable(holder, (li, ul) => {
      if (!goal) return reorderNotes(idsIn(ul));
      idsIn(ul).forEach((goalId, i) => get(goalId).order = i + 1);
      save();
      render(true);
    });
    const none = shown.length || achieved.length ? null : query ? emptyState('No Results', 'Try a different word.')
      : emptyState(goal ? 'No Goals Here' : 'No Notes Here', `Tap + to create one, or add an existing ${kind} below.`);
    content.replaceChildren(...[goal ? achievedStrip(achieved.length, draw) : null, none, holder, searching && query && hideAchieved ? null : group('Achieved', achieved, 'done', true)].filter(Boolean));
  };
  draw();
  const others = (goal ? goals().filter(n => !n.done).sort(byDate) : notes().sort(byNote)).filter(n => n.folder !== id);
  const picker = el('select', { className: 'cell action', ariaLabel: `Add an existing ${kind}`, onchange: () => {
    const n = get(picker.value);
    const name = n.title || 'Untitled';
    const from = getFolder(n.folder);
    if (!confirm(`Move “${name}” ${from ? `from “${from.name}” ` : ''}to “${folder.name}”?`)) { picker.value = ''; return; }
    Object.assign(n, { folder: id, updated: Date.now() }, goal ? { order: -Date.now() } : {});
    save();
    render(true);
    toast(`Moved “${name}” to “${folder.name}”.`);
  } }, el('option', { value: '', textContent: `Add Existing ${goal ? 'Goal' : 'Note'}…`, disabled: true, selected: true }), others.map(n => el('option', { value: n.id, textContent: n.title || 'Untitled' })));
  return [
    listBar(kind, { backTo: `All ${kind}s`, add: goal ? composeGoal : newNote, any: true }),
    heading(folder.name, editing ? 'Hold or drag to set your own order.' : `Your ${kind}s in this folder.`),
    searching ? searchRow(`Search this folder`, draw) : null,
    content,
    editing || searching ? null : others.length ? section('', cells(picker)) : null,
    editing || searching ? null : section('', cells(
      button('Rename Folder', () => { const name = askName(folder.name); if (name) { folder.name = name; save(); render(true); } }, 'cell action'),
      button('Delete Folder', () => {
        if (!confirm(`Delete the folder “${folder.name}”? Your ${kind}s will not be deleted.`)) return;
        state.folders = state.folders.filter(f => f.id !== id);
        for (const n of state.notes) if (n.folder === id) n.folder = '';
        save();
        back(kind + 's');
      }, 'cell action danger')))
  ];
}

function folderRow(id, commit) {
  const picker = el('select', { className: 'picker' });
  const kind = get(id).kind;
  const draw = () => {
    const current = getFolder(get(id).folder) ? get(id).folder : '';
    picker.replaceChildren(el('option', { value: '', textContent: 'None' }), ...foldersOf(kind).map(f => el('option', { value: f.id, textContent: f.name })), el('option', { value: '+', textContent: 'New Folder…' }));
    picker.value = current;
  };
  picker.onchange = () => {
    const n = get(id);
    const name = n.title || 'Untitled';
    const from = getFolder(n.folder);
    const creating = picker.value === '+';
    const to = creating ? createFolder(kind) : getFolder(picker.value);
    // Naming a new folder is already a confirmation.
    const ok = creating ? !!to : confirm(to ? `Move “${name}” ${from ? `from “${from.name}” ` : ''}to “${to.name}”?` : `Remove “${name}” from “${from ? from.name : ''}”?`);
    if (ok) {
      Object.assign(get(id), { folder: to ? to.id : '' }, kind === 'goal' ? { order: -Date.now() } : {});
      commit();
      toast(to ? `Moved to “${to.name}”.` : 'Removed from folder.');
    }
    draw();
  };
  draw();
  return el('label', { className: 'cell' }, el('span', { textContent: 'Folder' }), picker);
}

function goalsView() {
  const content = el('div');
  const tabs = el('div');
  const draw = () => {
    const every = goals();
    const open = every.filter(n => !n.done);
    tabs.replaceChildren(segmented('Show', [['active', `To Do (${open.length})`], ['done', `Achieved (${every.length - open.length})`]], goalTab, v => { goalTab = v; selected.clear(); const b = $('bin'); if (b) b.hidden = true; draw(); tabs.querySelector('[aria-pressed=true]').focus(); }));
    const achieved = every.filter(n => n.done).sort((a, b) => b.updated - a.updated);
    // The To Do / Achieved switch is hidden while searching, so search covers both.
    const all = (searching ? [...open.sort(byDate), ...achieved] : goalTab === 'done' ? achieved : open.sort(byDate)).filter(matches);
    let parts;
    if (!every.length) parts = [welcome()];
    else if (!all.length && !searching) parts = [query ? emptyState('No Results', 'Try a different word.') : goalTab === 'done' ? emptyState('Nothing Achieved Yet', 'Goals you tick off will appear here.') : emptyState('All Done', 'Ready for the next one?', button('New Goal', composeGoal, 'btn solid'))];
    else if (searching) {
      const shown = query && hideAchieved ? all.filter(n => !n.done) : all;
      parts = [achievedStrip(all.filter(n => n.done).length, draw),
        shown.length ? group('Results', shown, 'done') : all.length ? null : emptyState('No Results', 'Try a different word.')];
    } else if (goalTab === 'done') parts = [group('Achieved', all, 'done')];
    else {
      const holder = el('div', { className: 'dated' }, datedGroups(all));
      if (editing) sortable(holder, dropGoal);
      parts = [holder];
    }
    if (goalTab === 'active' && !query && state.prefs.showGoalFolders) parts.push(foldersSection('goal'));
    content.replaceChildren(...parts.filter(Boolean));
  };
  draw();
  const any = goals().length > 0;
  return [
    listBar('goal', { add: composeGoal, any: any || foldersOf('goal').length > 0 }),
    heading('Goals', editing ? 'Select, or hold and drag to move. Moving can change a date.' : 'The things you want to achieve.'),
    searching ? searchRow('Search goals', draw) : null,
    any ? el('div', { className: 'toolbar' }, tabs) : null,
    content
  ];
}

function notesView() {
  const content = el('div');
  const any = notes().length > 0;
  const draw = () => {
    const all = notes().filter(matches).sort(byNote);
    const holder = el('div', {}, all.length ? section('', listOf(all.map(noteRow))) : null);
    if (editing) sortable(holder, (li, ul) => reorderNotes(idsIn(ul)));
    const none = all.length ? null : query ? emptyState('No Results', 'Try a different word.') : emptyState('No Notes Yet', 'Write down ideas, lists or anything you want to remember.', button('Write My First Note', newNote, 'btn solid'));
    content.replaceChildren(...[none, holder, !query && state.prefs.showNoteFolders ? foldersSection('note') : null].filter(Boolean));
  };
  draw();
  return [
    listBar('note', { add: newNote, any: any || foldersOf('note').length > 0 }),
    heading('Notes', editing ? 'Select, or hold and drag to move.' : 'Ideas and things to remember.'),
    searching ? searchRow('Search notes', draw) : null,
    content
  ];
}

function autosize(t) {
  const main = $('main');
  const top = main.scrollTop;
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 'px';
  main.scrollTop = top;
}

function itemView(id) {
  const n = get(id);
  const goal = n.kind === 'goal';
  const list = goal ? 'goals' : 'notes';
  const saved = el('span', { className: 'saved', role: 'status', textContent: 'Saves automatically' });
  const stamp = time => new Date(time).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const edited = el('span', { textContent: `Last edited ${stamp(n.updated)}` });
  const commit = () => {
    const item = get(id);
    item.updated = Date.now();
    save();
    saved.textContent = 'Saved';
    edited.textContent = `Last edited ${stamp(item.updated)}`;
  };
  const area = (key, props) => el('textarea', { ...props, value: n[key], rows: 1, oninput: e => {
    const t = e.target;
    if (key === 'title') t.value = t.value.replace(/\n/g, ' ');
    get(id)[key] = t.value;
    autosize(t);
    commit();
  } });
  const title = area('title', { id: 'title', placeholder: goal ? 'Name this goal' : 'Note title', ariaLabel: 'Title', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); $('body').focus(); } } });
  const body = area('body', { id: 'body', placeholder: goal ? 'Why does it matter? What does done look like?' : 'Start writing…', ariaLabel: goal ? 'Notes about this goal' : 'Text' });
  const parts = [topbar(iconButton('back', goal ? 'All goals' : 'All notes', () => back(list)), saved)];
  if (n.deleted) parts.push(el('div', { className: 'banner' }, 'This is in the trash.', button('Restore', () => { get(id).deleted = 0; commit(); render(true); }, 'btn')));
  if (!goal) parts.push(section('', cells(title, body)));
  else {
    const status = el('p', { className: 'status' });
    const drawStatus = () => {
      const g = get(id);
      status.textContent = g.done ? 'Achieved ✓' : dueText(g) + (g.deadline ? ` · ${pretty(g.deadline)}` : '');
    };
    drawStatus();
    const steps = el('ul', { className: 'cells steps' });
    const summary = el('p', { className: 'footnote' });
    const track = el('div');
    const drawSummary = () => {
      const p = progress(get(id));
      summary.textContent = p.total ? `${p.done} of ${p.total} done` : 'Break your goal into small actions.';
      track.replaceChildren(p.total ? bar(p.pct) : '');
    };
    const drawSteps = () => {
      const g = get(id);
      steps.replaceChildren(...g.steps.map((s, i) => {
        const box = el('input', { type: 'checkbox', checked: s.done, ariaLabel: 'Step done', onchange: () => { s.done = box.checked; commit(); drawSteps(); steps.children[i].firstChild.focus(); } });
        const text = el('input', { type: 'text', value: s.text, size: 1, ariaLabel: 'Step', oninput: () => {
          s.text = field.dataset.value = text.value;
          commit();
          if (text.selectionStart === text.value.length) field.parentNode.scrollLeft = field.parentNode.scrollWidth;
        }, onkeydown: e => { if (e.key === 'Enter') stepInput.focus(); } });
        // The field is as wide as its words, inside a strip that scrolls sideways.
        const field = el('span', {}, text);
        field.dataset.value = s.text;
        const remove = stepRemover(id, s, () => { li.remove(); drawSummary(); });
        const li = el('li', { className: s.done ? 'done' : '' }, box, el('div', { className: 'step-text' }, field), remove);
        return li;
      }));
      drawSummary();
    };
    const stepInput = el('input', { placeholder: 'Add a Step', ariaLabel: 'New step', enterKeyHint: 'done' });
    const addStep = el('form', { className: 'cell add add-step', onsubmit: e => {
      e.preventDefault();
      const text = stepInput.value.trim();
      if (!text) return stepInput.focus();
      get(id).steps.push({ text, done: false });
      stepInput.value = '';
      commit();
      drawSteps();
    } }, stepInput, el('button', { className: 'btn plain', textContent: 'Add' }));
    drawSteps();
    parts.push(
      section('', cells(title, status)),
      n.deleted ? '' : button(n.done ? 'Reopen Goal' : 'Mark as Achieved', () => toggleDone(id), n.done ? 'btn wide' : 'btn solid wide'),
      section('Steps', el('div', { className: 'cells stack' }, track, steps, addStep), summary),
      section('Schedule', cells(dateCells(n.deadline, v => { get(id).deadline = v; commit(); drawStatus(); }))),
      section('Importance', cells(n.done ? null : switchRow('Pin to Top', !!n.focus, (on, input) => { if (setFocus(get(id), on)) commit(); else input.checked = false; }), priorityCell(n.priority, v => { get(id).priority = v; commit(); }))),
      section('Notes', cells(body)));
  }
  parts.push(section('', cells(folderRow(id, commit))));
  if (!n.deleted) parts.push(section('', cells(
    button('Share', () => share(get(id)), 'cell action'),
    goal ? button('Add to Calendar', () => calendar(get(id)), 'cell action') : null,
    button('Move to Trash', () => trash(id), 'cell action danger'))));
  // Goals show when they began and, once achieved, when that happened.
  parts.push(el('p', { className: 'stamps' }, el('span', { textContent: `Created ${stamp(n.created)}` }),
    !goal ? edited : n.done && n.achieved ? el('span', { textContent: `Achieved ${stamp(n.achieved)}` }) : null));
  return parts;
}

function trash(id) {
  const n = get(id);
  if (isEmpty(n)) return back('notes');
  const focus = n.focus;
  n.deleted = Date.now();
  n.focus = 0;
  save();
  back(n.kind === 'goal' ? 'goals' : 'notes');
  toast('Moved to trash.', 'Undo', () => { const x = get(id); x.deleted = 0; x.focus = focus && pinnedCount(x) < PIN_LIMIT ? focus : 0; save(); render(true); });
}

function settingsView() {
  const trashed = state.notes.filter(n => n.deleted).sort((a, b) => b.deleted - a.deleted);
  const footnote = textContent => el('p', { className: 'footnote', textContent });
  return [
    heading('Settings', 'Appearance, backups and deleted items.'),
    section('Appearance', cells(el('div', { className: 'cell' }, segmented('Appearance', [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']], state.prefs.theme, v => { state.prefs.theme = v; save(); applyTheme(); })))),
    section('Backup', cells(button('Save Backup', exportAll, 'cell action'), button('Restore From Backup', () => $('importFile').click(), 'cell action')),
      footnote('Your goals and notes are stored only on this device. Save a backup file now and then.')),
    section('Trash', trashed.length ? el('ul', { className: 'cells' }, trashed.map(n => el('li', { className: 'row trashed' },
      el('span', { className: 'grow' }, el('b', { textContent: n.title || 'Untitled' }), el('small', { textContent: n.kind === 'goal' ? 'Goal' : 'Note' })),
      button('Restore', () => { get(n.id).deleted = 0; save(); render(true); }, 'btn plain'),
      button('Delete', () => { if (!confirm(`Delete “${n.title || 'Untitled'}” forever?`)) return; state.notes = state.notes.filter(x => x.id !== n.id); save(); render(true); }, 'btn plain danger'))))
      : footnote('The trash is empty.'))
  ];
}

function render(keepScroll) {
  const { search: saved, ...route } = history.state;
  if (saved) {
    history.replaceState(route, '');
    searching = true;
    ({ typedText, hideAchieved, before: beforeSearch } = saved);
    query = typedText.trim().toLowerCase();
  }
  if (lifted) lifted.cancel();
  // Leaving a goal keeps any step that was still waiting to be removed.
  for (const [step, pending] of removing) if (route.view !== 'item' || route.id !== pending.id) {
    clearTimeout(pending.timer);
    removing.delete(step);
  }
  state.notes = state.notes.filter(n => !isEmpty(n) || n.id === route.id);
  let view = route.view;
  if (view === 'item' && !get(route.id)) view = 'notes';
  if (view === 'folder' && !getFolder(route.id)) view = 'goals';
  const views = { goals: goalsView, notes: notesView, settings: settingsView, item: () => itemView(route.id), folder: () => folderView(route.id) };
  const tab = view === 'item' ? get(route.id).kind + 's' : view === 'folder' ? getFolder(route.id).kind + 's' : view;
  for (const b of document.querySelectorAll('[data-go]')) b.setAttribute('aria-current', b.dataset.go === tab ? 'page' : 'false');
  const top = $('main').scrollTop;
  const parts = views[view]().filter(Boolean);
  const has = (p, name) => p.classList && p.classList.contains(name);
  $('bar').replaceChildren(...parts.filter(p => has(p, 'topbar')));
  $('dock').replaceChildren(...parts.filter(p => has(p, 'search-row')));
  $('page').replaceChildren(...parts.filter(p => !has(p, 'topbar') && !has(p, 'search-row')));
  const wasSearching = document.body.classList.contains('searching');
  document.body.classList.toggle('searching', searching);
  document.body.classList.toggle('typed', searching && !!query);
  if (wasSearching && !searching) window.scrollTo(0, 0);
  $('page').className = view;
  for (const t of $('page').querySelectorAll('textarea')) autosize(t);
  $('main').scrollTop = saved ? saved.scroll : keepScroll === true ? top : 0;
  placePill();
}

// Drag to reorder (edit mode only). The held row floats under the finger while a
// placeholder marks where it will land; the real row stays put until release.
let lifted = null;
addEventListener('touchmove', e => { if (lifted) e.preventDefault(); }, { passive: false });

function layoutRect(node) {
  const r = node.getBoundingClientRect();
  const moving = getComputedStyle(node).translate;
  const dy = moving === 'none' ? 0 : parseFloat(moving.split(' ')[1]) || 0;
  return { top: r.top - dy, bottom: r.bottom - dy, height: r.height };
}

function glide(holder, change) {
  const parts = [...holder.querySelectorAll('h2, li:not(.gap)')];
  const before = parts.map(p => p.getBoundingClientRect().top);
  change();
  parts.forEach((p, i) => {
    p.getAnimations().forEach(a => a.cancel());
    const d = before[i] - p.getBoundingClientRect().top;
    if (d && !matchMedia('(prefers-reduced-motion:reduce)').matches) p.animate([{ translate: `0 ${d}px` }, { translate: '0 0' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  });
}

// Every place next to the gap: visible rows, plus lists that have none.
function places(holder, li) {
  return [...holder.querySelectorAll('ul.drop')].flatMap(list => {
    const rows = [...list.children].filter(row => row !== li);
    return rows.length ? rows.map(row => ({ node: row, list })) : [{ node: list, list }];
  });
}

function shift(holder, li, gap, up, middle) {
  const all = places(holder, li);
  const here = all.findIndex(p => p.node === gap || p.node === gap.parentNode);
  const own = gap.parentNode;
  const next = all[here + (up ? -1 : 1)];
  if (!next) return false;
  const r = layoutRect(next.node);
  const same = next.list === own && next.node !== own;
  if (middle !== null) {
    const at = layoutRect(gap);
    const line = same ? (up ? r.bottom : r.top) : (at.top + (up ? r.bottom : r.top)) / 2 + (up ? at.height / 2 : 0);
    if (up ? middle >= line : middle <= line) return false;
  }
  glide(holder, () => {
    if (same) next.list.insertBefore(gap, up ? next.node : next.node.nextSibling);
    else if (up) next.list.append(gap);
    else next.list.prepend(gap);
  });
  return true;
}

function lift(holder, li, start, onDrop) {
  if (lifted) return;
  const box = li.getBoundingClientRect();
  const from = li.parentNode;
  const gap = el('li', { className: 'gap' });
  gap.style.height = box.height + 'px';
  const ghost = li.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
  from.insertBefore(gap, li);
  li.classList.add('away');
  document.body.append(ghost);
  let x = start.clientX, y = start.clientY, lastY = y, up = false, frame = 0;
  const follow = () => {
    ghost.style.transform = `translate(${x - start.clientX}px,${y - start.clientY}px) scale(1.04)`;
    if (y !== lastY) up = y < lastY;
    lastY = y;
    const middle = box.top + box.height / 2 + y - start.clientY;
    for (let i = 0; i < 50 && shift(holder, li, gap, up, middle); i++);
  };
  const scroll = () => {
    const main = $('main'), view = main.getBoundingClientRect();
    const speed = y < $('bar').getBoundingClientRect().bottom + 20 ? -8 : y > view.bottom - 120 ? 8 : 0;
    if (speed && Math.abs(y - start.clientY) > 10) {
      const was = main.scrollTop;
      main.scrollTop += speed;
      if (main.scrollTop !== was) { up = speed < 0; follow(); }
    }
    frame = requestAnimationFrame(scroll);
  };
  const move = e => {
    if (e.pointerId !== start.pointerId) return;
    x = e.clientX;
    y = e.clientY;
    follow();
  };
  const finish = keep => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', release);
    removeEventListener('pointercancel', release);
    cancelAnimationFrame(frame);
    lifted = null;
    const list = gap.parentNode;
    const moved = keep && (list !== from || gap.nextElementSibling !== li && gap.previousElementSibling !== li);
    if (moved) list.insertBefore(li, gap);
    gap.remove();
    ghost.remove();
    li.classList.remove('away');
    if (moved) onDrop(li, li.parentNode);
  };
  const release = e => {
    if (e.pointerId !== start.pointerId) return;
    swallowClick();
    removeEventListener('pointermove', move);
    const to = gap.getBoundingClientRect();
    ghost.classList.add('landing');
    ghost.style.transform = `translate(${to.left - box.left}px,${to.top - box.top}px)`;
    const current = lifted;
    setTimeout(() => { if (lifted === current) finish(true); }, 180);
  };
  lifted = { cancel: () => finish(false) };
  addEventListener('pointermove', move);
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  frame = requestAnimationFrame(scroll);
  if (navigator.vibrate && start.pointerType === 'touch') navigator.vibrate(10);
}

function swallowClick(wait) {
  const swallow = c => { c.stopPropagation(); c.preventDefault(); done(); };
  const done = () => removeEventListener('click', swallow, true);
  addEventListener('click', swallow, true);
  setTimeout(done, wait);
}

function sortable(holder, onDrop) {
  for (const li of holder.querySelectorAll('li[data-id]')) {
    if (li.classList.contains('done')) continue;
    li.classList.add('movable');
    const grip = button('', null, 'grip');
    grip.append(icon('grip'));
    grip.ariaLabel = `Reorder ${li.dataset.name}. Drag, or use the up and down arrow keys.`;
    grip.onkeydown = e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const from = li.parentNode;
      const gap = el('li', { className: 'gap' });
      from.insertBefore(gap, li);
      li.classList.add('away');
      const moved = shift(holder, li, gap, e.key === 'ArrowUp', null);
      gap.parentNode.insertBefore(li, gap);
      gap.remove();
      li.classList.remove('away');
      if (!moved) return;
      const id = li.dataset.id;
      onDrop(li, li.parentNode);
      const again = document.querySelector(`li[data-id="${CSS.escape(id)}"] .grip`);
      if (again) again.focus();
    };
    li.append(grip);
    li.oncontextmenu = e => e.preventDefault();
    li.onpointerdown = start => {
      if (start.button || !start.isPrimary || lifted) return;
      if (grip.contains(start.target)) {
        start.preventDefault();
        return lift(holder, li, start, onDrop);
      }
      // Anywhere else on the row: hold still for a moment to pick it up.
      const stop = () => {
        clearTimeout(timer);
        removeEventListener('pointermove', check);
        removeEventListener('pointerup', stop);
        removeEventListener('pointercancel', stop);
      };
      const check = e => { if (e.pointerId === start.pointerId && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 8) stop(); };
      const timer = setTimeout(() => { stop(); if (li.isConnected) lift(holder, li, start, onDrop); }, 600);
      addEventListener('pointermove', check);
      addEventListener('pointerup', stop);
      addEventListener('pointercancel', stop);
    };
  }
}

// iOS slides the whole page up to reveal a field the keyboard would cover. Holding the field
// near the top (unseen) until the keyboard is there leaves the page where it is.
let rising = 0;

function holdHigh() {
  if (!matchMedia('(pointer:coarse)').matches || document.body.classList.contains('keyboard')) return;
  document.body.classList.add('rising');
  clearTimeout(rising);
  rising = setTimeout(comeDown, 700); // in case no on-screen keyboard appears
}

function comeDown() {
  clearTimeout(rising);
  document.body.classList.remove('rising');
}

// Keeps the search bar sitting on top of the on-screen keyboard.
function placeDock() {
  const view = window.visualViewport;
  const covered = view ? Math.max(0, document.documentElement.clientHeight - view.height - view.offsetTop) : 0;
  document.documentElement.style.setProperty('--keyboard', covered + 'px');
  // Where the visible area ends: above the keyboard and any bar iOS puts on it.
  if (view) {
    document.documentElement.style.setProperty('--view-top', view.offsetTop + 'px');
    document.documentElement.style.setProperty('--view-bottom', view.offsetTop + view.height + 'px');
  }
  document.body.classList.toggle('keyboard', covered > 80);
  if (covered > 80) comeDown();
  if (searching && window.scrollY) window.scrollTo(0, 0);
}
placeDock();
if (window.visualViewport) for (const type of ['resize', 'scroll']) visualViewport.addEventListener(type, placeDock);

// While searching, a quick tap is the only thing the page answers: holding or dragging a
// finger does nothing at all. With the field empty any tap ends the search; once something
// is typed, a tap on a found item opens it. The search bar and "Hide" keep working.
const QUICK = 300; // ms; any longer is a hold
const ownTouch = e => e.target.closest?.('#dock, #toast');

function tapped(target) {
  const use = target.closest?.('.found-done button') || query && target.closest?.('#page li[data-name] .open');
  if (use) use.click();
  else endSearch();
}

let finger = null;
addEventListener('touchstart', e => {
  finger = null;
  if (!searching || ownTouch(e)) return;
  e.preventDefault(); // from here the browser won't scroll, highlight, long-press or click
  const [t] = e.changedTouches;
  if (e.touches.length === 1) finger = { id: t.identifier, x: t.clientX, y: t.clientY, at: e.timeStamp, moved: false };
}, { passive: false });
addEventListener('touchmove', e => {
  if (!searching) return;
  e.preventDefault();
  const t = finger && [...e.changedTouches].find(t => t.identifier === finger.id);
  if (t && Math.hypot(t.clientX - finger.x, t.clientY - finger.y) > 10) finger.moved = true;
}, { passive: false });
addEventListener('touchend', e => {
  if (!finger || ![...e.changedTouches].some(t => t.identifier === finger.id)) return;
  const { at, moved } = finger;
  finger = null;
  e.preventDefault();
  if (searching && !moved && e.timeStamp - at < QUICK) tapped(e.target);
}, { passive: false });
addEventListener('touchcancel', () => { finger = null; });
addEventListener('wheel', e => { if (searching) e.preventDefault(); }, { passive: false });

// The same rules for a mouse.
let mouse = null;
addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') mouse = searching && !ownTouch(e) ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null;
}, true);
addEventListener('mousedown', e => { if (searching && !ownTouch(e)) e.preventDefault(); });
addEventListener('click', e => {
  if (!e.detail || !mouse || !searching || ownTouch(e)) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.timeStamp - mouse.at < QUICK && Math.hypot(e.clientX - mouse.x, e.clientY - mouse.y) <= 10) tapped(e.target);
  mouse = null;
}, true);

// The page comes back at once, without waiting for the keyboard. Only a copy of the search
// bar stays behind, to follow the keyboard down.
function endSearch() {
  if (!searching) return;
  const row = $('dock').firstElementChild;
  const top = row?.getBoundingClientRect().top;
  $('search')?.blur();
  const copy = row?.cloneNode(true);
  leaveModes();
  render();
  $('main').scrollTop = beforeSearch;
  placeDock();
  if (!copy || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  copy.querySelector('input').removeAttribute('id');
  const away = el('div', { className: 'dock-away', inert: true }, copy);
  away.style.top = top + 'px';
  document.body.append(away);
  away.animate([{ transform: 'none' }, { transform: `translateY(${innerHeight - top}px)` }],
    { duration: 220, easing: 'cubic-bezier(.4,0,.8,.6)', fill: 'forwards' }).onfinish = () => away.remove();
}

const tabs = [...document.querySelectorAll('[data-go]')];
let drag = null;

function placePill() {
  const tab = tabs.find(b => b.getAttribute('aria-current') === 'page');
  if (!tab || drag && drag.moved) return;
  Object.assign($('pill').style, { width: tab.offsetWidth + 'px', height: tab.offsetHeight + 'px', transform: `translate(${tab.offsetLeft}px,${tab.offsetTop}px)` });
}

function slidePill(e) {
  const nav = $('nav');
  const box = nav.getBoundingClientRect();
  const across = tabs[0].offsetTop === tabs[tabs.length - 1].offsetTop;
  const start = across ? 'offsetLeft' : 'offsetTop';
  const size = across ? 'offsetWidth' : 'offsetHeight';
  const point = across ? e.clientX - box.left : e.clientY - box.top + nav.scrollTop;
  const at = Math.min(tabs[tabs.length - 1][start], Math.max(tabs[0][start], point - tabs[0][size] / 2));
  $('pill').style.transform = across ? `translate(${at}px,${tabs[0].offsetTop}px)` : `translate(${tabs[0].offsetLeft}px,${at}px)`;
  const middle = b => Math.abs(b[start] + b[size] / 2 - at - tabs[0][size] / 2);
  drag.over = tabs.reduce((best, b) => middle(b) < middle(best) ? b : best);
  for (const b of tabs) b.classList.toggle('over', b === drag.over);
}

function endDrag(pick) {
  if (!drag) return;
  const { moved, over } = drag;
  drag = null;
  $('nav').classList.remove('dragging');
  for (const b of tabs) b.classList.remove('over');
  if (moved && pick && over.getAttribute('aria-current') !== 'page') go({ view: over.dataset.go }, true);
  else placePill();
}

$('nav').addEventListener('pointerdown', e => {
  if (e.button || !e.isPrimary || !e.target.closest('[data-go]')) return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
});
addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.moved = true;
    $('nav').setPointerCapture(e.pointerId);
    $('nav').classList.add('dragging');
  }
  slidePill(e);
});
addEventListener('pointerup', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.moved) {
    const swallow = c => { c.stopPropagation(); c.preventDefault(); };
    addEventListener('click', swallow, true);
    setTimeout(() => removeEventListener('click', swallow, true));
  }
  endDrag(true);
});
addEventListener('pointercancel', () => endDrag(false));
new ResizeObserver(placePill).observe($('nav'));

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A short fingerprint of a text (cyrb53).
function hash(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909);
  b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

function exportAll() {
  // The name comes only from what is inside: identical backups share it, any change gives a new one.
  const notes = state.notes.filter(n => !isEmpty(n)).sort((a, b) => a.id.localeCompare(b.id));
  const sortKeys = (key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value;
  const content = JSON.stringify({ notes, folders: state.folders }, sortKeys, 2);
  const changed = Math.max(0, ...notes.map(n => n.updated || 0));
  download(`horizon-backup-${changed ? iso(new Date(changed)) + '-' : ''}${hash(content)}.json`, content, 'application/json');
}

async function share(n) {
  const text = [n.title, n.deadline ? `Due date: ${pretty(n.deadline)}` : '', n.body, n.steps.map(s => `${s.done ? '☑' : '☐'} ${s.text}`).join('\n')].filter(Boolean).join('\n\n');
  try {
    if (navigator.share) await navigator.share({ title: n.title, text });
    else { await navigator.clipboard.writeText(text); toast('Copied to clipboard.'); }
  } catch (e) {
    if (e.name !== 'AbortError') toast('Sharing is not available here.');
  }
}

function calendar(n) {
  if (!n.deadline) return toast('Choose a due date first.');
  const esc = s => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
  const next = new Date(n.deadline + 'T12:00');
  next.setDate(next.getDate() + 1);
  download('deadline.ics', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Horizon//EN', 'BEGIN:VEVENT', `UID:${n.id}@horizon`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`, `DTSTART;VALUE=DATE:${n.deadline.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${iso(next).replace(/-/g, '')}`,
    `SUMMARY:${esc(n.title || 'Deadline')}`, `DESCRIPTION:${esc(n.body)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'), 'text/calendar');
}

function applyTheme() {
  const dark = state.prefs.theme === 'dark' || state.prefs.theme === 'auto' && darkPref.matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = dark ? '#000000' : '#f2f2f7';
}

$('importFile').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    let count = 0;
    const data = JSON.parse(await file.text());
    const incoming = data.notes.map(clean).filter(Boolean);
    state.folders.push(...cleanFolders(data.folders).filter(f => !getFolder(f.id)));
    for (const n of incoming) {
      const i = state.notes.findIndex(x => x.id === n.id);
      if (i < 0) state.notes.push(n);
      else if (n.updated > state.notes[i].updated) state.notes[i] = n;
      else continue;
      count++;
    }
    save();
    render();
    toast(`Imported ${unit(count, 'item')}.`);
  } catch (err) {
    toast('That file is not a Horizon backup.');
  }
};

for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => go({ view: b.dataset.go }, true);
$('composer').onclick = e => { if (e.target === $('composer')) dismissSheet(); };
$('drawer').onpointerdown = e => pressMenu(e, false);
$('drawer').oncancel = e => { e.preventDefault(); closeDrawer(); };
addEventListener('resize', closeDrawer);
addEventListener('popstate', () => { leaveModes(); for (const id of ['composer', 'drawer']) if ($(id).open) $(id).close(); render(); });
addEventListener('storage', e => {
  if (e.key !== KEY) return;
  state = load();
  applyTheme();
  if (!document.hasFocus()) render(true);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && history.state.view !== 'item') render(true); });
darkPref.addEventListener('change', applyTheme);

applyTheme();
history.replaceState({ view: 'goals', depth: 0 }, '');
render();
requestAnimationFrame(() => $('nav').classList.add('ready'));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

if (/iPhone|iPad|iPod/.test(navigator.userAgent)) document.querySelector('meta[name=viewport]').content += ', maximum-scale=1';
