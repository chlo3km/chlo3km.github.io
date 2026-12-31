/* Edit mode. Visitors never load this file.
   Drafts live in this browser until you press Publish. */
(async function () {
  'use strict';
  const S = window.Site, el = S.el;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clone = v => JSON.parse(JSON.stringify(v));
  const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  const base = location.pathname.replace(/[^/]*$/, '');
  const MULTILINE = /^(home\.(heading|bio)|about\.(statement|body)|resume\.sections\.\d+\.entries\.\d+\.text|projects\.\d+\.(description|blocks\.\d+\.(text|caption)))$/;

  /* ---------- draft storage ---------- */
  let db = null;
  try {
    db = await new Promise((ok, no) => {
      const r = indexedDB.open('portfolio ' + base, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('images'); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  } catch (e) { /* carry on without autosave */ }
  const tx = (store, mode, fn) => new Promise((ok, no) => {
    if (!db) return no(new Error('no storage'));
    const t = db.transaction(store, mode), q = fn(t.objectStore(store));
    t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error);
  });

  async function published() {
    if (location.protocol.startsWith('http')) {
      try {
        const r = await fetch('content.js', { cache: 'no-store' });
        if (r.ok) return S.normalize(parse(await r.text()));
      } catch (e) { /* fall through */ }
    }
    return S.normalize(clone(window.SITE_CONTENT));
  }
  function parse(text) {
    const at = text.indexOf('{', text.indexOf('SITE_CONTENT'));
    return JSON.parse(text.slice(at, text.lastIndexOf('}') + 1));
  }
  const print = c => '// Everything on the site lives in this file. Edit mode writes it for you.\nwindow.SITE_CONTENT = ' + JSON.stringify(c, null, 2) + ';\n';

  let C, dirty = false, baseStamp = 0, saveFailed = false;
  const pictures = new Map();       // image address -> { blob, url }
  const live = await published();
  const stored = await tx('kv', 'readonly', s => s.get('draft')).catch(() => null);
  if (stored && (stored.dirty || (stored.content.updatedAt || 0) > (live.updatedAt || 0))) {
    C = S.normalize(stored.content); dirty = stored.dirty; baseStamp = stored.baseStamp || 0;
  } else { C = live; baseStamp = live.updatedAt || 0; }
  {
    const keys = await tx('images', 'readonly', s => s.getAllKeys()).catch(() => []);
    const text = JSON.stringify(C);
    for (const k of keys) {
      if (!text.includes(JSON.stringify(k))) { tx('images', 'readwrite', s => s.delete(k)).catch(() => {}); continue; }
      const blob = await tx('images', 'readonly', s => s.get(k));
      pictures.set(k, { blob, url: URL.createObjectURL(blob) });
    }
  }
  S.resolve = src => pictures.has(src) ? pictures.get(src).url : src;

  let timer = 0;
  async function save() {
    clearTimeout(timer); timer = 0;
    try { await tx('kv', 'readwrite', s => s.put({ content: C, dirty, baseStamp }, 'draft')); saveFailed = false; }
    catch (e) { saveFailed = true; }
    status();
  }
  function touched() { dirty = true; clearTimeout(timer); timer = setTimeout(save, 250); status(); }

  /* ---------- changes and undo ---------- */
  const past = [];
  const remember = snap => { past.push(snap || JSON.stringify(C)); if (past.length > 60) past.shift(); };
  function change(fn) { remember(); fn(); touched(); draw(); }
  function undo() {
    if (!past.length) return;
    C = JSON.parse(past.pop()); touched(); draw();
  }
  function setPath(path, v) {
    const keys = path.split('.'), last = keys.pop();
    keys.reduce((o, k) => o[k], C)[last] = v;
  }

  /* ---------- pictures ---------- */
  function pick(many, accept = 'image/*') {
    return new Promise(ok => {
      const i = el('input', { type: 'file', accept, multiple: !!many });
      i.addEventListener('change', () => ok([...i.files])); i.click();
    });
  }
  async function ingest(file) {
    let blob = file, w, h;
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) throw new Error(`Couldn't open ${file.name}. Save it as a JPG or PNG and try again.`);
    w = bmp.width; h = bmp.height;
    if (file.type !== 'image/gif') {     // shrink big photos, leave animations alone
      const k = Math.min(1, 2200 / Math.max(w, h));
      const cv = el('canvas', { width: w = Math.round(w * k), height: h = Math.round(h * k) });
      const g = cv.getContext('2d'); g.drawImage(bmp, 0, 0, w, h);
      const make = (t, q) => new Promise(r => cv.toBlob(r, t, q));
      let out = await make('image/webp', .86);
      if (!out || out.type !== 'image/webp') {
        g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
        out = await make('image/jpeg', .88);
      }
      blob = out;
    }
    const ext = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/gif': 'gif' }[blob.type];
    const name = file.name.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'image';
    const src = `images/${name}-${uid()}.${ext}`;
    pictures.set(src, { blob, url: URL.createObjectURL(blob) });
    await tx('images', 'readwrite', s => s.put(blob, src)).catch(() => { saveFailed = true; });
    return { src, alt: '', w, h };
  }
  async function ingestPdf(file) {
    if (/\.(pptx?|key|odp)$/i.test(file.name)) throw new Error(`Save ${file.name} as a PDF first, then add the PDF.`);
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw new Error(`${file.name} isn't a PDF.`);
    if (file.size > 25e6) throw new Error(`${file.name} is over 25 MB. Export a smaller PDF, or use a Google Slides link.`);
    const name = file.name.replace(/\.[^.]*$/, '');
    const src = `files/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'presentation'}-${uid()}.pdf`;
    const blob = new Blob([file], { type: 'application/pdf' });
    pictures.set(src, { blob, url: URL.createObjectURL(blob) });
    await tx('images', 'readwrite', s => s.put(blob, src)).catch(() => { saveFailed = true; });
    return { src, name };
  }
  async function takeFiles(files, use) {
    const out = [];
    for (const f of files) {
      try { out.push(await ingest(f)); } catch (e) { toast(e.message); }
    }
    if (out.length) change(() => use(out));
  }
  function droppable(node, use, raw) {
    node.addEventListener('dragover', e => { e.preventDefault(); node.classList.add('drop'); });
    node.addEventListener('dragleave', () => node.classList.remove('drop'));
    node.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation(); node.classList.remove('drop');
      if (raw) { if (e.dataTransfer.files[0]) raw(e.dataTransfer.files[0]); } else takeFiles([...e.dataTransfer.files], use);
    });
  }
  // A picture dropped slightly off target should not replace the whole page
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => e.preventDefault());

  /* ---------- small interface pieces ---------- */
  const btn = (text, fn, cls = '', extra = {}) => el('button', { type: 'button', class: 'ed-b ' + cls, on: { click: fn }, ...extra }, text);
  function toast(text, action, fn) {
    $$('.ed-toast').forEach(t => t.remove());
    const t = el('div', { class: 'ed-toast', role: 'status' }, text, action ? btn(action, () => { t.remove(); fn(); }) : null);
    document.body.append(t); setTimeout(() => t.remove(), 7000);
  }
  function dialog(title, parts) {
    const form = el('form', { method: 'dialog' }, el('h2', {}, title), parts);
    const d = el('dialog', { class: 'ed-dialog', 'aria-label': title, on: { close: () => d.remove() } }, form);
    document.body.append(d); d.showModal(); return d;
  }
  function input(label, value, help, attrs = {}) {
    const i = el('input', { type: 'text', autocomplete: 'off', ...attrs }); i.value = value || '';
    return { node: el('label', {}, label, i, help ? el('small', {}, help) : null), get value() { return i.value.trim(); }, input: i };
  }
  function check(label, on) {
    const i = el('input', { type: 'checkbox' }); i.checked = !!on;
    return { node: el('label', { class: 'check' }, i, label), get value() { return i.checked; } };
  }

  /* ---------- toolbar ---------- */
  const says = el('div', { class: 'ed-status', role: 'status' });
  const undoB = btn('Undo', undo), prevB = btn('Preview', togglePreview);
  const setB = btn('Site settings', settings), pubB = btn('Publish', publish, 'main');
  document.body.append(el('div', { class: 'ed-bar', role: 'region', 'aria-label': 'Edit mode' },
    says, undoB, setB, prevB, btn('Exit', leave), pubB));
  let preview = sessionStorage.getItem('portfolio-preview') === '1';
  function status() {
    const text = saveFailed ? "This browser isn't saving your draft. Publish or download before you close it."
      : dirty ? (timer ? 'Saving draft' : 'Draft saved, not published') : 'No unpublished changes';
    says.replaceChildren(el('b', {}, preview ? 'Preview' : 'Editing'), el('i', {}, text));
    undoB.disabled = !past.length || preview; setB.disabled = preview; pubB.disabled = !dirty;
    prevB.textContent = preview ? 'Back to editing' : 'Preview';
  }
  function togglePreview() {
    preview = !preview; sessionStorage.setItem('portfolio-preview', preview ? '1' : '0');
    scrollTo({ top: 0, behavior: 'instant' }); draw();
  }
  async function leave() {
    await save(); sessionStorage.removeItem('portfolio-edit'); sessionStorage.removeItem('portfolio-preview');
    location.reload();
  }

  /* ---------- draw the page with controls on it ---------- */
  function draw() {
    const y = scrollY;
    S.content = C; S.editing = !preview;
    document.body.classList.toggle('ed', !preview);
    S.render();
    if (!preview) { decorate(); scrollTo({ top: y, behavior: 'instant' }); }
    status();
  }
  function readText(n) {              // textContent, with line breaks kept
    let out = '';
    for (const k of n.childNodes) {
      if (k.nodeType === 3) out += k.data;
      else if (k.nodeName === 'BR') out += '\n';
      else out += (/^(DIV|P)$/.test(k.nodeName) && out ? '\n' : '') + readText(k);
    }
    return out;
  }
  function decorate() {
    $$('[data-path]').forEach(n => {
      n.setAttribute('contenteditable', 'plaintext-only');
      if (!n.isContentEditable) n.setAttribute('contenteditable', 'true');   // older browsers
      n.setAttribute('role', 'textbox'); n.setAttribute('aria-label', n.dataset.hint); n.spellcheck = true;
      const path = n.dataset.path, multi = MULTILINE.test(path);
      if (multi) n.setAttribute('aria-multiline', 'true');
      let before = null;
      n.addEventListener('focus', () => { before = JSON.stringify(C); });
      n.addEventListener('keydown', e => { if (e.key === 'Enter' && !multi) { e.preventDefault(); n.blur(); } if (e.key === 'Escape') n.blur(); });
      n.addEventListener('paste', e => {
        e.preventDefault(); let t = e.clipboardData.getData('text/plain').replace(/\r/g, '');
        if (!multi) t = t.replace(/\s*\n\s*/g, ' ');
        document.execCommand('insertText', false, t);
      });
      n.addEventListener('input', () => {
        let t = readText(n).replace(/\u00a0/g, ' ');
        if (!t.trim()) { n.replaceChildren(); t = ''; }
        if (before) { remember(before); before = null; }
        setPath(path, multi ? t.replace(/\s+$/, '') : t.replace(/\n/g, ' ').trim()); touched();
      });
    });
    $$('[data-image]').forEach(n => {
      const [a, key] = n.dataset.image.split('.'), has = !!C[a][key];
      const use = ([im]) => { C[a][key] = im.src; };
      droppable(n, use);
      n.append(el('div', { class: 'ed-btns ed-over' },
        btn(has ? 'Change photo' : 'Add photo', async () => takeFiles(await pick(), use)),
        has ? btn('Describe', () => describe(C[a], key + 'Alt', C[a][key])) : null,
        has ? btn('Remove', () => change(() => { C[a][key] = ''; })) : null));
    });
    $$('[data-project]').forEach(n => projectControls(n, +n.dataset.project));
    if ($('[data-detail]')) detailControls($('[data-detail]'), +$('[data-detail]').dataset.detail);
    const add = (cls, parent) => el('button', { type: 'button', class: 'ed-add ' + cls, on: { click: () => addProject(parent) } }, 'Add project');
    if ($('.tiles')) $('.tiles').append(el('li', {}, add('')));
    if ($('.project-list')) $('.project-list').append(add('wide', S.folder()));
    if (S.folder()) $('.project-list').before(el('p', { class: 'ed-hint ed-center' }, S.inside(S.folder()).length
      ? 'This is the projects page inside this project. Each one here has its own detail page.'
      : 'This is a new projects page inside this project. Add your first one below. Until you do, visitors still see the single project.'));
    if (S.page === 'resume') resumeControls();
    if ($('.facts')) {
      $$('[data-fact]').forEach(n => n.append(el('div', { class: 'ed-btns' },
        btn('Remove', () => change(() => C.about.facts.splice(+n.dataset.fact, 1)), '', { 'aria-label': 'Remove this row' }))));
      $('.facts').after(el('div', { class: 'ed-btns ed-row' }, btn('Add row', () => change(() => C.about.facts.push({ label: '', value: '' })))));
    }
    $('#footer').prepend(el('div', { class: 'ed-btns', style: 'padding-bottom:18px' }, btn(C.links.length ? 'Edit links' : 'Add email or links', links)));
  }
  function coverControls(node, p) {
    const use = ([im]) => { p.images[0] = im; };
    droppable(node, use);
    node.append(el('span', { class: 'ed-btns ed-over' },
      btn(p.images.length ? 'Change image' : 'Add image', async () => takeFiles(await pick(), use)),
      p.images.length && !node.matches('.window') ? btn('Remove', () => change(() => { p.images = []; })) : null));
  }
  function projectControls(n, i) {
    const p = C.projects[i];
    const shown = $$('[data-project]').map(x => +x.dataset.project), at = shown.indexOf(i);
    const swap = d => change(() => { const j = shown[at + d]; [C.projects[i], C.projects[j]] = [C.projects[j], C.projects[i]]; });
    const subs = S.inside(p).length;
    const open = el('a', { class: 'ed-b' + (subs ? ' main' : ''), href: S.listOf(p) }, subs ? 'Open projects page' : 'Add projects page');
    coverControls($('.window', n) || $('[data-cover]', n), p);
    ($('.project-text', n) || n).append(el('div', { class: 'ed-btns ed-row' },
      p.parent || !subs ? null : open,
      el('a', { class: 'ed-b' + (subs ? '' : ' main'), href: S.pageOf(p) }, 'Edit project page'),
      p.parent || subs ? null : open,
      btn('Move earlier', () => swap(-1), '', { disabled: at === 0 }),
      btn('Move later', () => swap(1), '', { disabled: at === shown.length - 1 }),
      btn('Details', () => details(i)),
      btn('Delete', () => {
        change(() => { C.projects.forEach(x => { if (x.parent === p.id) delete x.parent; }); C.projects.splice(i, 1); });
        toast(`Deleted ${p.title || 'project'}.` + (subs ? ' What was inside is now on the main Projects page.' : ''), 'Undo', undo);
      })));
  }
  /* ---------- arranging a project page ---------- */
  const arrange = (p, fn) => change(() => { const rows = S.toRows(p.blocks); p.blocks = S.fromRows(fn(rows) || rows); });
  const newRow = (items, w) => ({ align: 'left', va: 'top', cols: [{ w, items }] });
  const where = (rows, b) => { for (const r of rows) for (const c of r.cols) if (c.items.includes(b)) return { r, c }; };
  const lift = (rows, b) => { const at = where(rows, b); at.c.items = at.c.items.filter(x => x !== b); return at; };
  const photoOf = ({ src, alt, w, h }) => ({ src, alt, pw: w, ph: h });
  const COLS = 4;

  function detailControls(n, i) {
    const p = C.projects[i];
    const list = p.blocks, rows = S.toRows(list), area = $('.blocks', n);
    area.before(el('p', { class: 'ed-hint' }, 'Hover over anything for its tools. Drag pictures, or the Move button, to rearrange. Drag a corner square to resize.'));
    $$('[data-block]', area).forEach(node => {
      const b = list[+node.dataset.block], { r, c } = where(rows, b);
      const next = (vals, now) => vals[(vals.indexOf(now) + 1) % vals.length];
      const cap = t => t[0].toUpperCase() + t.slice(1);
      const setCover = ([im]) => { p.images[0] = im; }, setPhoto = ([im]) => Object.assign(b, photoOf(im));
      const isPic = b.type === 'cover' || b.type === 'photo', isText = b.type === 'text' || b.type === 'intro';
      const use = b.type === 'cover' ? setCover : setPhoto, has = b.type !== 'cover' || p.images.length;
      if (isPic) droppable($('.media', node), use);
      const grip = el('button', { type: 'button', class: 'ed-b main ed-grip', title: 'Drag to move' }, 'Move');
      grip.addEventListener('pointerdown', e => startMove(e, p, b, node));
      if ($('.media', node)) $('.media', node).addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') startMove(e, p, b, node); });
      node.addEventListener('dragstart', e => e.preventDefault());
      const step = d => arrange(p, rs => {
        const at = lift(rs, b), k = rs.indexOf(at.r), alone = !at.r.cols.some(x => x.items.length);
        rs.splice(d < 0 ? Math.max(0, alone ? k - 1 : k) : alone ? k + 2 : k + 1, 0, newRow([b], at.c.w));
      });
      node.append(el('div', { class: 'ed-btns ed-tools' }, grip,
        isPic ? btn(has ? 'Change' : 'Add image', async () => takeFiles(await pick(), use)) : null,
        isPic && has ? btn('Describe', () => b.type === 'cover' ? describe(p.images[0], 'alt', p.images[0].src) : describe(b, 'alt', b.src)) : null,
        b.type === 'intro' ? btn(p.link ? 'Edit link' : 'Add link', () => details(i)) : null,
        isText ? btn('Size: ' + cap(b.size || 'normal'), () => change(() => { b.size = { normal: 'large', large: 'small', small: '' }[b.size || 'normal']; })) : null,
        isText ? btn('Text: ' + cap(b.text_align || 'left'), () => change(() => { b.text_align = next(['left', 'center', 'right'], b.text_align || 'left'); })) : null,
        r.cols.reduce((a, x) => a + x.w, 0) < 99 ? btn('Row: ' + cap(r.align), () => arrange(p, rs => { const at = where(rs, b).r; at.align = next(['left', 'center', 'right'], at.align); }), '', { title: 'Where this row sits on the page' }) : null,
        r.cols.length > 1 ? btn('Line up: ' + cap(r.va), () => arrange(p, rs => { const at = where(rs, b).r; at.va = next(['top', 'middle', 'bottom'], at.va); }), '', { title: 'How things side by side line up' }) : null,
        btn('Up', () => step(-1), '', { 'aria-label': 'Move up' }), btn('Down', () => step(1), '', { 'aria-label': 'Move down' }),
        b.type === 'cover' ? (has ? btn('Remove', () => { change(() => { p.images = []; }); toast('Removed.', 'Undo', undo); }) : null)
          : b.type === 'intro' ? null
          : btn('Remove', () => { arrange(p, rs => { lift(rs, b); }); toast('Removed.', 'Undo', undo); })));
      if (c.items[c.items.length - 1] === b || isPic) {
        const h = el('button', { type: 'button', class: 'ed-size', 'aria-label': 'Resize. Use the left and right arrow keys.', title: 'Drag to resize' });
        h.addEventListener('pointerdown', e => startSize(e, p, b, node));
        h.addEventListener('keydown', e => {
          const d = { ArrowRight: 5, ArrowLeft: -5 }[e.key]; if (!d) return;
          e.preventDefault(); const k = p.blocks.indexOf(b);
          arrange(p, rs => { const at = where(rs, b); const wide = S.fits(b) ? shownWidth(node) : at.c.w; fitWidths(at.r, at.c, wide + d); b.fit = false; });
          const again = $(`[data-block="${k}"] .ed-size`); if (again) again.focus({ preventScroll: true });
        });
        node.append(h);
      }
    });
    const add = (items, w) => arrange(p, rs => { rs.push(newRow(items, w)); });
    const photos = ims => {
      const bs = ims.map(im => ({ type: 'photo', caption: '', ...photoOf(im) })), rs = S.toRows(p.blocks);
      while (bs.length) { const two = bs.splice(0, 2); rs.push({ align: 'left', va: 'top', cols: two.map(x => ({ w: two.length > 1 || ims.length > 1 ? 50 : 100, items: [x] })) }); }
      p.blocks = S.fromRows(rs);
    };
    area.after(el('div', { class: 'ed-btns ed-new' },
      btn('Add photos', async () => takeFiles(await pick(true), photos), 'main'),
      btn('Add text', () => { add([{ type: 'text', heading: '', text: '' }], 60); const t = $(`[data-path$="blocks.${p.blocks.length - 1}.text"]`); if (t) t.focus(); }, 'main'),
      btn('Add presentation', () => addEmbed(p, true), 'main'),
      btn('Add video', () => addEmbed(p, false), 'main')));
  }

  /* Resize: the column follows the corner. A full row takes space from its neighbor. */
  const LEAST = 12;
  function rowSpace(rowNode) { return rowNode.clientWidth - parseFloat(getComputedStyle(rowNode).columnGap || 0) * (rowNode.children.length - 1); }
  function shownWidth(node) { return node.getBoundingClientRect().width / rowSpace(node.closest('.row')) * 100; }
  function fitWidths(r, c, w) {
    const others = r.cols.filter(x => x !== c), near = r.cols[r.cols.indexOf(c) + 1] || r.cols[r.cols.indexOf(c) - 1];
    const free = 100 - others.reduce((a, x) => a + x.w, 0), spare = near ? Math.max(0, near.w - LEAST) : 0;
    w = Math.max(LEAST, Math.min(w, free + spare));
    if (w > free) near.w -= w - free;
    c.w = w; return w;
  }
  function startSize(e, p, b, node) {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation();
    const h = e.currentTarget, rowNode = node.closest('.row'), space = rowSpace(rowNode);
    const base = () => S.toRows(p.blocks);
    const at0 = where(base(), b), from = S.fits(b) ? shownWidth(node) : at0.c.w, x0 = e.clientX;
    const pull = at0.r.align === 'right' ? -1 : at0.r.align === 'center' ? 2 : 1;
    let w = from, moved = false;
    const tag = el('div', { class: 'ed-tag' }); document.body.append(tag); document.body.classList.add('ed-moving', 'sizing');
    h.setPointerCapture(e.pointerId);
    const apply = () => { const rs = base(), at = where(rs, b); w = fitWidths(at.r, at.c, w); return at; };
    const move = ev => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true; w = from + (ev.clientX - x0) * pull / space * 100;
      const snap = [25, 100 / 3, 50, 200 / 3, 75, 100].find(v => Math.abs(v - w) < 1.3); if (snap) w = snap;
      node.classList.remove('fit');
      const at = apply();
      at.r.cols.forEach((c, k) => { const col = $(`:scope > [data-col="${k}"]`, rowNode); if (col) col.style.setProperty('--w', c.w); });
      tag.textContent = Math.round(w) + '%'; tag.style.left = Math.min(innerWidth - 70, ev.clientX + 16) + 'px'; tag.style.top = ev.clientY + 16 + 'px';
    };
    const done = ev => {
      h.removeEventListener('pointermove', move); tag.remove(); document.body.classList.remove('ed-moving', 'sizing');
      if (!moved) return;
      if (ev.type === 'pointercancel') return draw();
      arrange(p, rs => { const at = where(rs, b); fitWidths(at.r, at.c, w); b.fit = false; });
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', done, { once: true }); h.addEventListener('pointercancel', done, { once: true });
  }

  /* Move: a white line shows where it will land. Sides put things next to each other. */
  function startMove(e, p, b, node) {
    if (e.button || (e.target.closest('button') && !e.target.closest('.ed-grip'))) return;
    e.preventDefault(); if (document.activeElement && document.activeElement.isContentEditable) document.activeElement.blur();
    const area = node.closest('.blocks'), x0 = e.clientX, y0 = e.clientY;
    let x = x0, y = y0, on = false, spot = null, raf = 0;
    const tag = el('div', { class: 'ed-tag' }, { cover: 'Main image', intro: 'Intro text', text: 'Text', photo: 'Photo', pdf: 'Presentation', embed: 'Video or slides' }[b.type]);
    const line = el('div', { class: 'ed-line' });
    const place = (l, t, w, h) => { Object.assign(line.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: h + 'px' }); };
    function look() {
      const box = area.getBoundingClientRect(), rowsN = [...area.children], boxes = rowsN.map(r => r.getBoundingClientRect());
      const stacked = innerWidth <= 820;
      spot = null;
      let k = boxes.findIndex(r => y < r.bottom - 10);
      const rowAt = q => +rowsN[q].dataset.row;
      if (k < 0) { spot = { row: rowAt(rowsN.length - 1) + 1 }; const l = boxes[boxes.length - 1]; place(box.left, l.bottom + 14, box.width, 4); return; }
      if (y < boxes[k].top + 10) { spot = { row: rowAt(k) }; place(box.left, k ? (boxes[k - 1].bottom + boxes[k].top) / 2 : boxes[k].top - 16, box.width, 4); return; }
      const colsN = [...rowsN[k].children], cb = colsN.map(c => c.getBoundingClientRect());
      let j = cb.findIndex(c => stacked ? y < c.bottom : x < c.right + 8); if (j < 0) j = cb.length - 1;
      const c = cb[j], side = Math.min(130, c.width * .28), room = colsN.length < COLS || colsN.some(n => n.contains(node) && n.children.length === 1);
      if (!stacked && room && (x < c.left + side || x > c.right - side)) {
        const after = x > c.right - side; spot = { in: rowAt(k), col: +colsN[j].dataset.col + (after ? 1 : 0) };
        place((after ? c.right + 8 : c.left - 12), boxes[k].top, 4, boxes[k].height); return;
      }
      const its = $$('.block', colsN[j]), ib = its.map(n => n.getBoundingClientRect());
      let m = ib.findIndex(r => y < r.top + r.height / 2); const end = m < 0; if (end) m = its.length;
      spot = { in: rowAt(k), stack: +colsN[j].dataset.col, at: end ? null : p.blocks[+its[m].dataset.block] };
      place(c.left, end ? ib[m - 1].bottom + 9 : ib[m].top - 13, c.width, 4);
    }
    function tick() {
      const edge = 90, low = innerHeight - 90;
      if (y < edge) scrollBy({ top: (y - edge) / 6, behavior: 'instant' }); else if (y > low) scrollBy({ top: (y - low) / 6, behavior: 'instant' });
      look(); raf = requestAnimationFrame(tick);
    }
    const move = ev => {
      x = ev.clientX; y = ev.clientY;
      if (!on) {
        if (Math.hypot(x - x0, y - y0) < 6) return;
        on = true; document.body.append(tag, line); document.body.classList.add('ed-moving'); node.classList.add('lifted'); tick();
      }
      tag.style.left = x + 14 + 'px'; tag.style.top = y + 14 + 'px';
    };
    const stop = drop => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', key);
      cancelAnimationFrame(raf); if (on && drop) look();
      tag.remove(); line.remove(); document.body.classList.remove('ed-moving'); node.classList.remove('lifted');
      if (on && drop && spot) land();
    };
    const up = () => stop(true), cancel = () => stop(false), key = ev => { if (ev.key === 'Escape') stop(false); };
    function land() {
      const s = spot;
      arrange(p, rs => {
        const src = where(rs, b), w = src.c.w, row = s.in != null ? rs[s.in] : null;
        if (row && s.stack != null) {
          const col = row.cols[s.stack], ref = s.at;
          if (ref === b) return rs;
          lift(rs, b); col.items.splice(ref ? col.items.indexOf(ref) : col.items.length, 0, b);
        } else if (row) {
          const own = src.r === row && src.c.items.length === 1;
          if (own) {                    // same row: just swap the order
            const ref = row.cols[s.col]; if (ref === src.c) return rs;
            row.cols.splice(row.cols.indexOf(src.c), 1);
            row.cols.splice(ref ? row.cols.indexOf(ref) : row.cols.length, 0, src.c);
          } else {
            const ref = row.cols[s.col]; lift(rs, b);
            const keep = row.cols.filter(c => c.items.length), n = keep.length, share = 100 / (n + 1);
            const sum = keep.reduce((a, c) => a + c.w, 0), free = 100 - sum;
            const mine = free >= share ? Math.min(w, free) : share;
            if (sum > 100 - mine) keep.forEach(c => { c.w *= (100 - mine) / sum; });
            row.cols.splice(ref ? row.cols.indexOf(ref) : row.cols.length, 0, { w: mine, items: [b] });
          }
        } else {
          const ref = rs[s.row]; lift(rs, b);
          rs.splice(ref ? rs.indexOf(ref) : rs.length, 0, newRow([b], w));
        }
      });
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', key);
  }
  function addEmbed(p, slides) {
    const link = input(slides ? 'Or paste a link' : 'Video link', '', slides ? 'Google Slides, Google Drive or Canva. Set its sharing to anyone with the link.' : 'YouTube, Vimeo or Google Drive.');
    const msg = el('p', { class: 'ed-msg bad', role: 'alert' });
    const file = btn('Choose a PDF', async () => {
      const [f] = await pick(false, '.pdf,application/pdf,.ppt,.pptx,.key');
      if (!f) return;
      try { const got = await ingestPdf(f); d.close(); arrange(p, rs => { rs.push(newRow([{ type: 'pdf', caption: '', ...got }], 100)); }); }
      catch (e) { msg.textContent = e.message; }
    }, 'main');
    const d = dialog(slides ? 'Add presentation' : 'Add video', [
      slides ? el('p', {}, 'Upload your slides as a PDF. In PowerPoint, Keynote or Google Slides, export or download them as PDF.') : null,
      slides ? el('div', {}, file) : null, link.node, msg,
      buttons(() => d, () => {
        if (!S.embedUrl(link.value)) { msg.textContent = link.value ? "That link can't be shown on the page. Check that it's a share link from one of the sites listed." : 'Paste a link first.'; return false; }
        arrange(p, rs => { rs.push(newRow([{ type: 'embed', url: link.value, caption: '' }], 100)); });
      }, 'Add link')]);
  }
  function addProject(parent) {
    change(() => C.projects.push({ ...(parent ? { parent: parent.id } : {}), id: 'project-' + uid(), title: '', caption: '', label: '', description: '', images: [], blocks: [], link: '', linkText: '', onHome: !parent })); S.normalize(C); draw();
    const all = $$('[data-project]'), n = all[all.length - 1];
    n.scrollIntoView({ block: 'center' });
    $(`[data-path$=".title"]`, n).focus({ preventScroll: true });
  }

  /* ---------- resume ---------- */
  function resumeControls() {
    const r = C.resume, blank = () => ({ title: '', place: '', date: '', text: '' });
    const swap = (list, a, b) => change(() => { [list[a], list[b]] = [list[b], list[a]]; });
    const up = btn(r.file ? 'Upload a new resume' : 'Upload resume PDF', async () => { const [f] = await pick(false, '.pdf,application/pdf,.doc,.docx,.pages'); if (f) takeResume(f); }, 'main');
    $('.resume').prepend(el('p', { class: 'ed-hint' }, r.sections.length
      ? 'Click any text to change it. The PDF is public once you publish, so check it for a phone number or home address first.'
      : 'Upload your resume as a PDF and this page fills itself in with a short version. You can change anything after. The PDF is public once you publish, so check it for a phone number or home address first.'));
    $('.resume-top').append(el('div', { class: 'ed-btns' }, up, r.file ? btn('Remove PDF', () => change(() => { r.file = ''; })) : null));
    droppable($('.resume'), null, takeResume);
    $$('[data-section]').forEach(n => {
      const i = +n.dataset.section, sec = r.sections[i];
      $$('[data-entry]', n).forEach(m => {
        const k = +m.dataset.entry, e = sec.entries[k];
        m.append(el('div', { class: 'ed-btns ed-row' },
          e.full && e.text !== e.full ? btn('Show full text', () => change(() => { e.short = e.text; e.text = e.full; })) : null,
          e.full && e.text === e.full ? btn('Shorten', () => change(() => { e.text = e.short || e.text.split(/(?<=[.!?]) /).slice(0, 2).join(' '); })) : null,
          btn('Up', () => swap(sec.entries, k, k - 1), '', { disabled: k === 0, 'aria-label': 'Move up' }),
          btn('Down', () => swap(sec.entries, k, k + 1), '', { disabled: k === sec.entries.length - 1, 'aria-label': 'Move down' }),
          btn('Remove', () => { change(() => sec.entries.splice(k, 1)); toast('Removed.', 'Undo', undo); })));
      });
      $('.entries', n).append(el('div', { class: 'ed-btns ed-section' }, btn('Add entry', () => change(() => sec.entries.push(blank()))),
        btn('Move section up', () => swap(r.sections, i, i - 1), '', { disabled: i === 0 }),
        btn('Move section down', () => swap(r.sections, i, i + 1), '', { disabled: i === r.sections.length - 1 }),
        btn('Remove section', () => { change(() => r.sections.splice(i, 1)); toast(`Removed ${sec.title || 'section'}.`, 'Undo', undo); })));
    });
    $('.resume').append(el('div', { class: 'ed-btns ed-row' }, btn('Add section', () => change(() => r.sections.push({ title: '', entries: [blank()] })))));
  }
  async function takeResume(file) {
    if (/\.(docx?|pages|odt|rtf)$/i.test(file.name)) return toast('Save your resume as a PDF first, then upload the PDF.');
    let got; try { got = await ingestPdf(file); } catch (e) { return toast(e.message); }
    toast('Reading your resume.');
    let sections = null;
    try { sections = await (await import('./resume-reader.js?v=20261230h')).readResume(file); } catch (e) { console.warn(e); }
    const finish = fill => {
      change(() => { C.resume.file = got.src; C.resume.name = got.name; if (fill) C.resume.sections = sections; });
      const n = sections ? sections.reduce((a, s) => a + s.entries.length, 0) : 0;
      if (fill) { toast(`Filled in ${n} entries. Read through them, since some resume layouts can get mixed up.`, 'Undo', undo); scrollTo({ top: 0, behavior: 'smooth' }); }
      else toast(sections && sections.length ? 'PDF updated. Your page text is unchanged.' : "The PDF is added, but its text couldn't be read. Use Add section to write the short version.");
    };
    if (!sections || !sections.length) return finish(false);
    if (!C.resume.sections.length) return finish(true);
    const d = dialog('Update the page too?', [
      el('p', {}, 'You already have text on this page. Filling it in again replaces that text, including anything you edited.'),
      el('div', { class: 'ed-foot' }, btn('Only change the PDF', () => { d.close(); finish(false); }), btn('Fill in again', () => { d.close(); finish(true); }, 'main'))]);
  }

  /* ---------- dialogs ---------- */
  function buttons(d, ok, label = 'Done') {
    return el('div', { class: 'ed-foot' }, btn('Cancel', () => d().close()), btn(label, () => { if (ok() !== false) d().close(); }, 'main'));
  }
  function describe(obj, key, src) {
    const f = input('What does this photo show?', obj[key], 'Read aloud to people who use a screen reader.');
    const d = dialog('Describe photo', [el('img', { src: pictures.has(src) ? pictures.get(src).url : src, alt: '', style: 'max-height:240px;object-fit:contain' }), f.node,
      buttons(() => d, () => change(() => { obj[key] = f.value; }))]);
  }
  function details(i) {
    const p = C.projects[i];
    const on = check('Show this project on the home page', p.onHome !== false);
    const folders = C.projects.filter(x => x !== p && !x.parent), pickHome = el('select', {},
      el('option', { value: '' }, 'On the main Projects page'), folders.map(x => el('option', { value: x.id, selected: p.parent === x.id }, 'Inside ' + (x.title || 'Untitled'))));
    const lives = S.inside(p).length ? null : el('label', {}, 'Where it shows', pickHome, el('small', {}, 'Put it inside another project to group them, like everything from one lab.'));
    const link = input('Link', p.link, 'For example a paper, a PDF or a repository.');
    const text = input('Link text', p.linkText, 'What the link says, such as Read the paper.');
    const alts = p.images.map(im => input('Image description', im.alt));
    const msg = el('p', { class: 'ed-msg bad', role: 'alert' });
    const d = dialog(p.title || 'Project details', [lives, on.node, link.node, text.node,
      alts.length ? el('h3', {}, 'Describe your images for screen readers') : null,
      alts.map((a, k) => el('div', { class: 'ed-alt' }, el('img', { src: pictures.has(p.images[k].src) ? pictures.get(p.images[k].src).url : p.images[k].src, alt: '' }), a.node)),
      msg, buttons(() => d, () => {
        if (link.value && !S.safeUrl(link.value)) { msg.textContent = "That link won't open. It should start with https://"; return false; }
        change(() => { if (lives) { if (pickHome.value) p.parent = pickHome.value; else delete p.parent; } Object.assign(p, { onHome: on.value, link: link.value, linkText: text.value }); alts.forEach((a, k) => { p.images[k].alt = a.value; }); });
      })]);
  }
  function links() {
    const box = el('div', { style: 'display:grid;gap:12px' }), rows = [];
    const row = (l = { text: '', url: '' }) => {
      const t = input('Text', l.text), u = input('Email or link', l.url), r = { t, u };
      const node = el('div', { class: 'ed-pair' }, t.node, u.node, btn('Remove', () => { node.remove(); rows.splice(rows.indexOf(r), 1); }));
      rows.push(r); box.append(node);
    };
    (C.links.length ? C.links : [undefined]).forEach(l => row(l));
    const msg = el('p', { class: 'ed-msg bad', role: 'alert' });
    const d = dialog('Email and links', [el('p', {}, 'These show at the bottom of every page.'), box, el('div', {}, btn('Add another', () => row())), msg,
      buttons(() => d, () => {
        const out = rows.map(r => ({ text: r.t.value || r.u.value, url: r.u.value })).filter(l => l.url);
        const bad = out.find(l => !S.safeUrl(l.url));
        if (bad) { msg.textContent = `${bad.url} won't open as a link. It should start with https://`; return false; }
        change(() => { C.links = out; });
      })]);
  }
  function settings() {
    const s = C.site;
    const f = { name: input('Your name', s.name), navHome: input('Home page name', s.navHome), navAbout: input('About page name', s.navAbout), navProjects: input('Projects page name', s.navProjects), navResume: input('Resume page name', s.navResume), description: input('Search description', s.description, 'One sentence for the browser and search engines.') };
    const mono = check('Show my portrait in black and white until someone hovers over it', s.monoPortrait);
    const d = dialog('Site settings', [Object.values(f).map(x => x.node), mono.node,
      el('div', { class: 'ed-foot' },
        btn('Discard draft', async () => {
          if (!confirm('Throw away every change since you last published?')) return;
          d.close(); C = await published(); baseStamp = C.updatedAt || 0; dirty = false; past.length = 0; await save(); draw();
        }, 'left', { disabled: !dirty }),
        btn('Cancel', () => d.close()),
        btn('Done', () => { change(() => { for (const k in f) s[k] = f[k].value || (k === 'description' ? '' : s[k]); s.monoPortrait = mono.value; }); d.close(); }, 'main'))]);
  }

  /* ---------- publishing ---------- */
  function finished() {               // the exact content that goes out
    const out = clone(C), used = new Set(), renamed = {};
    out.projects.forEach(p => {
      const was = p.id;
      if (/^project-/.test(p.id) && p.title) p.id = p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || p.id;
      let id = p.id, k = 2; while (used.has(id) || /^(main|header|footer)$/.test(id)) id = p.id + '-' + k++;
      used.add(p.id = id); renamed[was] = id;
    });
    out.projects.forEach(p => { if (p.parent) p.parent = renamed[p.parent]; });
    out.projects.forEach(p => { p.blocks = p.blocks.filter(b => b.type !== 'text' || b.heading || b.text); });
    out.resume.sections.forEach(s => { s.entries = s.entries.filter(e => e.title || e.place || e.date || e.text); });
    out.resume.sections = out.resume.sections.filter(s => s.title || s.entries.length);
    out.about.facts = out.about.facts.filter(f => f.label || f.value);
    out.updatedAt = Date.now();
    return out;
  }
  const newPictures = out => { const t = JSON.stringify(out); return [...pictures].filter(([src]) => t.includes(JSON.stringify(src))); };
  const base64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });

  function guess() {
    const m = /^([\w-]+)\.github\.io$/i.exec(location.hostname);
    if (!m) return '';
    const first = location.pathname.split('/')[1];
    return m[1] + '/' + (first && !/\.html$|^edit$/.test(first) ? first : location.hostname);
  }
  const TOKEN = 'portfolio-token ' + base, REPO = 'portfolio-repo ' + base;
  const recall = k => { try { return sessionStorage.getItem(k) || localStorage.getItem(k) || ''; } catch (e) { return ''; } };

  async function publish() {
    await save();
    const repo = input('Repository', recall(REPO) || guess(), 'Your GitHub username, a slash, then the repository name.', { placeholder: 'username/username.github.io' });
    const token = input('Access key', recall(TOKEN), '', { type: 'password' });
    const keep = check('Remember the key on this computer', !!localStorage.getItem(TOKEN));
    const msg = el('p', { class: 'ed-msg', role: 'status' });
    const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); };
    const go = btn('Publish now', async () => {
      const name = repo.value.replace(/^https?:\/\/github\.com\//, '').replace(/(\.git)?\/*$/, '');
      if (!/^[\w.-]+\/[\w.-]+$/.test(name)) return say('Write the repository as username/repository-name.', true);
      if (!token.value) return say('Paste your access key first.', true);
      go.disabled = true;
      try {
        await push(name, token.value, say);
        localStorage.setItem(REPO, name);
        sessionStorage.setItem(TOKEN, token.value);
        if (keep.value) localStorage.setItem(TOKEN, token.value); else localStorage.removeItem(TOKEN);
        say('Published. Your site updates in a minute or two. Visitors who were just there may see the old version for up to 10 minutes.');
        go.remove(); close.textContent = 'Done'; draw();
      } catch (e) { say(e.message, true); go.disabled = false; }
    }, 'main');
    const close = btn('Cancel', () => d.close());
    const how = el('details', {}, el('summary', {}, 'How to get an access key'), el('ol', { style: 'padding-top:10px' },
      el('li', {}, 'Open ', el('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, "GitHub's new token page"), '.'),
      el('li', {}, 'Under Repository access, choose Only select repositories and pick this site.'),
      el('li', {}, 'Under Permissions, add Contents and set it to Read and write.'),
      el('li', {}, 'Generate the token, copy it and paste it here.')));
    if (!token.value) how.open = true;
    const d = dialog('Publish', [
      el('p', {}, 'This puts your draft on the live site.'), repo.node, token.node, keep.node, how, msg,
      el('div', { class: 'ed-foot' }, btn('Download files instead', download, 'left'), close, go)]);
  }

  async function push(name, token, say) {
    const api = async (path, method = 'GET', body) => {
      let r;
      try {
        r = await fetch('https://api.github.com/repos/' + name + path, { method, cache: 'no-store', body: body && JSON.stringify(body),
          headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
      } catch (e) { throw new Error("Couldn't reach GitHub. Check your connection and try again."); }
      if (r.ok) return r.json();
      const err = new Error({
        401: "GitHub didn't accept that access key. It may be mistyped or expired.",
        403: "This key can't change the repository. Give it the Contents permission, set to Read and write.",
        404: `GitHub can't find ${name} with this key. Check the name, and that the key includes this repository.`,
        409: 'The repository is empty. Upload the site files to it first.',
        422: 'Someone else published at the same moment. Try again.'
      }[r.status] || `GitHub returned an error (${r.status}). Your draft is safe. Try again in a minute.`);
      err.status = r.status; throw err;
    };
    say('Connecting to GitHub');
    const branch = (await api('')).default_branch;
    const head = (await api('/git/ref/heads/' + branch)).object.sha;
    const tree = (await api('/git/commits/' + head)).tree.sha;
    let there;
    try { there = await api('/contents/content.js?ref=' + head); }
    catch (e) {
      if (e.status === 404) throw new Error(`${name} doesn't have the site files at its top level yet. Upload them first, then publish.`);
      throw e;
    }
    try {
      const old = parse(new TextDecoder().decode(Uint8Array.from(atob(there.content.replace(/\s/g, '')), c => c.charCodeAt(0))));
      if ((old.updatedAt || 0) > baseStamp && !confirm('The live site was changed from another browser after you started this draft. Publishing replaces those changes. Publish anyway?'))
        throw Object.assign(new Error('Not published. Your draft is still here.'), { stop: true });
    } catch (e) { if (e.stop) throw e; /* an unreadable old file is fine to replace */ }

    const out = finished(), files = [], pics = newPictures(out);
    const have = new Set();
    for (const dir of ['images', 'files'])
      (await api(`/contents/${dir}?ref=${head}`).catch(e => { if (e.status === 404) return []; throw e; })).forEach(f => have.add(f.path));
    const send = pics.filter(([src]) => !have.has(src));
    for (let i = 0; i < send.length; i++) {
      say(`Uploading file ${i + 1} of ${send.length}`);
      const { sha } = await api('/git/blobs', 'POST', { content: await base64(send[i][1].blob), encoding: 'base64' });
      files.push({ path: send[i][0], mode: '100644', type: 'blob', sha });
    }
    say('Publishing');
    files.push({ path: 'content.js', mode: '100644', type: 'blob', content: print(out) });
    const t = await api('/git/trees', 'POST', { base_tree: tree, tree: files });
    const c = await api('/git/commits', 'POST', { message: 'Update portfolio', tree: t.sha, parents: [head] });
    await api('/git/refs/heads/' + branch, 'PATCH', { sha: c.sha });
    const f = S.folder();
    if (f) history.replaceState(null, '', S.listOf(out.projects[C.projects.indexOf(f)]));
    const at = C.projects.findIndex(p => p.id === new URLSearchParams(location.search).get('p'));
    if (S.page === 'project' && at >= 0) history.replaceState(null, '', S.pageOf(out.projects[at]));   // new projects get a readable address
    C = out; baseStamp = out.updatedAt; dirty = false; past.length = 0; await save();
  }

  /* ---------- download, for publishing by hand ---------- */
  async function download() {
    const out = finished();
    const files = [['content.js', new TextEncoder().encode(print(out))]];
    for (const [src, { blob }] of newPictures(out)) files.push([src, new Uint8Array(await blob.arrayBuffer())]);
    const a = el('a', { href: URL.createObjectURL(zip(files)), download: 'portfolio-update.zip' });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast('Downloaded. Unzip it and upload what is inside to your repository.');
  }
  function zip(files) {               // plain, uncompressed zip
    const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
    const crc = b => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
    const parts = [], index = []; let at = 0;
    const pack = (...f) => { const b = new DataView(new ArrayBuffer(f.reduce((a, [n]) => a + n, 0))); let o = 0; for (const [n, v] of f) { n === 4 ? b.setUint32(o, v, true) : b.setUint16(o, v, true); o += n; } return new Uint8Array(b.buffer); };
    for (const [name, data] of files) {
      const n = new TextEncoder().encode(name);
      const info = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 0x5c21], [4, crc(data)], [4, data.length], [4, data.length], [2, n.length], [2, 0]];
      const h = pack([4, 0x04034b50], ...info);
      parts.push(h, n, data);
      index.push(pack([4, 0x02014b50], [2, 20], ...info, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), n);
      at += h.length + n.length + data.length;
    }
    const size = index.reduce((a, b) => a + b.length, 0);
    return new Blob([...parts, ...index, pack([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0])], { type: 'application/zip' });
  }

  /* ---------- go ---------- */
  document.addEventListener('click', async e => {   // finish saving before changing page
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target || e.metaKey || e.ctrlKey || a.closest('dialog') || !timer) return;
    e.preventDefault(); await save(); location.href = a.href;
  });
  addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); }
  });
  draw();
  if (location.hash && !preview) { const t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
})();
