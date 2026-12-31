/* Draws every page from content.js. Edit mode reuses the same drawing code. */
(function () {
  'use strict';
  const page = document.body.dataset.page;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  let editing = false;              // true while fields are editable
  let resolve = src => src;         // edit mode swaps in unpublished images
  let C = window.SITE_CONTENT;

  /* ---------- helpers ---------- */
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === false || v == null) continue;
      if (k === 'on') for (const e in v) n.addEventListener(e, v[e]);
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
    return n;
  }
  // A piece of text that edit mode can change. Empty ones vanish for visitors.
  function field(tag, cls, path, value, hint) {
    if (!value && !editing) return null;
    return el(tag, { class: cls, 'data-path': path, 'data-hint': hint }, value || '');
  }
  function pic(img, eager) {
    if (!img || !img.src) return el('span', { class: 'none' });
    return el('img', { src: resolve(img.src), alt: img.alt || '', width: img.w, height: img.h, loading: eager ? 'eager' : 'lazy', decoding: 'async' });
  }
  function safeUrl(u) {
    u = (u || '').trim();
    if (!u) return '';
    if (/^[^\s@/:]+@[^\s@/]+\.[^\s@/]+$/.test(u)) return 'mailto:' + u;
    if (/^(https?:|mailto:|tel:)/i.test(u)) return u;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return '';
    return /^[\w-]+(\.[\w-]+)+/.test(u) && !/\.(pdf|html?|png|jpe?g)$/i.test(u) ? 'https://' + u : u;
  }
  function videoUrl(u) {
    let m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/.exec(u || '');
    if (m) return 'https://www.youtube-nocookie.com/embed/' + m[1];
    m = /vimeo\.com\/(?:video\/)?(\d+)/.exec(u || '');
    return m ? 'https://player.vimeo.com/video/' + m[1] : '';
  }
  // Links that can play or page through right on the site
  function embedUrl(u) {
    u = (u || '').trim();
    const v = videoUrl(u); if (v) return v;
    let m = /docs\.google\.com\/presentation\/d\/(e\/)?([\w-]+)/.exec(u);
    if (m) return `https://docs.google.com/presentation/d/${m[1] || ''}${m[2]}/embed`;
    m = /drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/.exec(u);
    if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
    m = /canva\.com\/design\/([\w-]+)\/([\w-]+)\/(?:view|watch)/.exec(u);
    return m ? `https://www.canva.com/design/${m[1]}/${m[2]}/view?embed` : '';
  }
  /* A project can hold its own projects page. The ones inside point at it by id.
     projects.html is the main list, projects.html?in=ID is the list inside a project,
     project.html?p=ID is one project's detail page. */
  const param = k => new URLSearchParams(location.search).get(k);
  const inside = p => C.projects.map((x, i) => [x, i]).filter(([x]) => (x.parent || '') === (p ? p.id : ''));
  const pageOf = p => 'project.html?p=' + encodeURIComponent(p.id);
  const listOf = p => p ? 'projects.html?in=' + encodeURIComponent(p.id) : 'projects.html';
  const linkOf = p => inside(p).length ? listOf(p) : pageOf(p);   // where visitors go
  const folder = () => (page === 'projects' && C.projects.find(p => p.id === param('in'))) || null;
  /* A project page is rows, each row has columns, each column stacks blocks.
     It is saved as one flat list; every block remembers its row, column and width. */
  function toRows(blocks) {
    const rows = []; let r, c;
    blocks.forEach(b => {
      if (!r || b.row !== r.key) { r = { key: b.row, align: b.align || 'left', va: b.va || 'top', cols: [] }; rows.push(r); c = null; }
      if (!c || b.col !== c.key) { c = { key: b.col, w: Math.min(100, b.w || 100), items: [] }; r.cols.push(c); }
      c.items.push(b);
    });
    return rows;
  }
  function fromRows(rows) {
    const out = [];
    rows.forEach(r => { r.cols = r.cols.filter(c => c.items.length); });
    rows.filter(r => r.cols.length).forEach((r, i) => {
      const sum = r.cols.reduce((a, c) => a + c.w, 0), k = sum > 100 ? 100 / sum : 1;
      r.cols.forEach((c, j) => c.items.forEach(b => out.push(Object.assign(b, { row: i, col: j, w: +(c.w * k).toFixed(2), align: r.align, va: r.va }))));
    });
    return out;
  }
  // Bring content saved by earlier versions up to date
  function normalize(c) {
    if (!c.site.navResume) c.site.navResume = 'Resume';
    if (!c.resume) c.resume = { note: '', file: '', name: '', sections: [] };
    const ids = new Set(c.projects.map(p => p.id));
    c.projects.forEach(p => { if (p.parent && (!ids.has(p.parent) || p.parent === p.id)) delete p.parent; delete p.folder; });
    c.projects.forEach(p => {
      if (!p.blocks) {
        p.blocks = p.images.splice(1).map(({ w, h, ...im }) => ({ type: 'photo', caption: '', half: true, pw: w, ph: h, ...im }));
        if (p.video) p.blocks.push({ type: 'embed', url: p.video, caption: '' });
      }
      delete p.video;
      p.blocks.forEach(b => {          // a photo's own size is pw and ph; w is its share of the row
        if (b.type !== 'photo' || !('h' in b)) return;
        if (b.row == null) { b.pw = b.w; b.ph = b.h; delete b.w; }
        delete b.h;
      });
      if (!p.blocks.some(b => b.type === 'cover')) {
        const one = (b, w) => ({ align: 'left', va: 'top', cols: [{ w, items: [b] }] });
        const rows = [one({ type: 'cover', caption: '', fit: true }, 100), one({ type: 'intro' }, 60)];
        let open = null;
        p.blocks.forEach(b => {
          const half = b.half; delete b.half;
          if (half && open) { open.cols.push({ w: 50, items: [b] }); open = null; return; }
          const r = one(b, half ? 50 : b.type === 'text' ? 60 : 100);
          rows.push(r); open = half ? r : null;
        });
        p.blocks = fromRows(rows);
      }
    });
    return c;
  }
  const external = u => /^https?:/i.test(u) ? { target: '_blank', rel: 'noopener' } : {};

  /* ---------- pages ---------- */
  const hasResume = () => !!(C.resume.file || C.resume.sections.length);   // stays out of the menu until there is one
  function header() {
    const s = C.site;
    const item = (key, href, text) => el('a', { href, 'aria-current': page === key ? 'page' : page === 'project' && key === 'projects' ? 'true' : null }, text);
    $('#header').replaceChildren(
      el('a', { href: 'index.html' }, s.name),
      el('nav', { 'aria-label': 'Main' },
        item('home', 'index.html', s.navHome),
        item('about', 'about.html', s.navAbout),
        item('projects', 'projects.html', s.navProjects),
        hasResume() || editing ? item('resume', 'resume.html', s.navResume) : null));
  }
  function footer() {
    const links = C.links.filter(l => l.text && safeUrl(l.url));
    $('#footer').replaceChildren(
      links.length ? el('div', { class: 'foot-links' }, links.map(l => {
        const u = safeUrl(l.url);
        return el('a', { class: 'textlink', href: u, ...external(u) }, l.text);
      })) : '',
      el('div', { class: 'spread foot-name', 'data-spread': 'scroll' }, C.site.name));
  }
  function tile(p, i, n) {
    const inner = [
      el('span', { class: 'window cover' }, pic(p.images[0])),
      editing ? null : el('span', { class: 'leader' }),
      field('span', 'spread rise', `projects.${i}.title`, p.title, 'Project title')
    ];
    return el('li', { class: 'tile reveal', 'data-project': i, style: `--d:${(n % 3) * .09}s` },
      editing ? el('div', { class: 'tile-body' }, inner)
        : el('a', { href: linkOf(p), 'data-hover-spread': true }, inner));
  }
  function home() {
    const h = C.home;
    const shown = C.projects.map((p, i) => [p, i]).filter(([p]) => p.onHome !== false);
    const portrait = (h.portrait || editing) && el('figure', { class: 'portrait reveal' + (C.site.monoPortrait ? ' mono' : '') },
      el('div', { class: 'frame cover', 'data-image': 'home.portrait', 'data-drift': true }, pic({ src: h.portrait, alt: h.portraitAlt }, true)),
      field('figcaption', 'side', 'home.portraitLabel', h.portraitLabel, 'Side label'));
    return [
      el('section', { class: 'hero reveal' },
        el('div', { class: 'hero-text' },
          el('h1', { class: 'spread', 'data-spread': 'load', 'data-path': 'home.heading', 'data-hint': 'Heading' }, h.heading),
          field('p', 'bio rise', 'home.bio', h.bio, 'Your bio')),
        portrait || ''),
      shown.length || editing ? el('section', { class: 'home-projects', 'data-dark': true },
        el('h2', { class: 'spread masthead', 'data-spread': 'scroll', 'data-letters': true, 'data-path': 'home.projectsHeading', 'data-hint': 'Heading' }, h.projectsHeading),
        el('ul', { class: 'tiles' }, shown.map(([p, i], n) => tile(p, i, n)))) : ''
    ];
  }
  function about() {
    const a = C.about;
    return [
      el('h1', { class: 'spread masthead page-top', 'data-spread': 'load', 'data-letters': true, 'data-path': 'about.heading', 'data-hint': 'Heading' }, a.heading),
      el('div', { class: 'sheet' },
        field('p', 'statement', 'about.statement', a.statement, 'One big sentence about you'),
        field('div', 'about-body', 'about.body', a.body, 'More about you'),
        a.image || editing ? el('figure', { class: 'about-photo reveal' },
          el('div', { class: 'cover', 'data-image': 'about.image' }, pic({ src: a.image, alt: a.imageAlt }))) : null,
        el('dl', { class: 'facts' }, a.facts.map((f, i) =>
          el('div', { class: 'fact', 'data-fact': i },
            el('dt', { 'data-path': `about.facts.${i}.label`, 'data-hint': 'Label' }, f.label),
            el('dd', { 'data-path': `about.facts.${i}.value`, 'data-hint': 'Detail' }, f.value)))))
    ];
  }
  function project(p, i, n) {         // one entry on the Projects page, or inside a folder
    const path = `projects.${i}.`, cover = p.images[0];
    return el('article', { class: 'project', id: p.id, 'data-project': i },
      el('div', { class: 'shot reveal' },
        editing ? el('div', { class: 'big cover', 'data-cover': i }, pic(cover, true))
          : el('a', { class: 'big cover', href: linkOf(p), 'aria-label': p.title, 'data-settle': true }, pic(cover, n < 3))),
      el('div', { class: 'project-text' },
        el('div', { class: 'caption' },
          editing ? field('h2', '', path + 'title', p.title, 'Project title')
            : el('h2', {}, el('a', { class: 'title-link', href: linkOf(p) }, p.title)),
          field('p', '', path + 'caption', p.caption, 'Small caption'),
          inside(p).length ? el('p', { class: 'count' }, inside(p).length === 1 ? '1 project' : inside(p).length + ' projects') : null)));
  }

  // Pictures and presentations keep to a comfortable size until someone resizes them
  const fits = b => b.fit !== false && /^(cover|photo|pdf|embed)$/.test(b.type);
  function block(b, k, p, i, zoom) {   // one piece of a project's own page
    const own = `projects.${i}.`, path = own + `blocks.${k}.`;
    const wrap = (tag, ...kids) => el(tag, { class: `block ${b.type}${fits(b) ? ' fit' : ''}${b.size ? ' size-' + b.size : ''} reveal`, 'data-block': k, style: b.text_align ? 'text-align:' + b.text_align : null }, kids);
    const cap = () => field('figcaption', '', path + 'caption', b.caption, 'Caption');
    const size = im => im.type === 'photo' ? { src: im.src, alt: im.alt, w: im.pw, h: im.ph } : im;
    const shot = im => editing ? el('div', { class: 'media' }, pic(size(im), true))
      : el('button', { class: 'media cover', type: 'button', 'aria-label': 'View full screen' + (im.alt ? ': ' + im.alt : ''), on: { click: () => zoom(im) } }, pic(size(im), k < 2));
    if (b.type === 'cover') {
      const im = p.images[0];
      if (!im && !editing) return null;
      return wrap('figure', el('div', { class: 'with-side' }, shot(im || {}), field('span', 'side', own + 'label', p.label, 'Side label, like a year')), cap());
    }
    if (b.type === 'intro') {
      const link = safeUrl(p.link);
      if (!editing && !p.description && !link) return null;
      return wrap('div', field('p', 'desc', own + 'description', p.description, 'What is this project about?'),
        link ? el('a', { class: 'textlink', href: link, ...external(link) }, p.linkText || 'See more') : null);
    }
    if (b.type === 'text') return wrap('div',
      field('h2', '', path + 'heading', b.heading, 'Heading (optional)'),
      field('p', '', path + 'text', b.text, 'Write something about the project'));
    if (b.type === 'photo') return wrap('figure', shot(b), cap());
    const frame = src => el('iframe', { src, title: b.caption || b.name || 'Presentation', loading: 'lazy', allow: 'fullscreen; picture-in-picture', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin' });
    if (b.type === 'pdf') {
      const src = resolve(b.src);
      return wrap('figure',
        navigator.pdfViewerEnabled ? el('div', { class: 'media' }, frame(src + '#view=FitH')) : null,
        el('a', { class: 'textlink', href: src, target: '_blank', rel: 'noopener' }, 'Open presentation'), cap());
    }
    const src = embedUrl(b.url);
    return src ? wrap('figure', el('div', { class: 'media' }, frame(src)), cap()) : null;
  }
  function layout(p, i, zoom) {
    let k = 0;
    return toRows(p.blocks).map((r, ri) => {
      const cols = r.cols.map((c, ci) => [c, ci, c.items.map(b => block(b, k++, p, i, zoom)).filter(Boolean)]).filter(c => c[2].length);
      return cols.length ? el('div', { class: `row a-${r.align} v-${r.va}`, 'data-row': ri, style: `--n:${cols.length}` },
        cols.map(([c, ci, kids]) => el('div', { class: 'col', 'data-col': ci, style: `--w:${c.w}` }, kids))) : null;
    }).filter(Boolean);
  }

  const missing = () => [el('div', { class: 'missing' }, el('h1', {}, "This project isn't here"),
    el('p', {}, 'It may have been renamed or removed.'), el('a', { class: 'textlink', href: 'projects.html' }, 'See all projects'))];
  function detail() {                 // a project's own page
    const id = param('p');
    const i = C.projects.findIndex(p => p.id === id), p = C.projects[i];
    if (!p) return missing();
    const path = `projects.${i}.`;
    const photos = p.blocks.map(b => b.type === 'cover' ? p.images[0] : b.type === 'photo' ? b : null).filter(Boolean);
    const zoom = im => viewer(photos, photos.indexOf(im), p.title);
    const home = C.projects.find(x => x.id === p.parent), peers = inside(home).map(([x]) => x);
    const next = peers.length > 1 && peers[(peers.indexOf(p) + 1) % peers.length];
    const blocks = layout(p, i, zoom);
    return [el('article', { class: 'detail', 'data-detail': i },
      el('h1', { class: 'spread detail-title', 'data-spread': 'load', 'data-path': path + 'title', 'data-hint': 'Project title' }, p.title),
      field('p', 'detail-caption', path + 'caption', p.caption, 'Small caption'),
      blocks.length ? el('div', { class: 'blocks' }, blocks) : null),
      el('nav', { class: 'onward', 'aria-label': 'More projects' },
        el('a', { class: 'textlink', href: listOf(home) + '#' + p.id }, home ? 'Back to ' + (home.title || 'projects') : 'All projects'),
        next ? el('a', { class: 'textlink', href: linkOf(next) }, 'Next: ' + (next.title || 'Untitled')) : null)];
  }
  function projects() {                // the main list, or the list inside one project
    const f = folder(), i = C.projects.indexOf(f), list = inside(f);
    if (param('in') && !f) return missing();
    const title = f ? f.title : C.site.navProjects;
    const more = f && (f.description || f.blocks.some(b => b.type !== 'cover' && b.type !== 'intro'));
    return [
      el('h1', { class: 'spread masthead page-top' + (title.length > 14 ? ' long' : ''), 'data-spread': 'load', 'data-letters': true,
        'data-path': f ? `projects.${i}.title` : null, 'data-hint': f ? 'Title of this projects page' : null }, title),
      f ? field('p', 'list-caption', `projects.${i}.caption`, f.caption, 'Small caption') : null,
      el('div', { class: 'project-list' }, list.map(([p, k], n) => project(p, k, n))),
      f ? el('nav', { class: 'onward wide', 'aria-label': 'More projects' },
        el('a', { class: 'textlink', href: 'projects.html#' + f.id }, 'All projects'),
        more ? el('a', { class: 'textlink', href: pageOf(f) }, 'More about ' + f.title) : null) : null
    ];
  }

  function resume() {
    const r = C.resume;
    return [
      el('h1', { class: 'spread masthead page-top', 'data-spread': 'load', 'data-letters': true }, C.site.navResume),
      el('div', { class: 'resume' },
        el('div', { class: 'resume-top' },
          field('p', 'resume-note', 'resume.note', r.note, 'A line about you (optional)'),
          r.file ? el('a', { class: 'resume-get', href: resolve(r.file), download: (C.site.name + ' Resume').replace(/[^\w .-]/g, '') + '.pdf' }, 'Download PDF') : null),
        !hasResume() && !editing ? el('p', {}, 'Coming soon.') : null,
        r.sections.map((s, i) => el('section', { class: 'resume-section reveal', 'data-section': i },
          field('h2', 'rise', `resume.sections.${i}.title`, s.title, 'Section'),
          el('div', { class: 'entries rise' }, s.entries.map((e, k) => {
            const path = `resume.sections.${i}.entries.${k}.`;
            return el('article', { class: 'entry', 'data-entry': k },
              e.title || e.date || editing ? el('div', { class: 'entry-top' },
                field('h3', '', path + 'title', e.title, 'Title'),
                field('p', 'entry-date', path + 'date', e.date, 'Dates')) : null,
              field('p', 'entry-place', path + 'place', e.place, 'Organization, place'),
              field('p', 'entry-text', path + 'text', e.text, 'Short description'));
          })))))
    ];
  }

  /* ---------- full-screen viewer ---------- */
  function viewer(list, k, title) {
    const img = el('img', { alt: '' }), count = el('span', {});
    const show = n => {
      k = (n + list.length) % list.length;
      img.src = resolve(list[k].src); img.alt = list[k].alt || title;
      count.textContent = list.length > 1 ? `${k + 1} of ${list.length}` : title;
    };
    const many = list.length > 1;
    const d = el('dialog', { class: 'viewer', 'aria-label': title, on: {
      close: () => d.remove(),
      keydown: e => { if (many && e.key === 'ArrowRight') show(k + 1); if (many && e.key === 'ArrowLeft') show(k - 1); }
    } }, img, el('div', { class: 'viewer-bar' }, count, el('div', {},
      many ? el('button', { type: 'button', on: { click: () => show(k - 1) } }, 'Previous') : null,
      many ? el('button', { type: 'button', on: { click: () => show(k + 1) } }, 'Next') : null,
      el('button', { type: 'button', on: { click: () => d.close() } }, 'Close'))));
    img.addEventListener('click', () => d.close());
    show(k); document.body.append(d); d.showModal();
  }

  /* ---------- motion ---------- */
  // Split text into units and work out how far each travels to fill the line.
  function split(n, letters) {
    const text = n.textContent;
    if (n.matches('h1,h2')) n.setAttribute('aria-label', text.replace(/\n/g, ' '));
    n.replaceChildren(...text.split('\n').flatMap((line, i) => {
      const units = letters && !/\s/.test(line.trim()) ? [...line.trim()] : line.trim().split(/\s+/);
      const out = i ? [el('br')] : [];
      units.forEach((u, j) => {
        if (j && units.join('') !== line.trim()) out.push(' ');
        out.push(el('span', { class: 'u', 'aria-hidden': n.hasAttribute('aria-label') ? 'true' : null }, u));
      });
      return out;
    }));
  }
  function measure(n) {
    const cs = getComputedStyle(n), left = parseFloat(cs.paddingLeft);
    const width = n.clientWidth - left - parseFloat(cs.paddingRight);
    const rows = new Map();
    for (const u of $$('.u', n)) {
      const key = u.offsetTop;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push([u, u.offsetLeft, u.offsetWidth]);
    }
    for (const row of rows.values()) {
      const used = row.reduce((a, r) => a + r[2], 0);
      const gap = (width - used) / (row.length - 1);
      let x = left;
      for (const [u, at, w] of row) {
        u.style.setProperty('--x', row.length > 1 && gap > 0 ? (x - at).toFixed(1) : 0);
        x += w + gap;
      }
    }
  }
  let spreads = [], scrubbed = [], cleanup = [];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

  function frame() {
    const vh = innerHeight;
    // Read everything first, then write, so scrolling stays smooth.
    const jobs = scrubbed.map(([n, kind]) => {
      const r = n.getBoundingClientRect();
      if (kind === 'dark') return () => document.body.dataset.tone = r.top < vh * .62 ? 'dark' : 'light';
      if (r.bottom < -200 || r.top > vh + 200) return null;
      if (kind === 'spread') {
        const room = document.documentElement.scrollHeight - vh - scrollY;   // finish even at the page end
        const p = clamp((vh - r.top) / (vh * .62));
        return () => n.style.setProperty('--s', room < 4 ? 1 : p * p * (3 - 2 * p));
      }
      if (kind === 'drift') return () => n.style.setProperty('--p', clamp(-(r.top - 70) / r.height));
      if (kind === 'settle') return () => n.style.setProperty('--p', clamp((vh - r.top) / (vh * .9)));
    });
    jobs.forEach(j => j && j());
  }
  let queued = false, lastY = 0;
  function onScroll() {
    const h = $('#header'), y = scrollY;
    if (Math.abs(y - lastY) > 6) { h.classList.toggle('away', y > lastY && y > 160 && !editing); lastY = y; }
    if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; frame(); }); }
  }
  function animate() {
    cleanup.forEach(f => f()); cleanup = []; spreads = []; scrubbed = [];
    const dark = $('[data-dark]');
    if (/^project/.test(page)) document.body.dataset.tone = 'dark';
    else if (dark) scrubbed.push([dark, 'dark']);
    else document.body.dataset.tone = 'light';

    if (editing) { frame(); return; }   // plain, still text while typing

    $$('[data-spread]').forEach(n => {
      split(n, n.hasAttribute('data-letters')); spreads.push(n);
      if (calm) n.style.setProperty('--s', 1);
      else if (n.dataset.spread === 'scroll') scrubbed.push([n, 'spread']);
    });
    $$('[data-hover-spread] .spread').forEach(n => { split(n); spreads.push(n); });
    spreads.forEach(measure);
    if (!calm) {
      $$('[data-drift]').forEach(n => scrubbed.push([n, 'drift']));
      $$('[data-settle]').forEach(n => scrubbed.push([n, 'settle']));
      const s = $('.statement');
      if (s) {
        split(s); const us = $$('.u', s);
        us.forEach((u, i) => u.style.setProperty('--i', (i / us.length).toFixed(3)));
        // Fill in word by word on arrival
        let t0; const step = t => { t0 = t0 || t; const p = clamp((t - t0 - 250) / 1500); s.style.setProperty('--p', p); if (p < 1 && s.isConnected) requestAnimationFrame(step); };
        s.style.setProperty('--p', 0); requestAnimationFrame(step);
      }
      const io = new IntersectionObserver(es => es.forEach(e => {
        if (e.isIntersecting) { e.target.classList.remove('wait'); io.unobserve(e.target); }
      }), { rootMargin: '0px 0px -8% 0px' });
      $$('.reveal').forEach(n => { n.classList.add('wait'); io.observe(n); });
      cleanup.push(() => io.disconnect());
      requestAnimationFrame(() => requestAnimationFrame(() =>
        $$('[data-spread=load]').forEach(n => { n.classList.add('timed'); n.style.setProperty('--s', 1); })));
    }
    frame();
  }
  const remeasure = () => { spreads.forEach(measure); frame(); };

  /* ---------- draw ---------- */
  function render() {
    header();
    $('#main').replaceChildren(...{ home, about, projects, project: detail, resume }[page]().filter(Boolean));
    footer();
    const here = page === 'project' && C.projects.find(p => p.id === param('p'));
    const label = { about: C.site.navAbout, resume: C.site.navResume, projects: folder() ? folder().title : C.site.navProjects, project: here ? here.title : C.site.navProjects }[page];
    document.title = label ? `${label} | ${C.site.name}` : C.site.name;
    $('meta[name=description]').content = C.site.description || '';
    animate();
  }

  addEventListener('scroll', onScroll, { passive: true });
  let wide = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; remeasure(); } else frame(); });
  if (document.fonts) document.fonts.ready.then(remeasure);

  window.Site = {
    el, safeUrl, embedUrl, pageOf, listOf, folder, normalize, fits, inside, toRows, fromRows, render, page,
    get content() { return C; }, set content(v) { C = v; },
    get editing() { return editing; }, set editing(v) { editing = v; },
    set resolve(f) { resolve = f; }
  };

  normalize(C);
  let wantsEdit = location.hash === '#edit';
  try {
    if (wantsEdit) { sessionStorage.setItem('portfolio-edit', '1'); history.replaceState(null, '', location.pathname + location.search); }
    wantsEdit = wantsEdit || sessionStorage.getItem('portfolio-edit') === '1';
  } catch (e) { /* storage blocked */ }
  if (wantsEdit) {
    document.head.append(el('link', { rel: 'stylesheet', href: 'editor.css?v=20261230h' }));
    document.body.append(el('script', { src: 'editor.js?v=20261230h' }));
  } else render();
})();
