const calm = matchMedia('(prefers-reduced-motion:reduce)');
const still = () => calm.matches || !state.prefs.float;
const hits = new Map();
const fractures = new Map();
let audio = null;
let bodies = [];
let frame = 0;
let topZ = 1;

function feedback(strength) {
  if (navigator.vibrate) navigator.vibrate(strength === 3 ? [40, 30, 90] : 15 * strength);
  if (!state.prefs.sound) return;
  try {
    audio = audio || new AudioContext();
    audio.resume();
    const length = Math.floor(audio.sampleRate * (strength === 3 ? .4 : .07));
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3 * (Math.random() > .97 ? 2 : .6);
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    source.buffer = buffer;
    filter.type = 'highpass';
    filter.frequency.value = strength === 3 ? 1800 : 3000;
    gain.gain.value = .12 * strength;
    source.connect(filter).connect(gain).connect(audio.destination);
    source.start();
  } catch (e) {}
}

function fracture(w, h, x, y) {
  const turn = Math.random() * Math.PI * 2;
  const rays = Array.from({ length: 11 }, (_, i) => {
    const angle = turn + (i + (Math.random() - .5) * .6) / 11 * Math.PI * 2;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const reach = Math.min(dx > 0 ? (w - x) / dx : dx < 0 ? -x / dx : Infinity, dy > 0 ? (h - y) / dy : dy < 0 ? -y / dy : Infinity);
    const at = d => {
      const bend = angle + (Math.random() - .5) * .22;
      return [Math.min(w, Math.max(0, x + Math.cos(bend) * d)), Math.min(h, Math.max(0, y + Math.sin(bend) * d))];
    };
    const near = Math.min(reach * .5, 13 + Math.random() * 9);
    const far = Math.max(near, Math.min(reach * .85, 34 + Math.random() * 22));
    const end = [x + dx * reach, y + dy * reach];
    return { points: [[x, y], at(near), at(far), end], angle: Math.atan2(end[1] - y, end[0] - x) };
  });
  const corners = [[0, 0], [w, 0], [w, h], [0, h]];
  const full = Math.PI * 2;
  const shards = [];
  rays.forEach((ray, i) => {
    const next = rays[(i + 1) % rays.length];
    const span = (next.angle - ray.angle + full) % full;
    const between = corners.map(c => ({ c, turn: (Math.atan2(c[1] - y, c[0] - x) - ray.angle + full * 2) % full }))
      .filter(o => o.turn < span).sort((a, b) => a.turn - b.turn).map(o => o.c);
    const [o, a, b, c] = ray.points;
    const [, d, e, f] = next.points;
    shards.push([o, a, d], [a, b, e, d], [b, c, ...between, f, e]);
  });
  return { rays, shards };
}

