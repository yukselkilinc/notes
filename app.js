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
    folder: typeof n.folder === 'string' ? n.folder : '',
    order: Number(n.order) || 0,
    deleted: Number(n.deleted) || 0,
    created: Number(n.created) || Date.now(),
    updated: Number(n.updated) || Date.now()
  };
}

function cleanFolders(list) {
  return (Array.isArray(list) ? list : []).filter(f => f && typeof f.id === 'string').map(f => ({ id: f.id, name: String(f.name || 'Untitled') }));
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
const byDeadline = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999') || b.updated - a.updated;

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

function setFocus(n, on) {
  if (!on) { n.focus = 0; return; }
  const others = goals().filter(x => x.focus && !x.done && x !== n).sort((a, b) => a.focus - b.focus);
  while (others.length > 1) {
    const bumped = others.shift();
    bumped.focus = 0;
    toast(`You can pin two goals. “${bumped.title || 'Untitled'}” was unpinned.`);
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

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  back: 'M15 5l-7 7 7 7'
};

function iconButton(name, label, onclick) {
  const b = button('', onclick, 'round');
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  b.ariaLabel = b.title = label;
  return b;
}

const section = (title, ...kids) => el('section', { className: 'group' }, title && el('h2', { textContent: title }), kids);
const cells = (...kids) => el('div', { className: 'cells' }, kids);

function switchRow(text, checked, onchange) {
  const input = el('input', { type: 'checkbox', className: 'switch', checked, role: 'switch' });
  input.onchange = () => onchange(input.checked);
  return el('label', { className: 'cell' }, el('span', { textContent: text }), input);
}

function dateCells(value, onpick) {
  const input = el('input', { type: 'date', value });
  const options = [['None', ''], ['1 Week', after(7, 'days')], ['1 Month', after(1, 'months')], ['3 Months', after(3, 'months')], ['1 Year', after(12, 'months')]];
  const chips = el('div', { className: 'cell chips', role: 'group', ariaLabel: 'Quick due dates' });
  const mark = () => [...chips.children].forEach((c, i) => c.setAttribute('aria-pressed', options[i][1] === input.value));
  const set = v => { input.value = v; mark(); onpick(v); };
  input.onchange = () => set(input.value);
  chips.append(...options.map(([text, v]) => button(text, () => set(v), 'chip')));
  mark();
  return [el('label', { className: 'cell' }, el('span', { textContent: 'Due Date' }), input), chips];
}

function composeGoal() {
  const d = $('composer');
  const folder = history.state.view === 'folder' ? history.state.id : '';
  const draft = { deadline: '', focus: false };
  const title = el('input', { className: 'cell', placeholder: 'e.g. Run a 10 km race', ariaLabel: 'What do you want to achieve?', required: true, maxLength: 200 });
  const form = el('form', {
    onsubmit: e => {
      e.preventDefault();
      const name = title.value.trim();
      if (!name) return title.focus();
      const n = clean({ id: uid(), kind: 'goal', title: name, deadline: draft.deadline, folder, order: Date.now() });
      state.notes.push(n);
      if (draft.focus) setFocus(n, true);
      save();
      d.close();
      openItem(n.id);
    }
  },
    el('header', { className: 'sheetbar' }, button('Cancel', () => d.close()), el('h2', { textContent: 'New Goal' }), el('button', { className: 'btn solid', textContent: 'Add' })),
    section('What Do You Want to Achieve?', cells(title)),
    section('', cells(dateCells('', v => draft.deadline = v), switchRow('Pin to Top', false, on => draft.focus = on))));
  d.replaceChildren(form);
  d.showModal();
  // On touch screens, opening the keyboard while the sheet slides in pushes it out of view.
  if (matchMedia('(pointer:fine)').matches) title.focus();
  else d.focus();
}

function newNote() {
  const n = clean({ id: uid(), kind: 'note' });
  state.notes.push(n);
  openItem(n.id);
  const title = $('title');
  if (title) title.focus();
}

const topbar = (...kids) => el('div', { className: 'topbar' }, kids);
const heading = (text, intro) => el('header', { className: 'head' }, el('h1', { textContent: text }), el('p', { textContent: intro }));
const emptyState = (title, text, action) => el('div', { className: 'empty' }, el('h2', { textContent: title }), text && el('p', { textContent: text }), action);
const addBar = (label, run) => topbar(el('span'), iconButton('plus', label, run));

function searchBox(label, draw) {
  return el('input', { type: 'search', id: 'search', placeholder: label, ariaLabel: label, value: query, oninput: e => { query = e.target.value.trim().toLowerCase(); draw(); } });
}

const matches = n => !query || [n.title, n.body, ...n.steps.map(s => s.text)].join(' ').toLowerCase().includes(query);

function toggleDone(id) {
  const n = get(id);
  const before = { done: n.done, focus: n.focus };
  Object.assign(n, { done: !n.done, focus: 0, updated: Date.now() });
  save();
  render(true);
  toast(n.done ? 'Goal achieved. Well done!' : 'Goal reopened.', 'Undo', () => { Object.assign(get(id), before, { updated: Date.now() }); save(); render(true); });
}

function goalRow(n) {
  const p = progress(n);
  const late = !n.done && n.deadline && daysLeft(n.deadline) < 0;
  const soon = !n.done && n.deadline && !late && daysLeft(n.deadline) <= 7;
  const name = n.title || 'Untitled';
  return el('li', { className: 'row' + (n.done ? ' done' : '') },
    el('button', { type: 'button', className: 'tick', textContent: '✓', title: n.done ? 'Reopen' : 'Mark achieved', ariaLabel: `${n.done ? 'Reopen' : 'Mark achieved'}: ${name}`, onclick: () => toggleDone(n.id) }),
    el('button', { type: 'button', className: 'open', onclick: () => openItem(n.id) },
      el('span', { className: 'grow' },
        el('b', { textContent: name }),
        el('small', {},
          el('span', { className: late ? 'due late' : soon ? 'due soon' : 'due', textContent: n.done ? 'Achieved' : dueText(n) }),
          p.total ? ` · ${p.done} of ${p.total} steps` : ''),
        p.total ? bar(p.pct) : null),
      el('span', { className: 'chevron', ariaHidden: 'true' })));
}

const group = (title, items) => items.length ? section(title, el('ul', { className: 'cells' }, items.map(goalRow))) : null;

function welcome() {
  const steps = [['Add a Goal', 'Name something you want to achieve.'], ['Break It Into Steps', 'Open the goal and list small actions.'], ['Tick It Off', 'Tap the circle when you are done.']];
  return el('div', { className: 'welcome' },
    el('h2', { textContent: 'Welcome to Horizon' }),
    el('p', { textContent: 'A calm place for your goals and notes. Here is how it works:' }),
    el('ol', {}, steps.map(([title, text]) => el('li', {}, el('b', { textContent: title }), el('span', { textContent: text })))),
    button('Create My First Goal', composeGoal, 'btn solid'));
}

const getFolder = id => state.folders.find(f => f.id === id);

function askName(current) {
  const name = prompt(current ? 'Rename folder' : 'Name your new folder', current || '');
  return name && name.trim().slice(0, 60);
}

function createFolder() {
  const name = askName();
  if (!name) return null;
  const folder = { id: uid(), name };
  state.folders.push(folder);
  save();
  return folder;
}

// Rows are reordered by moving the neighbours, so the dragged row never leaves the page.
function sortable(list, onsort) {
  const commit = () => onsort([...list.children].map(li => li.dataset.id));
  const step = (li, up) => {
    const other = up ? li.previousElementSibling : li.nextElementSibling;
    if (other) list.insertBefore(other, up ? li.nextSibling : li);
    return !!other;
  };
  for (const li of list.children) {
    const grip = button('', null, 'grip');
    grip.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14"/></svg>';
    grip.ariaLabel = `Reorder ${li.dataset.name}. Drag, or use the up and down arrow keys.`;
    grip.onkeydown = e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      if (step(li, e.key === 'ArrowUp')) commit();
    };
    grip.onpointerdown = start => {
      if (start.button || !start.isPrimary) return;
      start.preventDefault();
      li.classList.add('lifted');
      const middle = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      const move = e => {
        if (e.pointerId !== start.pointerId) return;
        while (li.previousElementSibling && e.clientY < middle(li.previousElementSibling)) step(li, true);
        while (li.nextElementSibling && e.clientY > middle(li.nextElementSibling)) step(li, false);
        const main = $('main'), box = main.getBoundingClientRect();
        if (e.clientY < box.top + 40) main.scrollTop -= 12;
        else if (e.clientY > box.bottom - 110) main.scrollTop += 12;
      };
      const stop = e => {
        if (e.pointerId !== start.pointerId) return;
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', stop);
        removeEventListener('pointercancel', stop);
        li.classList.remove('lifted');
        commit();
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', stop);
      addEventListener('pointercancel', stop);
    };
    li.append(grip);
  }
  return list;
}

function foldersSection() {
  const open = goals().filter(n => !n.done);
  const list = el('ul', { className: 'cells' }, state.folders.map(f => {
    const li = el('li', { className: 'row folder' }, el('button', { type: 'button', className: 'open', onclick: () => go({ view: 'folder', id: f.id }) },
      el('span', { className: 'grow' }, el('b', { textContent: f.name })),
      el('span', { className: 'tally', textContent: open.filter(n => n.folder === f.id).length }),
      el('span', { className: 'chevron', ariaHidden: 'true' })));
    Object.assign(li.dataset, { id: f.id, name: f.name });
    return li;
  }));
  if (state.folders.length > 1) sortable(list, ids => { state.folders = ids.map(getFolder); save(); });
  return section('Folders', state.folders.length ? list : null,
    cells(button('New Folder', () => { if (createFolder()) render(true); }, 'cell action')));
}

function folderView(id) {
  const folder = getFolder(id);
  const inside = goals().filter(n => n.folder === id);
  const open = inside.filter(n => !n.done).sort((a, b) => a.order - b.order || a.created - b.created);
  const achieved = inside.filter(n => n.done).sort((a, b) => b.updated - a.updated);
  const list = el('ul', { className: 'cells' }, open.map(n => {
    const li = goalRow(n);
    Object.assign(li.dataset, { id: n.id, name: n.title || 'Untitled' });
    return li;
  }));
  if (open.length > 1) sortable(list, ids => { ids.forEach((goalId, i) => get(goalId).order = i + 1); save(); });
  const others = goals().filter(n => !n.done && n.folder !== id).sort(byDeadline);
  const picker = el('select', { className: 'cell action', ariaLabel: 'Add an existing goal', onchange: () => {
    Object.assign(get(picker.value), { folder: id, order: Date.now(), updated: Date.now() });
    save();
    render(true);
  } }, el('option', { value: '', textContent: 'Add Existing Goal…', disabled: true, selected: true }), others.map(n => el('option', { value: n.id, textContent: n.title || 'Untitled' })));
  return [
    topbar(iconButton('back', 'All goals', () => back('goals')), iconButton('plus', 'New goal', composeGoal)),
    heading(folder.name, open.length > 1 ? 'Drag the handles to set your own order.' : 'Your goals in this folder.'),
    open.length ? section('', list) : emptyState('No Goals Here', 'Tap + to create one, or add an existing goal below.'),
    group('Achieved', achieved),
    others.length ? section('', cells(picker)) : null,
    section('', cells(
      button('Rename Folder', () => { const name = askName(folder.name); if (name) { folder.name = name; save(); render(true); } }, 'cell action'),
      button('Delete Folder', () => {
        if (!confirm(`Delete the folder “${folder.name}”? Your goals will not be deleted.`)) return;
        state.folders = state.folders.filter(f => f.id !== id);
        for (const n of state.notes) if (n.folder === id) n.folder = '';
        save();
        back('goals');
      }, 'cell action danger')))
  ];
}

function folderRow(id, commit) {
  const picker = el('select', { className: 'picker' });
  const draw = () => {
    const current = getFolder(get(id).folder) ? get(id).folder : '';
    picker.replaceChildren(el('option', { value: '', textContent: 'None' }), ...state.folders.map(f => el('option', { value: f.id, textContent: f.name })), el('option', { value: '+', textContent: 'New Folder…' }));
    picker.value = current;
  };
  picker.onchange = () => {
    const folder = picker.value === '+' ? createFolder() : getFolder(picker.value);
    if (folder || picker.value === '') {
      Object.assign(get(id), { folder: folder ? folder.id : '', order: Date.now() });
      commit();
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
    tabs.replaceChildren(segmented('Show', [['active', `To Do (${open.length})`], ['done', `Achieved (${every.length - open.length})`]], goalTab, v => { goalTab = v; draw(); tabs.querySelector('[aria-pressed=true]').focus(); }));
    const all = (goalTab === 'done' ? every.filter(n => n.done).sort((a, b) => b.updated - a.updated) : open.sort(byDeadline)).filter(matches);
    let parts;
    if (!every.length) parts = [welcome()];
    else if (!all.length) parts = [query ? emptyState('No Results', 'Try a different word.') : goalTab === 'done' ? emptyState('Nothing Achieved Yet', 'Goals you tick off will appear here.') : emptyState('All Done', 'Ready for the next one?', button('New Goal', composeGoal, 'btn solid'))];
    else if (query || goalTab === 'done') parts = [group(query ? 'Results' : 'Achieved', all)];
    else {
      const rest = all.filter(n => !n.focus);
      const days = n => n.deadline ? daysLeft(n.deadline) : null;
      parts = [
        group('Pinned', all.filter(n => n.focus)),
        group('Overdue', rest.filter(n => n.deadline && days(n) < 0)),
        group('Due This Week', rest.filter(n => n.deadline && days(n) >= 0 && days(n) <= 7)),
        group('Later', rest.filter(n => n.deadline && days(n) > 7)),
        group('No Due Date', rest.filter(n => !n.deadline))
      ];
    }
    if (goalTab === 'active' && !query && (every.length || state.folders.length)) parts.push(foldersSection());
    content.replaceChildren(...parts.filter(Boolean));
  };
  draw();
  return [
    goals().length ? addBar('New goal', composeGoal) : null,
    heading('Goals', 'The things you want to achieve.'),
    goals().length ? el('div', { className: 'toolbar' }, tabs, searchBox('Search goals', draw)) : null,
    content
  ];
}

function notesView() {
  const content = el('div');
  const any = live().some(n => n.kind === 'note');
  const draw = () => {
    const all = live().filter(n => n.kind === 'note').filter(matches).sort((a, b) => b.updated - a.updated);
    const rows = all.map(n => el('li', { className: 'row note' }, el('button', { type: 'button', className: 'open', onclick: () => openItem(n.id) },
      el('span', { className: 'grow' },
        el('b', { textContent: n.title || 'Untitled' }),
        el('small', { textContent: [new Date(n.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), n.body.trim()].filter(Boolean).join('  ') })),
      el('span', { className: 'chevron', ariaHidden: 'true' }))));
    content.replaceChildren(all.length ? section('', el('ul', { className: 'cells' }, rows))
      : query ? emptyState('No Results', 'Try a different word.') : emptyState('No Notes Yet', 'Write down ideas, lists or anything you want to remember.', button('Write My First Note', newNote, 'btn solid')));
  };
  draw();
  return [any ? addBar('New note', newNote) : null, heading('Notes', 'Ideas and things to remember.'), any ? el('div', { className: 'toolbar' }, searchBox('Search notes', draw)) : null, content];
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
  const commit = () => {
    const item = get(id);
    item.updated = Date.now();
    save();
    saved.textContent = 'Saved';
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
    const drawSteps = () => {
      const g = get(id);
      steps.replaceChildren(...g.steps.map((s, i) => {
        const box = el('input', { type: 'checkbox', checked: s.done, ariaLabel: 'Step done', onchange: () => { get(id).steps[i].done = box.checked; commit(); drawSteps(); steps.children[i].firstChild.focus(); } });
        const text = el('input', { type: 'text', value: s.text, ariaLabel: 'Step', oninput: () => { get(id).steps[i].text = text.value; commit(); }, onkeydown: e => { if (e.key === 'Enter') stepInput.focus(); } });
        return el('li', { className: s.done ? 'done' : '' }, box, text, Object.assign(button('✕', () => { get(id).steps.splice(i, 1); commit(); drawSteps(); }, 'btn ghost'), { ariaLabel: 'Remove step', title: 'Remove step' }));
      }));
      const p = progress(g);
      summary.textContent = p.total ? `${p.done} of ${p.total} done` : 'Break your goal into small actions.';
      track.replaceChildren(p.total ? bar(p.pct) : '');
    };
    const stepInput = el('input', { placeholder: 'Add a Step', ariaLabel: 'New step', enterKeyHint: 'done' });
    const addStep = el('form', { className: 'cell add', onsubmit: e => {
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
      section('Schedule', cells(dateCells(n.deadline, v => { get(id).deadline = v; commit(); drawStatus(); }), n.done ? null : switchRow('Pin to Top', !!n.focus, on => { setFocus(get(id), on); commit(); }))),
      section('Notes', cells(body)),
      section('', cells(folderRow(id, commit))));
  }
  if (!n.deleted) parts.push(section('', cells(
    button('Share', () => share(get(id)), 'cell action'),
    goal ? button('Add to Calendar', () => calendar(get(id)), 'cell action') : null,
    button('Move to Trash', () => trash(id), 'cell action danger'))));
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
  toast('Moved to trash.', 'Undo', () => { const x = get(id); x.deleted = 0; x.focus = focus; save(); render(true); });
}

function settingsView() {
  const trashed = state.notes.filter(n => n.deleted).sort((a, b) => b.deleted - a.deleted);
  const footnote = textContent => el('p', { className: 'footnote', textContent });
  const keys = section('Keyboard Shortcuts', cells(el('p', { className: 'cell', textContent: 'G new goal · N new note · / search · Esc back' })));
  keys.classList.add('keys');
  return [
    heading('Settings', 'Appearance, backups and deleted items.'),
    section('Appearance', cells(el('div', { className: 'cell' }, segmented('Appearance', [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']], state.prefs.theme, v => { state.prefs.theme = v; save(); applyTheme(); })))),
    section('Backup', cells(button('Save Backup', exportAll, 'cell action'), button('Restore From Backup', () => $('importFile').click(), 'cell action')),
      footnote('Your goals and notes are stored only on this device. Save a backup file now and then.')),
    section('Trash', trashed.length ? el('ul', { className: 'cells' }, trashed.map(n => el('li', { className: 'row trashed' },
      el('span', { className: 'grow' }, el('b', { textContent: n.title || 'Untitled' }), el('small', { textContent: n.kind === 'goal' ? 'Goal' : 'Note' })),
      button('Restore', () => { get(n.id).deleted = 0; save(); render(true); }, 'btn plain'),
      button('Delete', () => { if (!confirm(`Delete “${n.title || 'Untitled'}” forever?`)) return; state.notes = state.notes.filter(x => x.id !== n.id); save(); render(true); }, 'btn plain danger'))))
      : footnote('The trash is empty.')),
    keys
  ];
}

function render(keepScroll) {
  const route = history.state;
  state.notes = state.notes.filter(n => !isEmpty(n) || n.id === route.id);
  let view = route.view;
  if (view === 'item' && !get(route.id)) view = 'notes';
  if (view === 'folder' && !getFolder(route.id)) view = 'goals';
  const views = { goals: goalsView, notes: notesView, settings: settingsView, item: () => itemView(route.id), folder: () => folderView(route.id) };
  const tab = view === 'item' ? get(route.id).kind + 's' : view === 'folder' ? 'goals' : view;
  for (const b of document.querySelectorAll('[data-go]')) b.setAttribute('aria-current', b.dataset.go === tab ? 'page' : 'false');
  const top = $('main').scrollTop;
  const parts = views[view]().filter(Boolean);
  const isBar = p => p.classList && p.classList.contains('topbar');
  $('bar').replaceChildren(...parts.filter(isBar));
  $('page').replaceChildren(...parts.filter(p => !isBar(p)));
  $('page').className = view;
  for (const t of $('page').querySelectorAll('textarea')) autosize(t);
  $('main').scrollTop = keepScroll === true ? top : 0;
  placePill();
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

function exportAll() {
  download(`horizon-backup-${iso(new Date())}.json`, JSON.stringify({ notes: state.notes.filter(n => !isEmpty(n)), folders: state.folders }, null, 2), 'application/json');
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
$('composer').onclick = e => { if (e.target === $('composer')) $('composer').close(); };
addEventListener('popstate', () => { query = ''; if ($('composer').open) $('composer').close(); render(); });
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || $('composer').open) return;
  if (e.key === 'Escape') {
    if (history.state.view === 'item' || history.state.view === 'folder') back('goals');
    return;
  }
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const run = { g: composeGoal, n: newNote, '/': () => $('search') && $('search').focus() }[e.key.toLowerCase()];
  if (run) { e.preventDefault(); run(); }
});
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
