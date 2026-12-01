(() => {
'use strict';

/* ================= 常量 & 工具 ================= */
const PARAMS = new URLSearchParams(location.search);
const DURATIONS = [60, 180, 300];                 // 1 / 3 / 5 分钟（秒）
const SPEEDS = [9000, 6500, 4500, 3000];          // 单词从顶部落到底部所需毫秒
const $ = s => document.querySelector(s);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const store = {
  get(k, d) { try { const v = localStorage.getItem('toeic_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('toeic_' + k, JSON.stringify(v)); } catch (e) {} }
};
const WORDS = TOEIC_WORDS;
const WORD_MAP = new Map(WORDS.map(w => [w.en, w]));

/* ================= 错题本存储（连续答对 2 次移出） ================= */
const Book = {
  load() {
    const raw = store.get('wrongBook', []);
    if (!Array.isArray(raw)) return [];
    const seen = new Set(), out = [];
    for (const item of raw) {
      const en = typeof item === 'string' ? item : item && item.en;
      const streak = typeof item === 'object' && item ? Math.max(0, +item.streak || 0) : 0;
      if (en && WORD_MAP.has(en) && !seen.has(en)) { seen.add(en); out.push({ en, streak }); }
    }
    return out;
  },
  save(list) { store.set('wrongBook', list); },
  recordWrong(en) {
    const list = this.load().filter(x => x.en !== en);
    list.unshift({ en, streak: 0 });
    this.save(list.slice(0, 500));
  },
  recordRight(en) {
    const list = this.load();
    const item = list.find(x => x.en === en);
    if (!item) return false;
    item.streak++;
    if (item.streak >= 2) {
      this.save(list.filter(x => x.en !== en));
      return true;  // 已移除
    }
    this.save(list);
    return false;
  },
  remove(en) { this.save(this.load().filter(x => x.en !== en)); },
  clear() { this.save([]); }
};

/* ================= 发音（兼容手机） ================= */
const SILENT = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
const Speech = {
  mode: store.get('voice', 'auto'),               // auto | system | online
  synthOK: 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window,
  voice: null, voicesLoaded: false, failCount: 0, seq: 0, log: [],
  audio: new Audio(),
  init() {
    this.audio.preload = 'auto';
    if (!this.synthOK) return;
    const load = () => {
      const vs = speechSynthesis.getVoices();
      if (!vs.length) return;
      this.voicesLoaded = true;
      const en = vs.filter(v => /^en([-_]|$)/i.test(v.lang));
      const us = en.filter(v => /en[-_]US/i.test(v.lang));
      const good = /(Samantha|Google US English|Aria|Jenny|Zira|Natural|Enhanced|Premium|Ava|Allison)/i;
      this.voice = us.find(v => good.test(v.name)) || us.find(v => v.localService) || us[0] ||
                   en.find(v => good.test(v.name)) || en[0] || null;
    };
    load();
    if (speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', load);
    else speechSynthesis.onvoiceschanged = load;
  },
  unlock() {
    if (this.synthOK) {
      try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; u.lang = 'en-US'; speechSynthesis.speak(u); } catch (e) {}
    }
    try {
      this.audio.muted = true; this.audio.src = SILENT;
      const p = this.audio.play();
      const reset = () => { this.audio.muted = false; };
      if (p) p.then(reset, reset); else reset();
    } catch (e) {}
  },
  useSystem() {
    if (!this.synthOK || this.mode === 'online') return false;
    if (this.mode === 'system') return true;
    if (this.failCount >= 2) return false;
    if (this.voicesLoaded && !this.voice) return false;
    return true;
  },
  speak(text) {
    const clean = String(text || '').replace(/\*/g, '').trim();
    if (!clean) return;
    this.log.push(clean);
    if (this.useSystem()) this.speakSystem(clean); else this.speakOnline(clean);
  },
  speakSystem(text) {
    const s = speechSynthesis, id = ++this.seq;
    try { s.cancel(); } catch (e) {}
    this.audio.pause();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = (this.voice && this.voice.lang) || 'en-US';
    if (this.voice) u.voice = this.voice;
    u.rate = 0.9; u.pitch = 1; u.volume = 1;
    let started = false;
    u.onstart = () => { started = true; this.failCount = 0; };
    u.onend = () => { started = true; };
    u.onerror = e => {
      if (!started && id === this.seq && e.error !== 'interrupted' && e.error !== 'canceled' && this.mode === 'auto') this.fallback(text);
    };
    setTimeout(() => { try { s.resume(); s.speak(u); } catch (e) { if (this.mode === 'auto') this.fallback(text); } }, 40);
    if (this.mode === 'auto') setTimeout(() => { if (!started && id === this.seq) this.fallback(text); }, 1400);
  },
  fallback(text) {
    this.failCount++;
    try { speechSynthesis.cancel(); } catch (e) {}
    this.speakOnline(text);
  },
  speakOnline(text) {
    const a = this.audio;
    try {
      a.pause(); a.muted = false;
      a.src = 'https://dict.youdao.com/dictvoice?type=2&audio=' + encodeURIComponent(text);
      const p = a.play(); if (p) p.catch(() => {});
    } catch (e) {}
  },
  stop() { try { this.synthOK && speechSynthesis.cancel(); } catch (e) {} this.audio.pause(); }
};
Speech.init();

/* ================= 音效 (WebAudio) ================= */
const Sfx = {
  ctx: null,
  unlock() {
    try {
      if (!this.ctx) { const C = window.AudioContext || window.webkitAudioContext; if (C) this.ctx = new C(); }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) {}
  },
  tone(f, dur, type = 'sine', vol = .12, delay = 0, slide = 0) {
    const c = this.ctx; if (!c) return;
    try {
      const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, f + slide), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + .02);
    } catch (e) {}
  },
  shoot() { this.tone(500, .18, 'triangle', .07, 0, 700); },
  hit() { this.tone(880, .12, 'square', .05); this.tone(1320, .2, 'sine', .08, .05); },
  wrong() { this.tone(220, .3, 'sawtooth', .06, 0, -120); },
  tick() { this.tone(1000, .05, 'sine', .05); },
  go() { this.tone(660, .1, 'sine', .08); this.tone(990, .25, 'sine', .08, .1); },
  win() { [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, .35, 'triangle', .08, i * .12)); },
  lose() { [392, 330, 262].forEach((f, i) => this.tone(f, .35, 'sine', .07, i * .18)); }
};

/* ================= 星空背景 ================= */
(() => {
  const c = $('#stars'), ctx = c.getContext('2d');
  let w, h, stars = [];
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = c.clientWidth; h = c.clientHeight;
    c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stars = Array.from({ length: Math.round(w * h / 4500) }, () => ({
      x: Math.random() * w, y: Math.random() * h, r: rand(.4, 1.6), p: Math.random() * 6.28, s: rand(.01, .04), v: rand(.05, .25)
    }));
  }
  function draw() {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    for (const s of stars) {
      s.p += s.s; s.y += s.v; if (s.y > h) { s.y = 0; s.x = Math.random() * w; }
      ctx.globalAlpha = .35 + .65 * Math.abs(Math.sin(s.p));
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.28); ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  }
  window.addEventListener('resize', resize);
  resize(); draw();
})();

/* ================= 粒子特效（爆炸 / 彩带 / 烟花） ================= */
const FX = (() => {
  const c = $('#fx'), ctx = c.getContext('2d');
  let parts = [], running = false;
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize); resize();
  const COLORS = ['#ffd86f', '#ff6ad5', '#8ec5ff', '#7ee8fa', '#a46bff', '#4ee6a0', '#ff9a3c', '#ffffff'];
  function start() { if (!running) { running = true; requestAnimationFrame(loop); } }
  function loop() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter(p => p.life > 0);
    for (const p of parts) {
      p.life--; const k = p.life / p.max;
      p.vy += p.g; p.vx *= p.drag; p.vy *= p.drag; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.globalAlpha = Math.max(0, Math.min(1, k * 1.5));
      if (p.type === 'ring') {
        ctx.strokeStyle = p.color; ctx.lineWidth = 4 * k + .1;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1 - k) + 6, 0, 6.28); ctx.stroke();
      } else if (p.type === 'conf') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.color; ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * Math.abs(Math.cos(p.rot * 2)) + 1);
        ctx.restore();
      } else {
        ctx.fillStyle = p.color; ctx.shadowColor = p.color; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * k + .3, 0, 6.28); ctx.fill(); ctx.shadowBlur = 0;
      }
    }
    ctx.globalAlpha = 1;
    if (parts.length) requestAnimationFrame(loop); else { running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  }
  function burst(x, y, n = 36, colors = COLORS, power = 7) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, sp = rand(power * .3, power);
      parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: .12, drag: .96, life: 50 + Math.random() * 25 | 0, max: 75,
        size: rand(2, 4.5), color: pick(colors), type: 'spark', rot: 0, vr: 0 });
    }
    parts.push({ x, y, vx: 0, vy: 0, g: 0, drag: 1, life: 26, max: 26, size: 70, color: '#ffe9a8', type: 'ring', rot: 0, vr: 0 });
    start();
  }
  function confetti(n = 160) {
    for (let i = 0; i < n; i++) {
      parts.push({ x: rand(0, innerWidth), y: rand(-innerHeight * .6, -10), vx: rand(-1.5, 1.5), vy: rand(2, 5), g: .05, drag: .995,
        life: 220 + Math.random() * 120 | 0, max: 340, size: rand(7, 13), color: pick(COLORS), type: 'conf', rot: Math.random() * 6, vr: rand(-.2, .2) });
    }
    start();
  }
  function firework() {
    const x = rand(innerWidth * .15, innerWidth * .85), y = rand(innerHeight * .12, innerHeight * .45);
    burst(x, y, 60, [pick(COLORS), '#fff', pick(COLORS)], 9);
  }
  return { burst, confetti, firework, clear() { parts = []; }, get count() { return parts.length; } };
})();