function crackLines(tile, shape, level) {
  const NS = 'http://www.w3.org/2000/svg';
  let svg = tile.querySelector('svg');
  if (!svg) {
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${tile.offsetWidth} ${tile.offsetHeight}`);
    tile.append(svg);
  }
  const add = (points, kind, fresh) => {
    const d = 'M' + points.map(p => p.map(v => v.toFixed(1)).join(' ')).join(' L');
    for (const [tone, shift] of [['glint', 1], ['edge', 0]]) {
      const path = document.createElementNS(NS, kind);
      path.setAttribute('d', d + (kind === 'path' && points.fill ? ' Z' : ''));
      path.setAttribute('class', tone);
      path.setAttribute('transform', `translate(${shift} ${shift})`);
      svg.append(path);
      if (fresh && !calm.matches) {
        const length = path.getTotalLength();
        path.animate([{ strokeDasharray: `${length} ${length}`, strokeDashoffset: length }, { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 }], { duration: 160, easing: 'ease-out' });
      }
    }
  };
  svg.replaceChildren();
  const { rays } = shape;
  rays.forEach((ray, i) => {
    add(level > 1 ? ray.points : ray.points.slice(0, i % 2 ? 2 : 3), 'path', true);
    const next = rays[(i + 1) % rays.length];
    add([ray.points[1], next.points[1]], 'path', true);
    if (level > 1 && i % 3 !== 2) add([ray.points[2], next.points[2]], 'path', true);
  });
}

function shatter(body, x, y) {
  if (calm.matches) return;
  const tile = body.tile;
  const w = tile.offsetWidth, h = tile.offsetHeight;
  const c = Math.cos(body.a), s = Math.sin(body.a);
  for (const points of fractures.get(body.note.id).shards) {
    const shard = tile.cloneNode(true);
    shard.className = `tile shard ${body.note.kind}`;
    shard.tabIndex = -1;
    shard.style.clipPath = `polygon(${points.map(p => `${p[0]}px ${p[1]}px`).join(',')})`;
    tile.parentNode.append(shard);
    const mx = points.reduce((sum, p) => sum + p[0], 0) / points.length - x;
    const my = points.reduce((sum, p) => sum + p[1], 0) / points.length - y;
    const push = .5 + Math.random() * .7;
    const dx = (mx * c - my * s) * push, dy = (mx * s + my * c) * push;
    const spin = (Math.random() - .5) * 2;
    const base = `translate(${body.x - w / 2}px,${body.y - h / 2}px)`;
    shard.animate([0, .25, .6, 1].map(t => ({
      offset: t,
      opacity: 1 - t * t,
      transform: `${base} translate(${body.vx * t * .4 + dx * Math.sqrt(t)}px,${body.vy * t * .4 + dy * Math.sqrt(t) + 260 * t * t}px) rotate(${body.a + spin * t}rad)`
    })), { duration: 900 + Math.random() * 300, fill: 'forwards' }).onfinish = () => shard.remove();
  }
}

function hit(body, x, y) {
  const { tile, note: n } = body;
  const w = tile.offsetWidth, h = tile.offsetHeight;
  const level = (hits.get(n.id) || 0) + 1;
  hits.set(n.id, level);
  if (!fractures.has(n.id)) fractures.set(n.id, fracture(w, h, x, y));
  feedback(level);
  if (level < 3) {
    crackLines(tile, fractures.get(n.id), level);
    body.va += (x - w / 2) / w * .7;
    body.vy += 18;
    return;
  }
  const focus = n.focus;
  shatter(body, x, y);
  hits.delete(n.id);
  fractures.delete(n.id);
  bodies = bodies.filter(b => b !== body);
  tile.remove();
  n.done = true;
  n.focus = 0;
  save();
  if (!bodies.length) emptyMap('All cleared.');
  toast(`Achieved: ${n.title || 'Untitled'}`, 'Undo', () => {
    n.done = false;
    n.focus = focus;
    save();
    renderMap();
    render();
  });
}

function emptyMap(text) {
  $('tiles').append(el('p', { className: 'empty', textContent: text }));
}

const corners = b => {
  const c = Math.cos(b.a), s = Math.sin(b.a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [b.x + i * b.hw * c - j * b.hh * s, b.y + i * b.hw * s + j * b.hh * c]);
};

const inside = (p, b) => {
  const c = Math.cos(b.a), s = Math.sin(b.a), dx = p[0] - b.x, dy = p[1] - b.y;
  return Math.abs(dx * c + dy * s) <= b.hw && Math.abs(dy * c - dx * s) <= b.hh;
};

function overlap(a, b) {
  const pa = corners(a), pb = corners(b);
  let depth = Infinity, nx = 0, ny = 0;
  for (const angle of [a.a, a.a + Math.PI / 2, b.a, b.a + Math.PI / 2]) {
    const x = Math.cos(angle), y = Math.sin(angle);
    const u = pa.map(p => p[0] * x + p[1] * y), v = pb.map(p => p[0] * x + p[1] * y);
    const d = Math.min(Math.max(...u), Math.max(...v)) - Math.max(Math.min(...u), Math.min(...v));
    if (d <= 0) return null;
    if (d < depth) { depth = d; nx = x; ny = y; }
  }
  if ((b.x - a.x) * nx + (b.y - a.y) * ny < 0) { nx = -nx; ny = -ny; }
  const points = [...pa.filter(p => inside(p, b)), ...pb.filter(p => inside(p, a))];
  if (!points.length) points.push([(a.x + b.x) / 2, (a.y + b.y) / 2]);
  return { depth, nx, ny, px: points.reduce((s, p) => s + p[0], 0) / points.length, py: points.reduce((s, p) => s + p[1], 0) / points.length };
}

const wall = { x: 0, y: 0, vx: 0, vy: 0, va: 0, held: true };

function collide(a, b, { depth, nx, ny, px, py }) {
  const ma = a.held ? 0 : a.im, mb = b.held ? 0 : b.im, ia = a.held ? 0 : a.ii, ib = b.held ? 0 : b.ii;
  if (!ma && !mb) return;
  const rax = px - a.x, ray = py - a.y, rbx = px - b.x, rby = py - b.y;
  const vx = b.vx - b.va * rby - a.vx + a.va * ray;
  const vy = b.vy + b.va * rbx - a.vy - a.va * rax;
  const impulse = (tx, ty, size) => {
    if (!a.held) { a.vx -= size * tx * ma; a.vy -= size * ty * ma; a.va -= size * (rax * ty - ray * tx) * ia; }
    if (!b.held) { b.vx += size * tx * mb; b.vy += size * ty * mb; b.va += size * (rbx * ty - rby * tx) * ib; }
  };
  const weight = (tx, ty) => ma + mb + (rax * ty - ray * tx) ** 2 * ia + (rbx * ty - rby * tx) ** 2 * ib;
  const speed = vx * nx + vy * ny;
  if (speed < 0) {
    const j = -1.75 * speed / weight(nx, ny);
    impulse(nx, ny, j);
    const tx = -ny, ty = nx;
    impulse(tx, ty, Math.max(-j * .15, Math.min(j * .15, -(vx * tx + vy * ty) / weight(tx, ty))));
  }
  const fix = Math.max(0, depth - .5) * .5 / (ma + mb);
  if (!a.held) { a.x -= nx * fix * ma; a.y -= ny * fix * ma; }
  if (!b.held) { b.x += nx * fix * mb; b.y += ny * fix * mb; }
}

function bounds(body, width, height) {
  for (const [nx, ny, limit] of [[1, 0, 0], [-1, 0, -width], [0, 1, 0], [0, -1, -height]]) {
    const out = corners(body).map(p => ({ p, d: limit - (p[0] * nx + p[1] * ny) })).filter(o => o.d > 0);
    if (!out.length) continue;
    const depth = Math.max(...out.map(o => o.d));
    collide(wall, body, { depth: 0, nx, ny, px: out.reduce((s, o) => s + o.p[0], 0) / out.length, py: out.reduce((s, o) => s + o.p[1], 0) / out.length });
    body.x += nx * depth;
    body.y += ny * depth;
  }
}

function simulate(dt, time) {
  const board = $('tiles');
  const width = board.clientWidth, height = board.clientHeight;
  for (const b of bodies) {
    if (b.held) continue;
    const drag = Math.exp(-dt * (Math.hypot(b.vx, b.vy) > 14 ? .9 : .15));
    b.vx *= drag;
    b.vy *= drag;
    if (!still()) {
      b.vx += Math.sin(time * .41 + b.phase) * 5 * dt;
      b.vy += Math.cos(time * .33 + b.phase * 2) * 5 * dt;
    }
    b.a = Math.atan2(Math.sin(b.a), Math.cos(b.a));
    b.va += ((still() ? 0 : Math.sin(time * .5 + b.phase) * .035) - b.a) * .9 * dt;
    b.va *= Math.exp(-dt * .8);
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.a += b.va * dt;
  }
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], b = bodies[j];
      if (Math.hypot(b.x - a.x, b.y - a.y) > a.radius + b.radius) continue;
      const touch = overlap(a, b);
      if (touch) collide(a, b, touch);
    }
  }
  for (const b of bodies) if (!b.held) bounds(b, width, height);
}

function paint() {
  for (const b of bodies) b.tile.style.transform = `translate3d(${b.x - b.hw}px,${b.y - b.hh}px,0) rotate(${b.a}rad)`;
}

function run() {
  cancelAnimationFrame(frame);
  let last = performance.now();
  const tick = now => {
    const dt = Math.min(.032, Math.max(0, (now - last) / 1000));
    last = now;
    for (let i = 0; i < 3; i++) simulate(dt / 3, now / 1000);
    paint();
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

function keepSpots() {
  const width = $('tiles').clientWidth;
  if (!bodies.length || !width) return;
  for (const b of bodies) b.note.pos = { x: b.x / width, y: b.y, z: Number(b.tile.style.zIndex) || 0 };
  save();
}

function playable(body) {
  const { tile, note: n } = body;
  let drag = null;
  let hold = 0;
  const release = () => { clearTimeout(hold); drag = null; body.held = false; tile.classList.remove('lifted'); };
  tile.onpointerdown = e => {
    if (e.button || drag) return;
    tile.setPointerCapture(e.pointerId);
    const caught = Math.hypot(body.vx, body.vy) > 90;
    body.held = true;
    body.vx = body.vy = body.va = 0;
    const board = $('tiles').getBoundingClientRect();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: body.x - (e.clientX - board.left), oy: body.y - (e.clientY - board.top), moved: caught, trail: [[e.clientX, e.clientY, e.timeStamp]] };
    hold = setTimeout(() => {
      if (drag && !drag.moved) { release(); openFromMap(n.id); }
    }, 550);
  };
  tile.onpointermove = e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 8) return;
    drag.moved = true;
    clearTimeout(hold);
    if (!tile.classList.contains('lifted')) {
      tile.style.zIndex = ++topZ;
      tile.classList.add('lifted');
    }
    const board = $('tiles').getBoundingClientRect();
    const prev = drag.trail[drag.trail.length - 1];
    const time = Math.max(8, e.timeStamp - prev[2]) / 1000;
    body.vx = Math.max(-1600, Math.min(1600, (e.clientX - prev[0]) / time));
    body.vy = Math.max(-1600, Math.min(1600, (e.clientY - prev[1]) / time));
    body.x = e.clientX - board.left + drag.ox;
    body.y = e.clientY - board.top + drag.oy;
    drag.trail.push([e.clientX, e.clientY, e.timeStamp]);
    if (drag.trail.length > 5) drag.trail.shift();
  };
  tile.onpointerup = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const { moved, trail, ox, oy } = drag;
    release();
    if (!moved) {
      const board = $('tiles').getBoundingClientRect();
      const dx = e.clientX - board.left - body.x, dy = e.clientY - board.top - body.y;
      const c = Math.cos(body.a), s = Math.sin(body.a);
      return hit(body, Math.min(body.hw * 2, Math.max(0, dx * c + dy * s + body.hw)), Math.min(body.hh * 2, Math.max(0, dy * c - dx * s + body.hh)));
    }
    const first = trail[0];
    const time = (e.timeStamp - first[2]) / 1000;
    body.vx = body.vy = 0;
    if (time > 0 && time < .2) {
      body.vx = Math.max(-1600, Math.min(1600, (e.clientX - first[0]) / time));
      body.vy = Math.max(-1600, Math.min(1600, (e.clientY - first[1]) / time));
      body.va = Math.max(-5, Math.min(5, (-ox * -body.vy + -oy * body.vx) * -1 / (body.hw * body.hw + body.hh * body.hh)));
    }
    keepSpots();
  };
  tile.onpointercancel = release;
  tile.oncontextmenu = e => e.preventDefault();
  tile.onclick = e => { if (e.detail === 0) openFromMap(n.id); };
}

function renderMap() {
  if ($('map').hidden) return;
  cancelAnimationFrame(frame);
  const notes = live().filter(n => n.kind === 'goal' && !n.done).sort((a, b) => b.weight - a.weight || byDeadline(a, b));
  const board = $('tiles');
  bodies = [];
  hits.clear();
  fractures.clear();
  board.replaceChildren();
  board.style.height = '';
  if (!notes.length) return emptyMap('Nothing here yet.');
  const tiles = notes.map(n => {
    const c = countdown(n);
    const tile = el('button', { className: 'tile ' + n.kind },
      el('span', { textContent: n.title || 'Untitled' }),
      el('small', { textContent: n.deadline ? `${c.num} ${c.label} · ${pretty(n.deadline)}` : 'someday' }));
    tile.style.setProperty('--w', n.weight);
    board.append(tile);
    return tile;
  });
  const width = board.clientWidth;
  const rows = [];
  for (const tile of tiles) {
    let row = rows[rows.length - 1];
    if (!row || row.width + 16 + tile.offsetWidth > width - 24) rows.push(row = { items: [], width: -16, height: 0 });
    row.items.push(tile);
    row.width += tile.offsetWidth + 16;
    row.height = Math.max(row.height, tile.offsetHeight);
  }
  const packed = rows.reduce((sum, r) => sum + r.height + 24, 0);
  const lowest = Math.max(0, ...notes.map((n, i) => n.pos ? n.pos.y + tiles[i].offsetHeight / 2 : 0));
  const height = Math.max($('mapScroll').clientHeight, packed + 40, lowest);
  board.style.height = height + 'px';
  const spots = [];
  let y = Math.max(20, (height - packed) / 2);
  for (const row of rows) {
    let x = (width - row.width) / 2;
    for (const tile of row.items) {
      spots.push([x + tile.offsetWidth / 2, y + row.height / 2]);
      x += tile.offsetWidth + 16;
    }
    y += row.height + 24;
  }
  const order = notes.map((n, i) => i).sort((a, b) => (notes[a].pos ? notes[a].pos.z : 0) - (notes[b].pos ? notes[b].pos.z : 0));
  topZ = 1;
  for (const i of order) tiles[i].style.zIndex = ++topZ;
  bodies = tiles.map((tile, i) => {
    const pos = notes[i].pos;
    const hw = tile.offsetWidth / 2, hh = tile.offsetHeight / 2, mass = hw * hh * 4 / 10000;
    const body = { tile, note: notes[i], hw, hh, radius: Math.hypot(hw, hh), x: pos ? pos.x * width : spots[i][0], y: pos ? pos.y : spots[i][1], a: 0, vx: 0, vy: 0, va: 0, im: 1 / mass, ii: 3 / (mass * (hw * hw + hh * hh)), phase: i * 2.4, held: false };
    playable(body);
    return body;
  });
  paint();
  run();
}

function tidy() {
  bodies = [];
  for (const n of state.notes) n.pos = null;
  save();
  renderMap();
  feedback(1);
}

function showMap() {
  $('map').hidden = false;
  $('app').inert = true;
  renderMap();
  const hint = $('mapHint');
  hint.getAnimations().forEach(x => x.cancel());
  hint.animate([{ opacity: 1 }, { opacity: 1, offset: .8 }, { opacity: 0 }], { duration: 5000, fill: 'forwards' });
}

function hideMap() {
  if ($('map').hidden) return;
  keepSpots();
  cancelAnimationFrame(frame);
  bodies = [];
  $('map').hidden = true;
  $('app').inert = false;
}

function openFromMap(id) {
  history.replaceState({ view: 'item', id, depth: history.state.depth }, '');
  render();
}
