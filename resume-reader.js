/* Reads a resume PDF in the browser and sorts it into sections and entries.
   Only edit mode loads this. Nothing is sent anywhere. */
import * as pdfjs from './pdf-reader.js';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf-worker.js', import.meta.url).href;

const BULLET = /^\s*[•●▪■◦○‣⁃∙·➢➤*\uf0b7\u2013\u2014-]\s*(?=\S)/;
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|spring|summer|fall|autumn|winter)\\.?';
const POINT = `(?:(?:expected|anticipated|graduating|class of)\\s+)?(?:${MONTH},?\\s*(?:\\d{4}|['’]\\d{2})?|\\d{1,2}/\\d{2,4}|(?:19|20)\\d{2})`;
const DATE = new RegExp(`(?:^|[\\s,|(])(${POINT}(?:\\s*(?:[-–—]|to)\\s*(?:${POINT}|present|current|now|ongoing))?)\\)?\\s*$`, 'i');
const HEADS = /^(education|(?:\w+ )?(?:&|and)?\s*(?:work|professional|relevant|research|teaching|leadership|industry|engineering|technical|volunteer|project|design)?\s*(?:experience|employment)s?|work history|(?:\w+ )?projects?|(?:\w+ )?skills?(?: (?:&|and) \w+)*|leadership.*|activities.*|extracurricular.*|awards.*|honou?rs.*|achievements.*|publications?.*|presentations?.*|(?:relevant )?coursework|certifications?.*|summary|profile|objective|interests.*|volunteer.*|languages|research|involvement|about me)$/i;
const CONTACT = /@|linkedin|github\.|https?:|www\.|\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/i;

const tidy = t => t.replace(/[\u00a0\s]+/g, ' ').replace(/\s+([,.;:)])/g, '$1').trim();
const same = (a, b, d) => Math.abs(a - b) <= d;

async function lines(buffer) {
  const doc = await pdfjs.getDocument({ data: buffer, isEvalSupported: false }).promise;
  const out = [];
  for (let n = 1; n <= Math.min(doc.numPages, 6); n++) {
    const page = await doc.getPage(n);
    await page.getOperatorList();                     // loads the font names
    const bold = {};
    const isBold = id => {
      if (!(id in bold)) { try { bold[id] = /bold|black|heavy|semi|demi|CMBX/i.test(page.commonObjs.get(id).name || ''); } catch (e) { bold[id] = false; } }
      return bold[id];
    };
    const items = (await page.getTextContent()).items.filter(i => i.str && i.str.trim() && Math.abs(i.transform[1]) < .1)
      .map(i => ({ t: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.hypot(i.transform[2], i.transform[3]) || i.height || 10, b: isBold(i.fontName) }));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const i of items) {
      const r = rows.find(r => same(r.y, i.y, Math.min(r.h, i.h) * .45));
      if (r) { r.items.push(i); r.h = Math.max(r.h, i.h); } else rows.push({ y: i.y, h: i.h, items: [i] });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      const parts = []; let end = null;               // a wide gap splits a line into left and right
      for (const i of r.items) {
        const gap = end === null ? 0 : i.x - end, p = parts[parts.length - 1];
        const afterBullet = parts.length === 1 && p.t.trim().length === 1;
        if (!p || (gap > r.h * 2.2 && !afterBullet)) parts.push({ t: i.t, x: i.x });
        else p.t += (gap > r.h * .14 || afterBullet ? ' ' : '') + i.t;
        end = i.x + i.w;
      }
      const chars = r.items.reduce((a, i) => a + i.t.length, 0);
      out.push({ page: n, y: r.y, h: r.h, x: r.items[0].x, end, b: r.items[0].b, allBold: r.items.reduce((a, i) => a + (i.b ? i.t.length : 0), 0) > chars * .8, parts: parts.map(p => ({ t: tidy(p.t), x: p.x })), text: tidy(parts.map(p => p.t).join('  ')) });
    }
  }
  return out;
}

function takeDate(line) {                             // pull a date off the end of a line
  const parts = line.parts.map(p => p.t).filter(Boolean);
  const m = DATE.exec(parts[parts.length - 1] || '');
  if (!m) return { left: parts, date: '' };
  const rest = tidy(parts.pop().slice(0, m.index).replace(/[\s,|(–—-]+$/, ''));
  if (rest) parts.push(rest);
  return { left: parts, date: tidy(m[1]) };
}
const title = t => t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s/&-])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bAnd\b/g, 'and') : t;
const sentence = t => { t = tidy(t); return t && !/[.!?…]$/.test(t) ? t.replace(/[;,:]$/, '') + '.' : t; };

// Short version: the first points of an entry, up to about 45 words
export function brief(points) {
  const out = []; let words = 0;
  for (const p of points) {
    const n = p.split(' ').length;
    if (out.length && (out.length >= 3 || words + n > 45)) break;
    out.push(sentence(p)); words += n;
  }
  return out.join(' ');
}

function isHead(l, body) {
  if (l.parts.length > 1 || l.text.length > 48 || BULLET.test(l.text) || CONTACT.test(l.text)) return false;
  const t = l.text.replace(/[:\s]+$/, '').replace(/^(?:[A-Z] ){2,}[A-Z]$/, m => m.replace(/ /g, ''));
  if (DATE.test(t) && !HEADS.test(t)) return false;
  if (HEADS.test(t)) return t === t.toUpperCase() || l.allBold || l.h > body * 1.08;
  return t === t.toUpperCase() && /[A-Z]{4}/.test(t) && !/[,.\d]/.test(t) && (l.allBold || l.h > body * 1.08);
}