/* ================= 页面切换 & 通用卡片渲染 ================= */
function show(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + name));
}
const overlay = $('#overlay');
let overlayTimer = 0;
function flashOverlay(html, cls, ms) {
  clearTimeout(overlayTimer);
  overlay.innerHTML = `<div class="${cls}">${html}</div>`;
  overlay.classList.add('show');
  return new Promise(r => { overlayTimer = setTimeout(() => { overlay.classList.remove('show'); overlay.innerHTML = ''; r(); }, ms); });
}
function fmtTime(sec) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : String(s);
}
function renderExample(el, text) {
  const parts = String(text || '').split(/(\*[^*]+\*)/g);
  for (const p of parts) {
    if (p.startsWith('*') && p.endsWith('*') && p.length > 2) {
      const m = document.createElement('mark'); m.textContent = p.slice(1, -1); el.appendChild(m);
    } else if (p) {
      el.appendChild(document.createTextNode(p));
    }
  }
}
function buildWordCard(w, opts = {}) {
  const li = document.createElement('li');
  const top = document.createElement('div'); top.className = 'w-top';
  const main = document.createElement('div'); main.className = 'w-main';
  const head = document.createElement('div'); head.className = 'w-head';
  const en = document.createElement('span'); en.className = 'en'; en.textContent = w.en;
  head.appendChild(en);
  if (w.pos) {
    const pos = document.createElement('span'); pos.className = 'pos'; pos.textContent = w.pos;
    head.appendChild(pos);
  }
  if (opts.streak === 1) {
    const st = document.createElement('span'); st.className = 'streak'; st.textContent = '再答对1次移出';
    head.appendChild(st);
  }
  const zh = document.createElement('span'); zh.className = 'zh'; zh.textContent = w.zh;
  main.appendChild(head);
  main.appendChild(zh);
  if (opts.wrong) {
    const pk = document.createElement('span'); pk.className = 'picked';
    pk.textContent = opts.picked ? `你选了：${opts.picked}` : '未作答（掉落）';
    main.appendChild(pk);
  }
  const spk = document.createElement('button'); spk.className = 'spk-btn'; spk.type = 'button'; spk.textContent = '🔊';
  spk.setAttribute('aria-label', '朗读单词');
  top.appendChild(main);
  top.appendChild(spk);
  if (opts.onDelete) {
    const del = document.createElement('button'); del.className = 'del-btn'; del.type = 'button'; del.textContent = '✕';
    del.setAttribute('aria-label', '移出错题本');
    del.addEventListener('click', e => { e.stopPropagation(); opts.onDelete(); });
    top.appendChild(del);
  }
  top.addEventListener('click', () => { Speech.unlock(); Speech.speak(w.en); });
  li.appendChild(top);

  if (w.ex) {
    const exBox = document.createElement('div'); exBox.className = 'w-ex';
    const exBody = document.createElement('div'); exBody.className = 'ex-body';
    const exEn = document.createElement('div'); exEn.className = 'ex-en';
    renderExample(exEn, w.ex);
    exBody.appendChild(exEn);
    if (w.exZh) {
      const exZh = document.createElement('div'); exZh.className = 'ex-zh'; exZh.textContent = w.exZh;
      exBody.appendChild(exZh);
    }
    const exSpk = document.createElement('button'); exSpk.className = 'ex-spk'; exSpk.type = 'button'; exSpk.textContent = '🔊';
    exSpk.setAttribute('aria-label', '朗读例句');
    exSpk.addEventListener('click', e => { e.stopPropagation(); Speech.unlock(); Speech.speak(w.ex); });
    exBox.appendChild(exBody);
    exBox.appendChild(exSpk);
    li.appendChild(exBox);
  }
  return li;
}
function emptyItem(text) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = text; return li; }

