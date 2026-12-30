const KEY = 'horizon.v1';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return node;
};
const button = (textContent, onclick, className = 'btn') => el('button', { type: 'button', textContent, onclick, className });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const darkPref = matchMedia('(prefers-color-scheme:dark)');

let state = load();
let query = '';
let goalTab = 'active';
let toastTimer = 0;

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
    pos: n.pos && Number.isFinite(n.pos.x) && Number.isFinite(n.pos.y) ? { x: n.pos.x, y: n.pos.y, z: Number(n.pos.z) || 0 } : null,
    deleted: Number(n.deleted) || 0,
    created: Number(n.created) || Date.now(),
    updated: Number(n.updated) || Date.now()
  };
}

function load() {
  const prefs = { theme: 'auto', sound: true, float: true };
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    const data = JSON.parse(raw);
    if (data && Array.isArray(data.notes)) return { notes: data.notes.map(clean).filter(Boolean), prefs: { ...prefs, theme: data.theme || 'auto', ...data.prefs } };
  } catch (e) {
    try { if (raw) localStorage.setItem(KEY + '.damaged', raw); } catch (_) {}
  }
  return { notes: [], prefs };
}

const isEmpty = n => n.kind === 'note' && !n.title.trim() && !n.body.trim();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ notes: state.notes.filter(n => !isEmpty(n)), prefs: state.prefs }));
  } catch (e) {
    toast('Could not save on this device.', 'Export', exportAll);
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
const byDeadline = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999') || b.updated - a.updated;

function countdown(n) {
  if (!n.deadline) return { num: '∞', label: 'no deadline', short: 'No date' };
  const d = daysLeft(n.deadline);
  if (d === 0) return { num: '0', label: 'days · due today', short: 'Today' };
  if (d < 0) return { num: String(-d), label: `day${d === -1 ? '' : 's'} overdue`, short: `${unit(-d, 'day')} late` };
  return { num: String(d), label: `day${d === 1 ? '' : 's'} left`, short: unit(d, 'day') };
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

function focusGoals() {
  const active = goals().filter(n => !n.done);
  const chosen = active.filter(n => n.focus).sort(byDeadline).slice(0, 2);
  return chosen.length ? chosen : active.filter(n => n.deadline).sort(byDeadline).slice(0, 1);
}

function setFocus(n, on) {
  if (!on) { n.focus = 0; return; }
  const others = goals().filter(x => x.focus && !x.done && x !== n).sort((a, b) => a.focus - b.focus);
  while (others.length > 1) {
    const bumped = others.shift();
    bumped.focus = 0;
    toast(`Two goals fit in focus. “${bumped.title || 'Untitled'}” stepped back.`);
  }
  n.focus = Date.now();
}

const progress = n => {
  const total = n.steps.length;
  const done = n.steps.filter(s => s.done).length;
  return { total, done, pct: total ? Math.round(done / total * 100) : 0 };
};

const bar = pct => el('span', { className: 'track' }, Object.assign(el('i'), { style: `width:${pct}%` }));

function go(route, replace) {
  const depth = history.state ? history.state.depth : 0;
  history[replace ? 'replaceState' : 'pushState']({ ...route, depth: replace ? depth : depth + 1 }, '');
  query = '';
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

function dateControl(value, onpick) {
  const input = el('input', { type: 'date', value, ariaLabel: 'Deadline' });
  const chips = el('div', { className: 'chips' });
  const set = v => { input.value = v; onpick(v); };
  input.onchange = () => onpick(input.value);
  chips.append(...[['1 week', 7, 'days'], ['1 month', 1, 'months'], ['3 months', 3, 'months'], ['1 year', 12, 'months']].map(([text, amount, what]) => button(text, () => set(after(amount, what)), 'chip')), button('No date', () => set(''), 'chip'));
  return el('div', { className: 'datebox' }, input, chips);
}

const field = (label, control) => el('div', { className: 'field' }, el('span', { textContent: label }), control);
const weights = [0, 1, 2, 3, 4, 5].map(w => [w, String(w)]);

function composeGoal() {
  const d = $('composer');
  const draft = { deadline: '', weight: 0, focus: false };
  const title = el('input', { className: 'big', placeholder: 'Your goal', ariaLabel: 'Goal', required: true, maxLength: 200 });
  const focus = el('input', { type: 'checkbox', onchange: () => draft.focus = focus.checked });
  const form = el('form', {
    onsubmit: e => {
      e.preventDefault();
      const name = title.value.trim();
      if (!name) return title.focus();
      const n = clean({ id: uid(), kind: 'goal', title: name, deadline: draft.deadline, weight: draft.weight });
      state.notes.push(n);
      if (draft.focus) setFocus(n, true);
      save();
      d.close();
      openItem(n.id);
    }
  },
    el('h2', { textContent: 'New goal' }),
    title,
    field('Deadline', dateControl('', v => draft.deadline = v)),
    field('Importance', segmented('Importance', weights, 0, v => draft.weight = v)),
    el('label', { className: 'check' }, focus, 'Keep in focus'),
    el('div', { className: 'actions' }, button('Cancel', () => d.close()), el('button', { className: 'btn solid', textContent: 'Create goal' })));
  d.replaceChildren(form);
  d.showModal();
  title.focus();
}

function newNote() {
  const n = clean({ id: uid(), kind: 'note' });
  state.notes.push(n);
  openItem(n.id);
  const title = $('title');
  if (title) title.focus();
}

const heading = (text, ...tools) => el('header', { className: 'head' }, el('h1', { textContent: text }), el('div', { className: 'tools' }, tools));
const emptyState = (text, action) => el('div', { className: 'empty' }, el('p', { textContent: text }), action);

function searchBox(label, draw) {
  return el('input', { type: 'search', id: 'search', placeholder: label, ariaLabel: label, oninput: e => { query = e.target.value.trim().toLowerCase(); draw(); } });
}

const matches = n => !query || [n.title, n.body, ...n.steps.map(s => s.text)].join(' ').toLowerCase().includes(query);

function goalRow(n) {
  const p = progress(n);
  const late = !n.done && n.deadline && daysLeft(n.deadline) <= 7;
  return el('button', { className: 'row', onclick: () => openItem(n.id) },
    el('span', { className: 'grow' },
      el('b', { textContent: n.title || 'Untitled' }),
      el('small', { textContent: [n.deadline ? pretty(n.deadline) : 'No deadline', p.total ? `${p.done} of ${p.total} steps` : ''].filter(Boolean).join(' · ') }),
      p.total ? bar(p.pct) : null),
    el('em', { className: late ? 'urgent' : '', textContent: n.done ? 'Achieved' : countdown(n).short }));
}

function goalsView() {
  const content = el('div');
  const draw = () => {
    const all = goals().filter(n => goalTab === 'done' ? n.done : !n.done).filter(matches).sort(byDeadline);
    const focus = goalTab === 'active' && !query ? focusGoals() : [];
    const heroes = focus.map((n, i) => {
      const c = countdown(n);
      const p = progress(n);
      return el('button', { className: 'hero' + (i ? ' second' : ''), onclick: () => openItem(n.id) },
        el('small', { textContent: n.focus ? 'In focus' : 'Next deadline' }),
        el('span', { className: 'num' }, el('b', { textContent: c.num }), el('span', { textContent: c.label })),
        el('strong', { textContent: n.title || 'Untitled' }),
        p.total ? bar(p.pct) : null);
    });
    const rest = all.filter(n => !focus.includes(n));
    content.replaceChildren(
      el('div', { className: 'heroes' }, heroes),
      el('div', { className: 'list' }, rest.map(goalRow)),
      all.length ? '' : query ? emptyState('Nothing matches.') : goalTab === 'done' ? emptyState('Achieved goals will rest here.') : emptyState('Start with one thing that matters.', button('New goal', composeGoal, 'btn solid')));
  };
  draw();
  return [
    heading('Goals', button('New goal', composeGoal, 'btn solid')),
    el('div', { className: 'toolbar' }, segmented('Show', [['active', 'Active'], ['done', 'Achieved']], goalTab, v => { goalTab = v; draw(); }), searchBox('Search goals', draw)),
    content
  ];
}

function notesView() {
  const content = el('div', { className: 'cards' });
  const draw = () => {
    const all = live().filter(n => n.kind === 'note').filter(matches).sort((a, b) => b.updated - a.updated);
    content.replaceChildren(...all.map(n => el('button', { className: 'card', onclick: () => openItem(n.id) },
      el('b', { textContent: n.title || 'Untitled' }),
      el('p', { textContent: n.body }),
      el('small', { textContent: new Date(n.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }))));
    if (!all.length) content.append(query ? emptyState('Nothing matches.') : emptyState('A quiet place for loose thoughts.', button('New note', newNote, 'btn solid')));
  };
  draw();
  return [heading('Notes', button('New note', newNote, 'btn solid')), el('div', { className: 'toolbar' }, searchBox('Search notes', draw)), content];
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
  const saved = el('span', { className: 'saved', role: 'status' });
  const commit = () => {
    const item = get(id);
    item.updated = Date.now();
    save();
    saved.textContent = 'Saved';
    renderSide();
  };
  const area = (key, props) => el('textarea', { ...props, value: n[key], rows: 1, oninput: e => {
    const t = e.target;
    if (key === 'title') t.value = t.value.replace(/\n/g, ' ');
    get(id)[key] = t.value;
    autosize(t);
    commit();
  } });
  const title = area('title', { id: 'title', placeholder: goal ? 'Name this goal' : 'Title', ariaLabel: 'Title', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); $('body').focus(); } } });
  const body = area('body', { id: 'body', placeholder: goal ? 'Why does it matter? What does done look like?' : 'Write…', ariaLabel: 'Text' });
  const parts = [el('header', { className: 'head slim' }, button(goal ? '‹ Goals' : '‹ Notes', () => back(list), 'btn ghost'), saved)];
  if (n.deleted) parts.push(el('div', { className: 'banner' }, 'This is in the trash.', button('Restore', () => { get(id).deleted = 0; commit(); render(); })));
  if (!goal) parts.push(title, body);
  else {
    const count = el('p', { className: 'count' });
    const drawCount = () => {
      const g = get(id);
      const c = countdown(g);
      count.textContent = g.done ? 'Achieved ✓' : g.deadline ? `${c.num} ${c.label}` : 'No deadline yet';
    };
    drawCount();
    const focus = el('input', { type: 'checkbox', checked: !!n.focus, disabled: n.done, onchange: () => { setFocus(get(id), focus.checked); commit(); } });
    const steps = el('ul', { className: 'steps' });
    const summary = el('small');
    const track = el('div');
    const drawSteps = () => {
      const g = get(id);
      steps.replaceChildren(...g.steps.map((s, i) => {
        const box = el('input', { type: 'checkbox', checked: s.done, ariaLabel: 'Done', onchange: () => { get(id).steps[i].done = box.checked; commit(); drawSteps(); steps.children[i].firstChild.focus(); } });
        const text = el('input', { type: 'text', value: s.text, ariaLabel: 'Step', oninput: () => { get(id).steps[i].text = text.value; commit(); }, onkeydown: e => { if (e.key === 'Enter') stepInput.focus(); } });
        return el('li', { className: s.done ? 'done' : '' }, box, text, Object.assign(button('✕', () => { get(id).steps.splice(i, 1); commit(); drawSteps(); }, 'btn ghost'), { ariaLabel: 'Remove step' }));
      }));
      const p = progress(g);
      summary.textContent = p.total ? `${p.done} of ${p.total}` : '';
      track.replaceChildren(p.total ? bar(p.pct) : '');
    };
    const stepInput = el('input', { placeholder: 'Add a step and press Enter', ariaLabel: 'New step', enterKeyHint: 'done' });
    const addStep = el('form', { className: 'add', onsubmit: e => {
      e.preventDefault();
      const text = stepInput.value.trim();
      if (!text) return;
      get(id).steps.push({ text, done: false });
      stepInput.value = '';
      commit();
      drawSteps();
    } }, stepInput, el('button', { className: 'btn', textContent: 'Add' }));
    drawSteps();
    parts.push(count, title,
      el('div', { className: 'panel' },
        field('Deadline', dateControl(n.deadline, v => { get(id).deadline = v; commit(); drawCount(); })),
        field('Importance', segmented('Importance', weights, n.weight, v => { get(id).weight = v; commit(); })),
        el('label', { className: 'check' }, focus, 'Keep in focus')),
      el('section', {}, el('div', { className: 'between' }, el('h2', { textContent: 'Steps' }), summary), track, steps, addStep),
      el('section', {}, el('h2', { textContent: 'Thoughts' }), body));
  }
  if (!n.deleted) parts.push(el('footer', { className: 'actions' },
    goal ? button(n.done ? 'Reopen goal' : 'Mark achieved', () => { const g = get(id); g.done = !g.done; g.focus = 0; commit(); render(); }, 'btn solid') : null,
    button('Share', () => share(get(id))),
    goal ? button('Add to calendar', () => calendar(get(id))) : null,
    button('Move to trash', () => trash(id), 'btn ghost')));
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
  toast('Moved to trash.', 'Undo', () => { const x = get(id); x.deleted = 0; x.focus = focus; save(); render(); });
}

function settingsView() {
  const trashed = state.notes.filter(n => n.deleted).sort((a, b) => b.deleted - a.deleted);
  const set = (key, value) => { state.prefs[key] = value; save(); applyTheme(); };
  const onOff = [[true, 'On'], [false, 'Off']];
  return [
    heading('Settings'),
    el('div', { className: 'panel' },
      field('Appearance', segmented('Appearance', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], state.prefs.theme, v => set('theme', v))),
      field('Map sounds', segmented('Map sounds', onOff, state.prefs.sound, v => set('sound', v))),
      field('Floating motion', segmented('Floating motion', onOff, state.prefs.float, v => set('float', v)))),
    el('section', {}, el('h2', { textContent: 'Your data' }), el('p', { className: 'hint', textContent: 'Everything stays on this device. Keep a backup now and then.' }),
      el('div', { className: 'actions' }, button('Export backup', exportAll), button('Import backup', () => $('importFile').click()))),
    el('section', {}, el('h2', { textContent: 'Trash' }),
      trashed.length ? el('div', { className: 'list' }, trashed.map(n => el('div', { className: 'row' },
        el('span', { className: 'grow' }, el('b', { textContent: n.title || 'Untitled' }), el('small', { textContent: n.kind === 'goal' ? 'Goal' : 'Note' })),
        button('Restore', () => { get(n.id).deleted = 0; save(); render(); }),
        button('Delete', () => { if (!confirm(`Delete “${n.title || 'Untitled'}” forever?`)) return; state.notes = state.notes.filter(x => x.id !== n.id); save(); render(); }, 'btn ghost'))))
        : el('p', { className: 'hint', textContent: 'The trash is empty.' })),
    el('section', { className: 'keys' }, el('h2', { textContent: 'Keyboard' }), el('p', { className: 'hint', textContent: 'G new goal · N new note · M map · / search · Esc back' }))
  ];
}

