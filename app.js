'use strict';
/* Ask 588 client-side BM25 — replicates ask.py scoring exactly. */
const STOP = new Set('the a an of in on and or to for with is are was were be by at from as it its this that these those what how why when which who does do did can'.split(' '));
function tok(s) {
  return (String(s).toLowerCase().match(/[a-z0-9]+/g) || [])
    .filter(w => !STOP.has(w) && w.length > 1);
}
/* index: {meta, terms:{t:[idf,[delta,tf,...]]}, dl:[], pp:[]}; papers: array.
   Returns top-k [{score, passage, paper}] one per paper, ask.py order. */
function scoreQuery(index, papers, q, k) {
  k = k || 8;
  const qt = tok(q), avg = index.meta.avgdl, scores = new Map();
  for (const t of qt) {
    const e = index.terms[t]; if (!e) continue;
    const idf = e[0], post = e[1]; let doc = 0;
    for (let i = 0; i < post.length; i += 2) {
      doc += post[i]; const tf = post[i + 1];
      const s = idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * index.dl[doc] / avg));
      scores.set(doc, (scores.get(doc) || 0) + s);
    }
  }
  // Title boost +2 per query term in title, applied to every passage of the
  // paper (ask.py). Equal for all its passages, so add to scored ones and,
  // for title-only papers, seed their last passage (ask.py tie-break: the
  // highest passage index wins among equal scores).
  const lastPassage = new Array(papers.length).fill(-1);
  index.pp.forEach((p, i) => { lastPassage[p] = i; });
  papers.forEach((paper, pi) => {
    const title = tok(paper.title);
    const boost = 2.0 * qt.filter(t => title.includes(t)).length;
    if (!boost) return;
    let any = false;
    for (const doc of scores.keys()) if (index.pp[doc] === pi) { scores.set(doc, scores.get(doc) + boost); any = true; }
    if (!any && lastPassage[pi] >= 0) scores.set(lastPassage[pi], boost);
  });
  const ranked = [...scores.entries()]
    .filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const seen = new Set(), out = [];
  for (const [doc, s] of ranked) {
    const pi = index.pp[doc];
    if (seen.has(pi)) continue;
    seen.add(pi); out.push({ score: s, passage: doc, paper: papers[pi] });
    if (out.length >= k) break;
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = { tok, scoreQuery };

if (typeof document !== 'undefined') {
  const $ = id => document.getElementById(id);
  let papers = null, index = null, loading = null;
  const chunkCache = new Map();

  async function fetchGz(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(url + ' ' + r.status);
    const stream = new Blob([await r.arrayBuffer()]).stream()
      .pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }
  async function loadIndex() {
    if (index) return index;
    if (!loading) loading = (async () => {
      $('status').textContent = 'Loading search index (2.4 MB, first search only)…';
      index = await fetchGz('search.json.gz');
      $('status').textContent = '';
      return index;
    })();
    return loading;
  }
  async function passageText(i) {
    const c = Math.floor(i / index.meta.chunk);
    if (!chunkCache.has(c))
      chunkCache.set(c, fetchGz('texts-' + String(c).padStart(2, '0') + '.json.gz'));
    const texts = await chunkCache.get(c);
    return texts[i - c * index.meta.chunk];
  }
  function badge(p) {
    if (p.coverage === 'full-text') return '';
    if (p.coverage.includes('companion'))
      return '<span class="badge">abstract-only · English companion-paper abstract</span>';
    if (p.coverage.includes('abstract'))
      return '<span class="badge">abstract-only · English abstract</span>';
    return '<span class="badge">metadata-only</span>';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  async function search(q) {
    q = q.trim(); if (!q) return;
    const box = $('results'); box.innerHTML = '';
    try {
      await loadIndex();
      const hits = scoreQuery(index, papers, q, 8);
      if (!hits.length) {
        box.innerHTML = '<p class="none">No passage matched. Try fewer or different keywords — search is exact-word, English only.</p>';
        return;
      }
      const texts = await Promise.all(hits.map(h => passageText(h.passage)));
      box.innerHTML = hits.map((h, i) => {
        const p = h.paper, links = [];
        if (p.audiobook) links.push(`<a href="${esc(p.audiobook)}">🎧 Audiobook</a>`);
        if (p.va) links.push(`<a href="${esc(p.va)}">🎬 Video abstract</a>`);
        if (p.doi) links.push(`<a href="https://doi.org/${esc(p.doi)}">DOI ${esc(p.doi)}</a>`);
        if (p.usf) links.push(`<a href="${esc(p.usf)}">📄 Publications page</a>`);
        return `<article class="hit">
          <h2>No. ${p.no} (${esc(p.year)}) ${esc(p.title)} ${badge(p)}</h2>
          <blockquote>“${esc(texts[i])}”</blockquote>
          <p class="links">${links.join(' · ')}</p></article>`;
      }).join('');
    } catch (e) {
      $('status').textContent = '';
      box.innerHTML = '<p class="none">Could not load the search index (' + esc(e.message) +
        '). A current browser is required.</p>';
    }
  }
  document.addEventListener('DOMContentLoaded', async () => {
    try {
      papers = await (await fetch('papers.json')).json();
      $('count').textContent = papers.length;
    } catch (e) { /* count stays as fallback text */ }
    $('form').addEventListener('submit', e => { e.preventDefault(); search($('q').value); });
    document.querySelectorAll('.ex').forEach(b =>
      b.addEventListener('click', () => { $('q').value = b.textContent; search(b.textContent); }));
    const pre = new URLSearchParams(location.search).get('q');
    if (pre) { $('q').value = pre; search(pre); }
  });
}