/* ================= 开始页 & 错题本 ================= */
let speedIdx = store.get('speed', 1);
let durIdx = store.get('dur', 1);                 // 默认 3 分钟（index 1）
if (durIdx < 0 || durIdx >= DURATIONS.length) durIdx = 1;
$('#wordCount').textContent = WORDS.length;

function refreshHome() {
  $('#bestScore').textContent = store.get('best', 0);
  $('#wrongBookCount').textContent = Book.load().length;
  document.querySelectorAll('#speedGroup button').forEach(b => b.classList.toggle('on', +b.dataset.speed === speedIdx));
  document.querySelectorAll('#durGroup button').forEach(b => b.classList.toggle('on', +b.dataset.dur === durIdx));
  document.querySelectorAll('#voiceGroup button').forEach(b => b.classList.toggle('on', b.dataset.voice === Speech.mode));
}
$('#speedGroup').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  speedIdx = +b.dataset.speed; store.set('speed', speedIdx); refreshHome();
});
$('#durGroup').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  durIdx = +b.dataset.dur; store.set('dur', durIdx); refreshHome();
});
$('#voiceGroup').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  Speech.mode = b.dataset.voice; Speech.failCount = 0; store.set('voice', Speech.mode); refreshHome();
  Speech.unlock(); setTimeout(() => Speech.speak('Hello'), 120);
});
$('#btnTest').addEventListener('click', () => { Speech.unlock(); Sfx.unlock(); setTimeout(() => Speech.speak(pick(WORDS).en), 120); });