function renderSide() {
  $('pinned').replaceChildren(...focusGoals().map((n, i) => el('button', { className: 'pin' + (i ? ' second' : ''), onclick: () => openItem(n.id) },
    el('b', { textContent: countdown(n).num }), el('span', { textContent: n.title || 'Untitled' }))));
}

function render() {
  const route = history.state;
  if (route.view === 'map') return showMap();
  hideMap();
  state.notes = state.notes.filter(n => !isEmpty(n) || n.id === route.id);
  let view = route.view;
  if (view === 'item' && !get(route.id)) view = 'notes';
  const views = { goals: goalsView, notes: notesView, settings: settingsView, item: () => itemView(route.id) };
  const tab = view === 'item' ? get(route.id).kind + 's' : view;
  for (const b of document.querySelectorAll('[data-go]')) b.setAttribute('aria-current', b.dataset.go === tab ? 'page' : 'false');
  $('app').dataset.view = view;
  $('page').replaceChildren(...views[view]().filter(Boolean));
  $('page').className = view;
  renderSide();
  for (const t of $('page').querySelectorAll('textarea')) autosize(t);
  $('main').scrollTop = 0;
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportAll() {
  download(`horizon-backup-${iso(new Date())}.json`, JSON.stringify({ notes: state.notes.filter(n => !isEmpty(n)) }, null, 2), 'application/json');
}

async function share(n) {
  const text = [n.title, n.deadline ? `Deadline: ${pretty(n.deadline)}` : '', n.body, n.steps.map(s => `${s.done ? '☑' : '☐'} ${s.text}`).join('\n')].filter(Boolean).join('\n\n');
  try {
    if (navigator.share) await navigator.share({ title: n.title, text });
    else { await navigator.clipboard.writeText(text); toast('Copied to clipboard.'); }
  } catch (e) {
    if (e.name !== 'AbortError') toast('Sharing is not available here.');
  }
}

function calendar(n) {
  if (!n.deadline) return toast('Choose a deadline first.');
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
  document.querySelector('meta[name=theme-color]').content = dark ? '#0b0b0b' : '#ffffff';
}

$('importFile').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    let count = 0;
    for (const n of JSON.parse(await file.text()).notes.map(clean).filter(Boolean)) {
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

for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => b.dataset.go === 'map' ? go({ view: 'map' }) : go({ view: b.dataset.go }, true);
$('composer').onclick = e => { if (e.target === $('composer')) $('composer').close(); };
addEventListener('popstate', () => { query = ''; if ($('composer').open) $('composer').close(); render(); });
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || $('composer').open) return;
  const view = history.state.view;
  const a = document.activeElement;
  if (e.key === 'Escape') {
    if (view === 'map' || view === 'item') back('goals');
    return;
  }
  if (/INPUT|TEXTAREA/.test(a.tagName) || view === 'map') return;
  const key = e.key.toLowerCase();
  const run = { g: composeGoal, n: newNote, m: () => go({ view: 'map' }), '/': () => $('search') && $('search').focus() }[key];
  if (run) { e.preventDefault(); run(); }
});
addEventListener('storage', e => {
  if (e.key !== KEY) return;
  state = load();
  applyTheme();
  if (!document.hasFocus()) render();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && history.state.view !== 'item') render(); });
darkPref.addEventListener('change', applyTheme);

$('mapClose').onclick = () => history.back();
$('mapTidy').onclick = tidy;
addEventListener('resize', () => { keepSpots(); renderMap(); });
addEventListener('pagehide', keepSpots);
applyTheme();
history.replaceState({ view: 'goals', depth: 0 }, '');
const newest = state.notes.filter(n => !n.deleted).sort((a, b) => b.updated - a.updated)[0];
if (newest) go({ view: 'item', id: newest.id });
else render();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
