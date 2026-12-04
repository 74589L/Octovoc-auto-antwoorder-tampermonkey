// ==UserScript==
// @name         OctoVoc antwoorden
// @match        https://www.octovoc.be/*
// @match        https://octovoc.be/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  let words = [], currentId = null, auto = true, cooldown = 0;
  let sleutel = '', foutNu = false;
  const alreadyFout = new Set();   // ids that already received an intentional error

  const isStart = u => typeof u === 'string' && u.includes('/student/') && /\/start(\?|$)/.test(u);
  const RX = /[.*+?^${}()|[\]\\]/g;

  const sentenceRe = s => {
    const t = String(s).replace(/\s+/g, ' ').trim();
    if (!t.includes('*')) return null;
    const esc = t.replace(RX, '\\$&');
    const body = esc.replace(/\\\*([^\\*]+)\\\*/g, (m, inner) => `(?:_{2,}[\\p{L}]*|${inner})`);
    try { return new RegExp(body, 'iu'); } catch { return null; }
  };

  const build = w => ({
    ...w,
    _re: Object.values(w).filter(v => typeof v === 'string' && v.includes('*')).map(sentenceRe).filter(Boolean)
  });

  const absorb = d => {
    const l = d && (d.battery_words || d.words);
    if (!Array.isArray(l)) return;
    words = l.filter(w => w && w.id && w.word && w.meaning).map(build);
    currentId = (d.current_word && d.current_word.id) || null;
    alreadyFout.clear();          // new list → reset error tracking
    renderList();
  };

  const oOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u, ...r) {
    if (isStart(u)) {
      this.addEventListener('load', () => {
        try { absorb(JSON.parse(this.responseText)); } catch {}
      });
    }
    return oOpen.call(this, m, u, ...r);
  };

  const oFetch = window.fetch;
  window.fetch = async function (...a) {
    const res = await oFetch.apply(this, a);
    try {
      const u = typeof a[0] === 'string' ? a[0] : (a[0] && a[0].url) || '';
      if (isStart(u)) res.clone().json().then(absorb).catch(() => {});
    } catch {}
    return res;
  };

  const esc = s => String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s || '').replace(/\s+/g, ' ').trim();

  const promptText = () => {
    const candidates = [
      '.exercise-sentence',
      '.sentence',
      '[class*="sentence"]',
      '.exercise-prompt',
      '.prompt',
      'h1, h2, h3, .question, .opdracht'
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el) {
        const t = norm(el.textContent);
        if (t.length > 3) return t;
      }
    }
    const root = (document.querySelector('#root') || document.body).cloneNode(true);
    root.querySelectorAll('li, button, input, select, textarea, nav, header, footer, script, style, #ov-hack').forEach(n => n.remove());
    return norm(root.textContent || '');
  };

  const findWord = () => {
    const txt = promptText();
    if (!txt) return null;
    let best = null, score = 0;
    for (const w of words) {
      for (const re of w._re) {
        const m = txt.match(re);
        if (m && m[0].length > score) {
          best = w;
          score = m[0].length;
        }
      }
    }
    if (!best && currentId) best = words.find(x => x.id === currentId) || null;
    return best;
  };

  const setVal = (el, v) => {
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value') ||
                  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
    if (proto && proto.set) proto.set.call(el, v);
    else el.value = v;

    ['input', 'change', 'blur', 'keyup', 'keydown'].forEach(type => {
      el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    });
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: v }));
  };

  const clickSubmit = (inp) => {
    const form = inp.form || inp.closest('form');
    if (form && typeof form.requestSubmit === 'function') {
      form.requestSubmit();
      return true;
    }
    const btn = document.querySelector(
      'button[type="submit"], .btn-primary, .submit, button.controleer, button.ok, [class*="submit"], [class*="check"]'
    ) || (form && form.querySelector('button, input[type="submit"]'));
    if (btn) {
      btn.click();
      return true;
    }
    return false;
  };

  const solve = (w, fout) => {
    const inp = document.querySelector('input.exercise-input') ||
                document.querySelector('input[placeholder*="woord" i]') ||
                document.querySelector('input[type="text"]') ||
                document.querySelector('textarea');

    if (inp && !inp.disabled && !inp.readOnly) {
      if (inp.value && norm(inp.value) === norm(w.word) && !fout) return null;

      let antwoord = w.word;
      if (fout) {
        const rest = words.filter(x => x.word !== w.word);
        if (rest.length) antwoord = rest[Math.floor(Math.random() * rest.length)].word;
      }
      setVal(inp, antwoord);
      clickSubmit(inp);

      if (fout) {
        alreadyFout.add(w.id);          // mark so we never err on this id again
        foutNu = false;                 // force next attempt correct
        setTimeout(() => {
          const doel = document.querySelector('.exercise-sentence') || document.body;
          doel.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true }));
        }, 700);
      }
      return (fout ? 'fout getypt: ' : 'getypt: ') + antwoord;
    }

    // Multiple choice
    const lis = [...document.querySelectorAll('li, .option, [role="option"], .choice, .antwoord')];
    if (!lis.length) return null;

    const idx = v => lis.findIndex(li => norm(li.textContent).toLowerCase() === norm(v).toLowerCase());
    const iWoord = idx(w.word);
    const iBet = idx(w.meaning);
    const goed = iWoord >= 0 ? iWoord : (iBet >= 0 ? iBet : -1);
    if (goed < 0) return null;

    let keuze = goed;
    if (fout) {
      const rest = lis.map((_, i) => i).filter(i => i !== goed);
      if (rest.length) keuze = rest[Math.floor(Math.random() * rest.length)];
    }
    lis[keuze].click();

    if (fout) {
      alreadyFout.add(w.id);
      foutNu = false;
    }
    return (fout ? 'fout: ' : 'gekozen: ') + norm(lis[keuze].textContent);
  };

  // UI
  const box = document.createElement('div');
  box.id = 'ov-hack';
  box.innerHTML = `<style>
    #ov-hack{position:fixed;right:12px;bottom:12px;z-index:2147483647;width:300px;max-height:55vh;display:flex;
      flex-direction:column;font:12px/1.4 system-ui,sans-serif;background:#101018ee;color:#e9e9f2;
      border:1px solid #2c2c3a;border-radius:10px;box-shadow:0 8px 30px #0008;overflow:hidden;user-select:none}
    #ov-hack header{display:flex;gap:6px;align-items:center;padding:6px 8px;background:#191924;cursor:move;font-weight:700}
    #ov-hack button{font:inherit;padding:3px 7px;border-radius:6px;border:1px solid #3a3a4d;background:#22222f;color:#e9e9f2;cursor:pointer}
    #ov-hack button.on{background:#1f7a4d;border-color:#2f9d66}
    #ov-hack .cfg{display:flex;gap:4px;align-items:center;padding:0 8px 6px;color:#8a8aa0}
    #ov-hack .cfg input{width:46px;font:inherit;padding:1px 4px;border-radius:4px;border:1px solid #3a3a4d;background:#18181f;color:#e9e9f2}
    #ov-hack .now{padding:6px 8px;border-bottom:1px solid #24242f;white-space:pre-wrap}
    #ov-hack .meta{padding:0 8px 6px;color:#8a8aa0}
    #ov-hack ul{margin:0;padding:4px 8px 8px;overflow:auto;list-style:none}
    #ov-hack li{padding:2px 0;border-bottom:1px dotted #24242f}
    #ov-hack b{color:#7ee2a8}
  </style>
  <header><span>OctoVoc antwoorden</span><button id="ov-auto" class="on">auto: aan</button></header>
  <div class="cfg">fout <input id="ov-min" type="number" min="0" max="100" step="1" value="0"> – <input id="ov-max" type="number" min="0" max="100" step="1" value="0"> %</div>
  <div class="now" id="ov-now">wacht op oefening…</div>
  <div class="meta" id="ov-meta"></div>
  <ul id="ov-list"></ul>`;

  const mount = () => {
    if (document.body) {
      if (!document.getElementById('ov-hack')) document.body.appendChild(box);
    } else setTimeout(mount, 40);
  };
  mount();

  const nowEl = box.querySelector('#ov-now');
  const metaEl = box.querySelector('#ov-meta');
  const listEl = box.querySelector('#ov-list');
  const minEl = box.querySelector('#ov-min');
  const maxEl = box.querySelector('#ov-max');

  const bewaar = () => {
    try {
      localStorage.setItem('ov_fout', JSON.stringify([+minEl.value || 0, +maxEl.value || 0]));
      localStorage.setItem('ov_auto', auto ? '1' : '0');
    } catch {}
  };

  try {
    const opgeslagen = JSON.parse(localStorage.getItem('ov_fout') || 'null');
    if (Array.isArray(opgeslagen)) {
      minEl.value = opgeslagen[0];
      maxEl.value = opgeslagen[1];
    }
    const a = localStorage.getItem('ov_auto');
    if (a === '0') {
      auto = false;
      const btn = box.querySelector('#ov-auto');
      btn.textContent = 'auto: uit';
      btn.classList.remove('on');
    }
  } catch {}

  minEl.addEventListener('change', () => {
    if (+minEl.value > +maxEl.value) maxEl.value = minEl.value;
    bewaar();
  });
  maxEl.addEventListener('change', () => {
    if (+maxEl.value < +minEl.value) minEl.value = maxEl.value;
    bewaar();
  });

  const renderList = () => {
    listEl.innerHTML = words.map(w => `<li><b>${esc(w.word)}</b> — ${esc(w.meaning)}</li>`).join('');
  };

  box.querySelector('#ov-auto').onclick = e => {
    auto = !auto;
    e.target.textContent = 'auto: ' + (auto ? 'aan' : 'uit');
    e.target.classList.toggle('on', auto);
    bewaar();
  };

  // drag
  (() => {
    const h = box.querySelector('header');
    let sx, sy, ox, oy, drag = false;
    h.addEventListener('pointerdown', e => {
      if (e.target.tagName === 'BUTTON') return;
      drag = true;
      sx = e.clientX; sy = e.clientY;
      const r = box.getBoundingClientRect();
      ox = r.left; oy = r.top;
      box.style.right = 'auto';
      box.style.bottom = 'auto';
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', e => {
      if (!drag) return;
      box.style.left = (ox + e.clientX - sx) + 'px';
      box.style.top = (oy + e.clientY - sy) + 'px';
    });
    h.addEventListener('pointerup', () => { drag = false; });
  })();

  window.__ovDebug = () => ({
    woorden: words.length,
    herkend: findWord()?.word || null,
    zin: promptText(),
    fout: foutNu,
    alreadyFout: [...alreadyFout],
    currentId
  });

  setInterval(() => {
    const zin = promptText();
    const w = findWord();

    if (w) {
      const k = w.id + '|' + zin;
      if (k !== sleutel) {
        sleutel = k;
        if (alreadyFout.has(w.id)) {
          foutNu = false;                 // already erred once → always correct now
        } else {
          const a = +minEl.value || 0;
          const b = +maxEl.value || 0;
          const kans = Math.min(a, b) + Math.random() * Math.abs(b - a);
          foutNu = Math.random() * 100 < kans;
        }
      }
      currentId = w.id;
      nowEl.innerHTML = `<b>${esc(w.word)}</b>\n${esc(w.meaning)}`;
      const mode = document.querySelector('input.exercise-input, input[placeholder*="woord" i], input[type="text"]') ? 'typen' : 'klikken';
      metaEl.textContent = `id ${w.id} · ${words.length} woorden · ${mode}` + (alreadyFout.has(w.id) ? ' · al 1× fout' : '');
    } else if (words.length) {
      metaEl.textContent = 'geen vraag herkend (game-modus?)';
    }

    if (!auto || !w || Date.now() < cooldown) return;

    const r = solve(w, foutNu);
    if (r) {
      cooldown = Date.now() + (foutNu ? 2200 : 1600);  // slightly longer after intentional error
      nowEl.textContent = r;
    }
  }, 250);
})();