function renderBook() {
  const list = Book.load();
  $('#bookCount').textContent = list.length;
  $('#btnBookClear').disabled = !list.length;
  $('#btnBookPlay').disabled = !list.length;
  const ul = $('#bookList'); ul.innerHTML = '';
  if (!list.length) {
    ul.appendChild(emptyItem('错题本是空的，继续保持！✨'));
    return;
  }
  for (const item of list) {
    const w = WORD_MAP.get(item.en);
    if (!w) continue;
    ul.appendChild(buildWordCard(w, {
      streak: item.streak,
      onDelete: () => { Book.remove(item.en); renderBook(); refreshHome(); }
    }));
  }
}
$('#btnBook').addEventListener('click', () => { renderBook(); show('book'); });
$('#btnBookBack').addEventListener('click', () => { Speech.stop(); show('start'); refreshHome(); });
$('#btnBookClear').addEventListener('click', () => {
  if (!Book.load().length) return;
  if (confirm('确定要清空所有错题吗？')) { Book.clear(); renderBook(); refreshHome(); }
});
$('#btnBookPlay').addEventListener('click', () => {
  if (!Book.load().length) return;
  startGame('book');
});
refreshHome();

/* ================= 游戏核心 ================= */
const field = $('#field');
const opts = [$('#opt0'), $('#opt1')];
const elScore = $('#score'), elCombo = $('#combo'), elTime = $('#time'), elHits = $('#hits'), timerBar = $('#timerBar'), timerBox = $('#timerBox'), modeTag = $('#modeTag');
const CIRC = 175.93;
let G = null;
let lastMode = 'normal';