function entries(ls) {
  const list = []; let cur = null, last = null, right = Math.max(...ls.map(l => l.end));
  const plain = !ls.some(l => takeDate(l).date);      // skills, interests and so on
  const open = () => { cur = { heads: [], points: [] }; list.push(cur); };
  for (const l of ls) {
    const bullet = BULLET.test(l.text), text = bullet ? l.text.replace(BULLET, '') : l.text, d = takeDate(l);
    const wraps = last && last.page === l.page && last.end > right - (right - ls[0].x) * .22;
    if (plain) {
      const m = /^([^:]{2,40}):\s*(.*)$/.exec(text);
      if (m) { open(); cur.name = m[1]; if (m[2]) cur.points.push(m[2]); last = { ...l, kind: 'point' }; continue; }
      if (cur && !bullet && last && last.kind === 'point' && (cur.name || wraps) && !(l.b && !last.b)) { cur.points[cur.points.length - 1] = tidy((cur.points[cur.points.length - 1] || '') + ' ' + text); last = { ...l, kind: 'point' }; continue; }
      if (!bullet && l.b && !l.allBold === false) { open(); cur.name = text; last = { ...l, kind: 'head' }; continue; }
      if (!cur) open();
      cur.points.push(text); last = { ...l, kind: 'point' }; continue;
    }
    if (bullet) { if (!cur) open(); cur.points.push(text); last = { ...l, kind: 'point', textX: l.parts[0].x + 4 }; continue; }
    // Some PDFs draw their bullets as shapes, so an indented line with no date is a point too
    if (cur && !d.date && l.parts.length === 1 && !l.b && l.x > ls[0].x + 7) {
      const i = cur.points.length - 1;
      if (i >= 0 && wraps && last.kind === 'point') cur.points[i] += (/[a-z]-$/.test(cur.points[i]) ? '' : ' ') + text;
      else cur.points.push(text);
      last = { ...l, kind: 'point' }; continue;
    }
    const dated = cur && cur.heads.some(h => h.date);
    if (last && last.kind === 'point' && !d.date && l.parts.length === 1 && !l.b && wraps) {
      const i = cur.points.length - 1, prev = cur.points[i];
      cur.points[i] = /[a-z]-$/.test(prev) ? prev + text : prev + ' ' + text; last = { ...l, kind: 'point' }; continue;
    }
    const full = cur && cur.heads.length >= 2;
    if (!cur || (cur.points.length && (d.date || l.b || l.parts.length > 1)) || (d.date && dated) || (l.b && full)) open();
    else if (cur.points.length || (full && !d.date) || (cur.heads.length && dated && l.text.length > 90) || /^(relevant |selected )?(coursework|courses|gpa|honou?rs|awards|minor)\b/i.test(text)) {
      cur.points.push(text); last = { ...l, kind: 'point' }; continue;
    }
    cur.heads.push({ left: d.left, date: d.date, b: l.b }); last = { ...l, kind: 'head' };
  }
  return list.map(e => {
    if (e.name) return { title: e.name, place: '', date: '', points: e.points };
    let hs = e.heads, main = hs.find(h => h.date) || hs[0];
    // "School ... date" above "Degree" keeps the bold line first
    let name = '', place = [];
    if (main) {
      const left = [...main.left]; name = left.shift() || ''; place = left;
      const others = hs.filter(h => h !== main).flatMap(h => h.left);
      place = [...others, ...place];
      if (!name && place.length) name = place.shift();
      const cutAt = / \| | [–—] /.exec(name);
      if (cutAt && !others.length) { place.unshift(name.slice(cutAt.index + cutAt[0].length)); name = name.slice(0, cutAt.index); }
      const degree = /\b(bachelor|master|b\.?s\.?|m\.?s\.?|b\.?a\.?|ph\.?d|diploma|degree)\b/i;
      if (!degree.test(name) && place.length && degree.test(place[0])) { const t = name; name = place[0]; place[0] = t; }
    }
    return { title: name, place: place.join(', '), date: (hs.find(h => h.date) || {}).date || '', points: e.points };
  }).filter(e => e.title || e.points.length);
}

export async function readResume(file) {
  const ls = await lines(new Uint8Array(await file.arrayBuffer()));
  if (ls.reduce((a, l) => a + l.text.length, 0) < 80) return [];
  const sizes = ls.map(l => l.h).sort((a, b) => a - b), body = sizes[sizes.length >> 1];
  const sections = []; let cur = null;
  for (const l of ls) {                               // everything above the first heading is name and contact details
    if (isHead(l, body)) { cur = { title: title(l.text.replace(/[:\s]+$/, '')), lines: [] }; sections.push(cur); }
    else if (cur && !/^(page )?\d+( of \d+)?$/i.test(l.text)) cur.lines.push(l);
  }
  return sections.filter(s => s.lines.length).map(s => ({
    title: s.title,
    entries: entries(s.lines).map(e => {
      const points = e.points.map(sentence), text = brief(e.points), all = points.join(' ');
      return { title: e.title, place: e.place, date: e.date, text, ...(all !== text ? { full: all } : {}) };
    })
  }));
}