function getGameSeconds() {
  const override = +PARAMS.get('time');
  if (override >= 5 && override <= 600) return override;
  return DURATIONS[durIdx] || 180;
}
function later(fn, ms) { const id = setTimeout(fn, ms); if (G) G.timers.push(id); return id; }

async function startGame(mode = 'normal') {
  Speech.unlock(); Sfx.unlock();
  FX.clear();
  if (G) G.timers.forEach(clearTimeout);
  const pool = mode === 'book' ? Book.load().map(x => WORD_MAP.get(x.en)).filter(Boolean) : null;
  if (mode === 'book' && (!pool || !pool.length)) mode = 'normal';
  lastMode = mode;

  const gameSec = getGameSeconds();
  show('game');
  modeTag.classList.toggle('show', mode === 'book');
  field.querySelectorAll('.word,.float-pts,.combo-msg').forEach(n => n.remove());
  document.querySelectorAll('.fly').forEach(n => n.remove());
  opts.forEach(o => { o.textContent = ''; o.classList.remove('right', 'wrong', 'launched'); o.disabled = true; });
  elScore.textContent = '0'; elCombo.textContent = '0'; elCombo.classList.remove('hot'); elHits.textContent = '0/0';
  elTime.textContent = fmtTime(gameSec);
  timerBar.style.strokeDashoffset = 0; timerBox.classList.remove('danger');
  G = {
    mode, pool, gameMs: gameSec * 1000,
    running: false, timers: [], score: 0, combo: 0, maxCombo: 0,
    results: [], used: new Set(), cur: null, pausedAt: 0, lastSec: gameSec
  };
  const token = G;
  for (const n of ['3', '2', '1']) { Sfx.tick(); await flashOverlay(n, 'count', 750); if (G !== token) return; }
  Sfx.go(); flashOverlay('GO!', 'count', 600);
  G.running = true; G.start = performance.now();
  nextWord();
  requestAnimationFrame(loop);
}

function chooseWord() {
  if (G.mode === 'book' && G.pool && G.pool.length) {
    let avail = G.pool.filter(w => !G.used.has(w.en));
    if (!avail.length) {
      // 一轮错题全部考完后，若还有剩余时间则重新洗牌继续巩固（尽量避免连续重复同一个词）
      const lastEn = G.cur && G.cur.w.en;
      G.used.clear();
      avail = G.pool.length > 1 ? G.pool.filter(w => w.en !== lastEn) : G.pool;
    }
    const w = pick(avail);
    G.used.add(w.en);
    return w;
  }
  const book = Book.load().map(x => x.en).filter(en => WORD_MAP.has(en) && !G.used.has(en));
  let w;
  if (book.length && Math.random() < .3) w = WORD_MAP.get(pick(book));
  else {
    let tries = 0;
    do { w = pick(WORDS); } while (G.used.has(w.en) && ++tries < 60);
    if (G.used.size >= WORDS.length - 5) G.used.clear();
  }
  G.used.add(w.en);
  return w;
}
function chooseDistractor(w) {
  const parts = w.zh.split('；');
  let d, tries = 0;
  do { d = pick(WORDS); } while ((d.en === w.en || d.zh === w.zh || d.zh.split('；').some(p => parts.includes(p))) && ++tries < 100);
  return d.zh;
}

function nextWord() {
  if (!G || !G.running) return;
  const w = chooseWord();
  const correctIdx = Math.random() < .5 ? 0 : 1;
  const choices = [];
  choices[correctIdx] = w.zh; choices[1 - correctIdx] = chooseDistractor(w);
  opts.forEach((o, i) => { o.textContent = choices[i]; o.classList.remove('right', 'wrong', 'launched'); o.disabled = false; });

  const el = document.createElement('div');
  el.className = 'word' + (w.en.length > 12 ? ' small' : '');
  el.textContent = w.en;
  field.appendChild(el);
  const fw = field.clientWidth, ew = el.offsetWidth;
  const x = Math.max(8, rand(10, fw - ew - 10));
  el.style.transform = `translate3d(${x}px,-60px,0)`;
  G.cur = { w, el, x, y: -60, t0: performance.now(), dur: SPEEDS[speedIdx], done: false, correctIdx, choices };
}

function loop(t) {
  if (!G || !G.running) return;
  if (G.pausedAt) { requestAnimationFrame(loop); return; }
  const remain = Math.max(0, G.gameMs - (t - G.start));
  const sec = Math.ceil(remain / 1000);
  if (sec !== G.lastSec) {
    G.lastSec = sec; elTime.textContent = fmtTime(sec);
    if (sec <= 10) { timerBox.classList.add('danger'); if (sec > 0) Sfx.tick(); }
  }
  timerBar.style.strokeDashoffset = CIRC * (1 - remain / G.gameMs);
  if (remain <= 0) { endGame(); return; }

  const c = G.cur;
  if (c && !c.done) {
    const p = Math.max(0, (t - c.t0) / c.dur);
    const maxY = field.clientHeight - c.el.offsetHeight - 6;
    c.y = -60 + p * (maxY + 60);
    c.el.style.transform = `translate3d(${c.x}px,${c.y}px,0)`;
    if (p >= 1) miss();
  }
  requestAnimationFrame(loop);
}

function updateHud() {
  elScore.textContent = G.score;
  elCombo.textContent = G.combo;
  elCombo.classList.toggle('hot', G.combo >= 3);
  const ok = G.results.filter(r => r.ok).length;
  elHits.textContent = `${ok}/${G.results.length}`;
}

function choose(i) {
  const c = G && G.cur;
  if (!G || !G.running || G.pausedAt || !c || c.done) return;
  c.done = true;
  opts.forEach(o => o.disabled = true);
  Speech.speak(c.w.en);
  if (i === c.correctIdx) hit(c, opts[i]); else fail(c, i);
}

function hit(c, btn) {
  G.combo++; G.maxCombo = Math.max(G.maxCombo, G.combo);
  const pts = 10 + Math.min(G.combo - 1, 10) * 2;
  G.score += pts;
  G.results.push({ ...c.w, ok: true });
  Book.recordRight(c.w.en);
  updateHud();

  const br = btn.getBoundingClientRect(), er = c.el.getBoundingClientRect();
  const fly = document.createElement('div');
  fly.className = 'fly'; fly.textContent = btn.textContent;
  document.body.appendChild(fly);
  const fwid = fly.offsetWidth, fh = fly.offsetHeight;
  const sx = br.left + br.width / 2 - fwid / 2, sy = br.top + br.height / 2 - fh / 2;
  fly.style.left = sx + 'px'; fly.style.top = sy + 'px';
  const tx = er.left + er.width / 2 - fwid / 2 - sx, ty = er.top + er.height / 2 - fh / 2 - sy;
  btn.classList.add('launched');
  Sfx.shoot();
  const dur = Math.max(220, Math.min(420, Math.abs(ty) * .7));
  let finished = false;
  const done = () => {
    if (finished) return; finished = true;
    fly.remove();
    const cx = er.left + er.width / 2, cy = er.top + er.height / 2;
    FX.burst(cx, cy, 42);
    Sfx.hit();
    if (navigator.vibrate) navigator.vibrate(25);
    c.el.style.setProperty('--pos', `translate3d(${c.x}px,${c.y}px,0)`);
    c.el.classList.add('boom');
    setTimeout(() => c.el.remove(), 400);
    const fr = field.getBoundingClientRect();
    const fp = document.createElement('div');
    fp.className = 'float-pts'; fp.textContent = '+' + pts;
    fp.style.left = (cx - fr.left) + 'px'; fp.style.top = (cy - fr.top - 30) + 'px';
    field.appendChild(fp); setTimeout(() => fp.remove(), 950);
    if (G && G.combo > 0 && G.combo % 5 === 0) {
      const m = document.createElement('div'); m.className = 'combo-msg'; m.textContent = `${G.combo} 连击! 🔥`;
      field.appendChild(m); setTimeout(() => m.remove(), 1000);
    }
    later(nextWord, 260);
  };
  if (fly.animate) {
    fly.animate([
      { transform: 'translate(0,0) scale(1) rotate(0deg)' },
      { transform: `translate(${tx * .5}px,${ty * .55}px) scale(1.1) rotate(-6deg)`, offset: .5 },
      { transform: `translate(${tx}px,${ty}px) scale(.85) rotate(4deg)` }
    ], { duration: dur, easing: 'cubic-bezier(.45,0,.85,.6)', fill: 'forwards' }).onfinish = done;
  } else {
    fly.style.transition = `transform ${dur}ms ease-in`;
    requestAnimationFrame(() => { fly.style.transform = `translate(${tx}px,${ty}px)`; });
  }
  setTimeout(done, dur + 120);
}

function markWrong(c, pickedZh) {
  G.combo = 0;
  G.results.push({ ...c.w, ok: false, picked: pickedZh });
  Book.recordWrong(c.w.en);
  updateHud();
  Sfx.wrong();
  if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
  c.el.classList.add('bad');
  const rv = document.createElement('span'); rv.className = 'reveal'; rv.textContent = c.w.zh;
  c.el.appendChild(rv);
  opts[c.correctIdx].classList.add('right');
  later(() => {
    c.el.classList.add('fade');
    setTimeout(() => c.el.remove(), 380);
    nextWord();
  }, 1200);
}
function fail(c, i) { opts[i].classList.add('wrong'); markWrong(c, c.choices[i]); }
function miss() {
  const c = G.cur; if (!c || c.done) return;
  c.done = true; opts.forEach(o => o.disabled = true);
  Speech.speak(c.w.en);
  markWrong(c, null);
}

async function endGame(quit) {
  if (!G || !G.running) return;
  G.running = false;
  G.timers.forEach(clearTimeout);
  opts.forEach(o => o.disabled = true);
  const c = G.cur;
  if (c && !c.done && c.el) c.el.classList.add('fade');
  if (quit) { Speech.stop(); G = null; show('start'); refreshHome(); return; }
  const token = G;
  Sfx.go();
  await flashOverlay('时间到!', 'msg', 1200);
  if (G !== token) return;
  showResult();
}

/* ================= 结果页 ================= */
function showResult() {
  const res = G.results;
  const total = res.length, ok = res.filter(r => r.ok).length;
  const acc = total ? Math.round(ok / total * 100) : 0;
  const pass = total > 0 && ok / total >= .8;
  const best = store.get('best', 0);
  const newBest = G.score > best;
  if (newBest) store.set('best', G.score);

  const banner = $('#banner');
  banner.className = 'banner ' + (pass ? 'pass' : 'fail');
  banner.innerHTML = pass
    ? `<div class="trophy">🏆</div><h2>合格！</h2><p>太棒了！正确率达到 80% 以上${newBest ? ' · 🎉 新纪录' : ''}</p>`
    : `<div class="trophy" style="filter:none">💪</div><h2>继续加油</h2><p>${total ? '正确率达到 80% 即可合格' : '本局没有作答任何单词'}${newBest ? ' · 🎉 新纪录' : ''}</p>`;

  $('#accNum').textContent = 0;
  $('#rCorrect').textContent = ok; $('#rTotal').textContent = total;
  $('#rScore').textContent = G.score; $('#rCombo').textContent = G.maxCombo;
  const bar = $('#accBar');
  bar.style.stroke = pass ? '#4ee6a0' : (acc >= 50 ? '#ffd86f' : '#ff5577');
  bar.style.transition = 'none'; bar.style.strokeDashoffset = 326.73;

  const wrong = res.filter(r => !r.ok), right = res.filter(r => r.ok);
  const wl = $('#wrongList'), rl = $('#rightList');
  wl.innerHTML = ''; rl.innerHTML = '';
  $('#wrongTitle').textContent = `❌ 需要重点复习（${wrong.length}）`;
  $('#rightTitle').textContent = `✅ 答对的单词（${right.length}）`;
  if (wrong.length) wrong.forEach(r => wl.appendChild(buildWordCard(r, { wrong: true, picked: r.picked })));
  else wl.appendChild(emptyItem(total ? '全部答对，完美！✨' : '—'));
  if (right.length) right.forEach(r => rl.appendChild(buildWordCard(r)));
  else rl.appendChild(emptyItem('—'));

  show('result');
  $('#screen-result .result-scroll').scrollTop = 0;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    bar.style.transition = ''; bar.style.strokeDashoffset = 326.73 * (1 - acc / 100);
  }));
  const t0 = performance.now();
  (function count(t) { const k = Math.min(1, Math.max(0, (t - t0) / 1200)); $('#accNum').textContent = Math.round(acc * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(count); })(t0);

  if (pass) {
    Sfx.win();
    FX.confetti(180);
    let n = 0; const iv = setInterval(() => { FX.firework(); if (++n >= 8) clearInterval(iv); }, 380);
    setTimeout(() => FX.confetti(120), 1600);
  } else {
    Sfx.lose();
  }
}

/* ================= 事件绑定 ================= */
opts.forEach((o, i) => {
  const handler = e => { e.preventDefault(); choose(i); };
  if (window.PointerEvent) o.addEventListener('pointerdown', handler); else o.addEventListener('touchstart', handler, { passive: false });
});
$('#btnStart').addEventListener('click', () => startGame('normal'));
$('#btnAgain').addEventListener('click', () => startGame(lastMode));
$('#btnHome').addEventListener('click', () => { FX.clear(); Speech.stop(); show('start'); refreshHome(); });
$('#btnQuit').addEventListener('click', () => {
  if (G && G.running) endGame(true);
  else { G = null; clearTimeout(overlayTimer); overlay.classList.remove('show'); show('start'); refreshHome(); }
});

document.addEventListener('visibilitychange', () => {
  if (!G || !G.running) return;
  const now = performance.now();
  if (document.hidden) { G.pausedAt = now; Speech.stop(); }
  else if (G.pausedAt) {
    const d = now - G.pausedAt; G.start += d; if (G.cur) G.cur.t0 += d; G.pausedAt = 0;
  }
});
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('touchmove', e => { if (!e.target.closest('.result-scroll,.start-inner')) e.preventDefault(); }, { passive: false });

window.__toeic = { get state() { return G; }, choose, Speech, FX, Book, words: WORDS };

})();
