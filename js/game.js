'use strict';

(function () {
  const SAVE_KEY = 'laser-path-save-v1';
  const U = 64; // логических единиц на клетку
  const RR = 26; // радиус скругления поля в единицах
  const SECTORS = ['Край карты', 'Пояс астероидов', 'Туманность Ориона', 'Мёртвый маяк', 'Кристальные поля', 'Разлом', 'Тёмная сторона', 'Эхо пульсара', 'Обитель теней', 'Ядро'];
  const LEVELS = window.LASER_LEVELS || [];
  const SIM = window.LaserSim;
  const BEAMS = [
    { core: '#eaffff', main: '#5ff2ff', glow: 'rgba(95,242,255,' },
    { core: '#fff0fb', main: '#ff7ad9', glow: 'rgba(255,122,217,' },
  ];

  /* ---------- иконки (линейные SVG) ---------- */
  const ICONS = {
    star: '<path d="M12 2.8l2.8 5.8 6.4.9-4.6 4.5 1.1 6.4L12 17.4l-5.7 3 1.1-6.4L2.8 9.5l6.4-.9z"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    soundOn: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke="none"/><path d="M15.5 8.6a4.8 4.8 0 0 1 0 6.8"/><path d="M18.4 6.2a8.2 8.2 0 0 1 0 11.6"/>',
    soundOff: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke="none"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
    back: '<path d="M14.5 5.5l-6.5 6.5 6.5 6.5"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.3a2.8 2.8 0 1 1 4.4 2.3c-1 .7-1.7 1.3-1.7 2.6"/><circle cx="12" cy="17.4" r="1.1" fill="currentColor" stroke="none"/>',
    bulb: '<path d="M9 18.2h6"/><path d="M10.2 21h3.6"/><path d="M12 3.2a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.2 1.3 2.2h4.6c.2-1 .6-1.7 1.3-2.2A6 6 0 0 0 12 3.2z"/>',
    reset: '<path d="M4.6 12a7.4 7.4 0 1 0 2.2-5.2"/><path d="M4.4 4.6v4.6h4.6"/>',
  };
  function icon(name, cls) {
    const filled = name === 'star';
    return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" aria-hidden="true" ' +
      (filled ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"') +
      '>' + (ICONS[name] || '') + '</svg>';
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* ---------- состояние ---------- */
  let save = { v: 1, stars: {}, sound: true, introSeen: false };
  const ui = {
    screen: 'menu', level: null, pieces: [], sim: null, lit: [],
    won: false, hintUsed: false, flash: [], particles: [], anims: true,
    view: null, touchCell: null, lastTap: null,
  };
  let winTimer = null;
  let modalLocked = false;
  let boardBg = null;

  /* ---------- DOM ---------- */
  const $ = id => document.getElementById(id);
  let bgCanvas, menuEl, playEl, sectorsEl, totalStarsEl, btnContinue, btnSound, btnHelp, btnResetProgress;
  let playSector, playLevel, boardWrap, canvas, ctx, tipEl, infoEl, btnBack, btnReset, btnHint;
  let modalRoot, toastRoot;

  /* ================== СОХРАНЕНИЕ ================== */
  function saveGame() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* без сохранения */ }
  }
  function loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (!d || d.v !== 1) return;
      if (d.stars && typeof d.stars === 'object') {
        Object.keys(d.stars).forEach(k => {
          const id = Number(k);
          const v = Math.max(0, Math.min(3, Number(d.stars[k]) || 0));
          if (v > 0 && LEVELS.some(l => l.id === id)) save.stars[Number(k)] = v;
        });
      }
      if (typeof d.sound === 'boolean') save.sound = d.sound;
      if (typeof d.introSeen === 'boolean') save.introSeen = d.introSeen;
    } catch (e) { /* ок */ }
  }
  function totalStars() { let n = 0; Object.keys(save.stars).forEach(k => { n += save.stars[k]; }); return n; }
  function isUnlocked(id) { return id === 1 || (save.stars[id - 1] || 0) > 0; }
  function nextLevelId() {
    for (let i = 0; i < LEVELS.length; i++) { const l = LEVELS[i]; if (isUnlocked(l.id) && !(save.stars[l.id] > 0)) return l.id; }
    return null;
  }

  /* ================== ЗВУК И ТАКТИЛЬНЫЙ ОТКЛИК ================== */
  let actx = null;
  function tone(freq, start, dur, type, vol) {
    if (!actx) return;
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    const t0 = actx.currentTime + start;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.05, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(actx.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }
  function playSound(kind) {
    if (!save.sound) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      if (kind === 'click') tone(660, 0, 0.07, 'sine', 0.04);
      else if (kind === 'place') { tone(520, 0, 0.08, 'triangle', 0.06); tone(780, 0.05, 0.1, 'sine', 0.045); }
      else if (kind === 'rotate') tone(620, 0, 0.07, 'triangle', 0.06);
      else if (kind === 'erase') tone(300, 0, 0.09, 'triangle', 0.06);
      else if (kind === 'light') { tone(880, 0, 0.1, 'sine', 0.06); tone(1320, 0.07, 0.16, 'sine', 0.05); }
      else if (kind === 'win') { tone(523, 0, 0.12, 'sine', 0.06); tone(659, 0.1, 0.12, 'sine', 0.06); tone(784, 0.2, 0.12, 'sine', 0.06); tone(1046, 0.3, 0.28, 'sine', 0.07); }
      else if (kind === 'deny') tone(190, 0, 0.14, 'sawtooth', 0.03);
    } catch (e) { /* звук не критичен */ }
  }
  function haptic(ms) {
    try { if (navigator.vibrate && ui.anims) navigator.vibrate(ms); } catch (e) { /* ок */ }
  }

  /* ================== UI-УТИЛИТЫ ================== */
  function toast(text) {
    if (!toastRoot) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    toastRoot.appendChild(el);
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 2300);
  }
  function openModal(html, opts) {
    modalLocked = !!(opts && opts.locked);
    modalRoot.innerHTML = '<div class="modal">' + html + '</div>';
    modalRoot.classList.remove('hidden');
  }
  function closeModal() {
    modalLocked = false;
    modalRoot.classList.add('hidden');
    modalRoot.innerHTML = '';
  }

  /* ================== ФОН СТРАНИЦЫ ================== */
  let bgStatic = null;
  let bgStars = [];
  function resizeBg() {
    const c = bgCanvas;
    if (!c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const sc = document.createElement('canvas');
    sc.width = c.width; sc.height = c.height;
    const g = sc.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const grd = g.createLinearGradient(0, 0, w * 0.35, h);
    grd.addColorStop(0, '#0d0a2c'); grd.addColorStop(0.5, '#07051a'); grd.addColorStop(1, '#050318');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    const neb = [
      ['124, 92, 255', 0.22, 0.12, 0.18, 0.72],
      ['95, 242, 255', 0.13, 0.88, 0.22, 0.6],
      ['255, 122, 217', 0.11, 0.5, 0.95, 0.6],
    ];
    neb.forEach(n => {
      const bx = w * n[2], by = h * n[3], br = Math.max(w, h) * n[4];
      const ng = g.createRadialGradient(bx, by, 0, bx, by, br);
      ng.addColorStop(0, 'rgba(' + n[0] + ',' + n[1] + ')');
      ng.addColorStop(1, 'rgba(' + n[0] + ',0)');
      g.fillStyle = ng; g.fillRect(0, 0, w, h);
    });
    const rnd = mulberry32(4242);
    const n = Math.round((w * h) / 2600);
    bgStars = [];
    for (let i = 0; i < n; i++) {
      const x = rnd() * w, y = rnd() * h;
      const r = 0.4 + rnd() * rnd() * 1.7;
      const a = 0.25 + rnd() * 0.6;
      const col = rnd() < 0.25 ? '159,233,255' : rnd() < 0.5 ? '255,217,244' : '225,228,255';
      g.fillStyle = 'rgba(' + col + ',' + a.toFixed(2) + ')';
      g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
      if (r > 1.3 && rnd() < 0.5) {
        g.strokeStyle = 'rgba(' + col + ',' + (a * 0.4).toFixed(2) + ')';
        g.lineWidth = 0.7;
        g.beginPath(); g.moveTo(x - r * 3.2, y); g.lineTo(x + r * 3.2, y); g.moveTo(x, y - r * 3.2); g.lineTo(x, y + r * 3.2); g.stroke();
      }
      if (i % 14 === 0) bgStars.push({ x: x, y: y, r: r * 1.15 + 0.5, ph: rnd() * 6.28, sp: 0.6 + rnd() * 1.2 });
    }
    bgStatic = sc;
  }
  function drawBg(now) {
    if (!bgCanvas || !bgStatic) return;
    const g = bgCanvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
    g.drawImage(bgStatic, 0, 0);
    if (!ui.anims) return;
    const dpr = bgCanvas.width / window.innerWidth;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let i = 0; i < bgStars.length; i++) {
      const s = bgStars[i];
      const tw = 0.5 + 0.5 * Math.sin(now * 0.0018 * s.sp + s.ph);
      g.globalAlpha = 0.18 + 0.62 * tw;
      g.fillStyle = '#e6f6ff';
      g.beginPath(); g.arc(s.x, s.y, s.r, 0, 6.2832); g.fill();
    }
    g.globalAlpha = 1;
  }

  /* ================== ГЕОМЕТРИЯ И ОБЩИЕ ФОРМЫ ================== */
  function rr(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function poly(g, pts, fill) {
    g.beginPath();
    for (let i = 0; i < pts.length; i++) { if (i) g.lineTo(pts[i][0], pts[i][1]); else g.moveTo(pts[i][0], pts[i][1]); }
    g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
  }

  /* ================== ФОН ПОЛЯ ================== */
  function makeBoardBg() {
    const lv = ui.level;
    if (!lv || !ui.view || !canvas.width) return;
    const c = document.createElement('canvas');
    c.width = canvas.width; c.height = canvas.height;
    const g = c.getContext('2d');
    g.setTransform(c.width / (lv.w * U), 0, 0, c.height / (lv.h * U), 0, 0);
    const W = lv.w * U, H = lv.h * U;
    const grd = g.createLinearGradient(0, 0, W, H);
    grd.addColorStop(0, '#120d36'); grd.addColorStop(0.5, '#0d0a2b'); grd.addColorStop(1, '#0a0824');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    const rnd = mulberry32(lv.id * 31 + 7);
    for (let i = 0; i < 4; i++) {
      const bx = rnd() * W, by = rnd() * H, br = U * (1.6 + rnd() * 2.4);
      const ng = g.createRadialGradient(bx, by, 0, bx, by, br);
      const col = ['124,92,255', '95,242,255', '255,122,217', '90,80,220'][i % 4];
      ng.addColorStop(0, 'rgba(' + col + ',.17)');
      ng.addColorStop(1, 'rgba(' + col + ',0)');
      g.fillStyle = ng; g.fillRect(bx - br, by - br, br * 2, br * 2);
    }
    const nStars = Math.round(lv.w * lv.h * 1.7);
    for (let i = 0; i < nStars; i++) {
      const x = rnd() * W, y = rnd() * H, r = 0.5 + rnd() * 1.5;
      g.globalAlpha = 0.22 + rnd() * 0.55;
      g.fillStyle = rnd() < 0.3 ? '#9fe9ff' : '#d9dcff';
      g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
    }
    g.globalAlpha = 1;
    const gap = 3.2;
    for (let y = 0; y < lv.h; y++) for (let x = 0; x < lv.w; x++) {
      const tx = x * U + gap, ty = y * U + gap, ts = U - gap * 2;
      g.fillStyle = ((x + y) % 2 === 0) ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.016)';
      rr(g, tx, ty, ts, ts, 9); g.fill();
      g.strokeStyle = 'rgba(160,150,255,0.08)';
      g.lineWidth = 1;
      rr(g, tx + 0.5, ty + 0.5, ts - 1, ts - 1, 8.5); g.stroke();
    }
    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.34, W / 2, H / 2, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.38)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    boardBg = c;
  }

  /* ================== СПРАЙТЫ ПОЛЯ (плавные) ================== */
  function drawWall(g, cx, cy, v) {
    const rnd = mulberry32(1000 + v * 97);
    const n = 10 + (v % 2);
    g.save();
    g.translate(cx, cy);
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = 19 + rnd() * 5.5;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    const grd = g.createLinearGradient(-20, -22, 16, 22);
    grd.addColorStop(0, '#5d62a8'); grd.addColorStop(0.55, '#3b3f7c'); grd.addColorStop(1, '#22234f');
    g.fillStyle = grd;
    g.fill();
    g.strokeStyle = 'rgba(180,190,255,0.32)';
    g.lineWidth = 1.6;
    g.lineJoin = 'round';
    g.stroke();
    g.fillStyle = 'rgba(14,13,42,0.55)';
    g.beginPath(); g.arc(-6, -5, 4.8, 0, 6.2832); g.fill();
    g.beginPath(); g.arc(7, 6, 3.4, 0, 6.2832); g.fill();
    g.beginPath(); g.arc(4, -10, 2.1, 0, 6.2832); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.beginPath(); g.arc(-8, -8, 2.2, 0, 6.2832); g.fill();
    g.restore();
  }

  function drawMirror(g, cx, cy, o, fixed) {
    g.save();
    g.translate(cx, cy);
    g.rotate(o === '/' ? -Math.PI / 4 : Math.PI / 4);
    const L = 42, T = 8;
    g.fillStyle = 'rgba(4,3,18,0.55)';
    rr(g, -L / 2 - 2.5, -T / 2 - 2.5, L + 5, T + 5, T / 2 + 2.5); g.fill();
    const grd = g.createLinearGradient(0, -T / 2, 0, T / 2);
    if (fixed) { grd.addColorStop(0, '#ffe9b8'); grd.addColorStop(0.5, '#d9a856'); grd.addColorStop(1, '#855d24'); }
    else { grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.45, '#cfe0ff'); grd.addColorStop(1, '#7c92d6'); }
    g.fillStyle = grd;
    rr(g, -L / 2, -T / 2, L, T, T / 2); g.fill();
    g.strokeStyle = fixed ? 'rgba(255,246,220,0.75)' : 'rgba(255,255,255,0.85)';
    g.lineWidth = 1.7;
    g.beginPath(); g.moveTo(-L / 2 + 6, -T / 2 + 2.2); g.lineTo(L / 2 - 9, -T / 2 + 2.2); g.stroke();
    if (fixed) {
      g.fillStyle = 'rgba(70,46,12,0.75)';
      g.beginPath(); g.arc(-L / 2 + 5, 0, 1.7, 0, 6.2832); g.fill();
      g.beginPath(); g.arc(L / 2 - 5, 0, 1.7, 0, 6.2832); g.fill();
    }
    g.restore();
  }

  function drawEmitter(g, cx, cy, dir, colorIdx, now) {
    const bc = BEAMS[colorIdx % BEAMS.length];
    const gr = g.createRadialGradient(cx, cy, 2, cx, cy, 33);
    gr.addColorStop(0, bc.glow + '0.42)');
    gr.addColorStop(1, bc.glow + '0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(cx, cy, 33, 0, 6.2832); g.fill();
    // сопло
    g.save();
    g.translate(cx, cy);
    g.rotate([-Math.PI / 2, 0, Math.PI / 2, Math.PI][dir]);
    g.fillStyle = bc.main;
    rr(g, 8, -7, 24, 14, 7); g.fill();
    g.fillStyle = bc.core;
    rr(g, 19, -3.6, 13, 7.2, 3.6); g.fill();
    g.restore();
    // корпус
    g.fillStyle = '#1b1749';
    g.beginPath(); g.arc(cx, cy, 17, 0, 6.2832); g.fill();
    g.strokeStyle = bc.main;
    g.lineWidth = 2.4;
    g.beginPath(); g.arc(cx, cy, 17, 0, 6.2832); g.stroke();
    const pulse = 0.72 + 0.28 * Math.sin(now * 0.005 + colorIdx * 1.3);
    g.fillStyle = bc.core;
    g.globalAlpha = pulse;
    g.beginPath(); g.arc(cx, cy, 8.6, 0, 6.2832); g.fill();
    g.globalAlpha = 1;
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(cx, cy, 4, 0, 6.2832); g.fill();
  }

  function drawCrystal(g, cx, cy, lit, now, idx) {
    if (lit) {
      const pulse = 0.78 + 0.22 * Math.sin(now * 0.006 + idx);
      const gr = g.createRadialGradient(cx, cy, 2, cx, cy, 36);
      gr.addColorStop(0, 'rgba(255,209,102,' + (0.55 * pulse).toFixed(3) + ')');
      gr.addColorStop(1, 'rgba(255,209,102,0)');
      g.fillStyle = gr;
      g.beginPath(); g.arc(cx, cy, 36, 0, 6.2832); g.fill();
    }
    const R = 17;
    const top = [cx, cy - R * 1.12], right = [cx + R * 0.78, cy], bottom = [cx, cy + R * 1.12], left = [cx - R * 0.78, cy], mid = [cx, cy];
    poly(g, [top, left, mid], lit ? '#ffe9a8' : '#3a357c');
    poly(g, [top, right, mid], lit ? '#f6b84a' : '#2e2966');
    poly(g, [bottom, left, mid], lit ? '#e09b2d' : '#262158');
    poly(g, [bottom, right, mid], lit ? '#c98520' : '#1f1a4c');
    g.strokeStyle = lit ? 'rgba(255,244,205,0.92)' : 'rgba(150,140,250,0.55)';
    g.lineWidth = 1.7;
    g.lineJoin = 'round';
    g.beginPath(); g.moveTo(top[0], top[1]); g.lineTo(right[0], right[1]); g.lineTo(bottom[0], bottom[1]); g.lineTo(left[0], left[1]); g.closePath(); g.stroke();
    if (lit) {
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.beginPath(); g.ellipse(cx - 4.2, cy - 7.5, 1.7, 3.6, -0.5, 0, 6.2832); g.fill();
      // мерцающая искра
      const ph = now * 0.003 + idx * 1.7;
      if (((now * 0.002 + idx) % 2.4) < 1.7) {
        const sx = cx + Math.cos(ph) * 22, sy = cy + Math.sin(ph * 1.3) * 22;
        const tw = 0.55 + 0.45 * Math.sin(now * 0.012 + idx);
        g.strokeStyle = 'rgba(255,246,207,' + tw.toFixed(2) + ')';
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(sx - 3.5, sy); g.lineTo(sx + 3.5, sy);
        g.moveTo(sx, sy - 3.5); g.lineTo(sx, sy + 3.5);
        g.stroke();
      }
    }
    const fl = ui.flash[idx];
    if (lit && fl && now - fl < 500) {
      const k = (now - fl) / 500;
      g.globalAlpha = 1 - k;
      g.strokeStyle = '#fff6cf';
      g.lineWidth = 2.2 - k;
      g.beginPath(); g.arc(cx, cy, 10 + k * 26, 0, 6.2832); g.stroke();
      g.globalAlpha = 1;
    }
  }

  function drawBeam(g, b, now) {
    const pts = b.points;
    if (pts.length < 2) return;
    const bc = BEAMS[b.color % BEAMS.length];
    const path = new Path2D();
    path.moveTo(pts[0].x * U + U / 2, pts[0].y * U + U / 2);
    for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x * U + U / 2, pts[i].y * U + U / 2);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const passes = [[19, 0.07], [12, 0.13], [7, 0.24], [3.6, 0.85], [1.7, 1]];
    for (let i = 0; i < passes.length; i++) {
      g.globalAlpha = passes[i][1];
      g.strokeStyle = i === passes.length - 1 ? bc.core : bc.main;
      g.lineWidth = passes[i][0];
      g.stroke(path);
    }
    g.globalAlpha = 1;
    // бегущие импульсы
    if (ui.anims) {
      const segs = [];
      let total = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i].x * U + U / 2, ay = pts[i].y * U + U / 2;
        const bx = pts[i + 1].x * U + U / 2, by = pts[i + 1].y * U + U / 2;
        const L = Math.abs(bx - ax) + Math.abs(by - ay);
        segs.push([ax, ay, bx, by, L]);
        total += L;
      }
      if (total > 0) {
        for (let k = 0; k < 2; k++) {
          let d = ((now * 0.06 + k * total / 2 + b.color * 41) % total + total) % total;
          for (let i = 0; i < segs.length; i++) {
            const s = segs[i];
            if (d <= s[4] || i === segs.length - 1) {
              const t = s[4] ? d / s[4] : 0;
              const x = s[0] + (s[2] - s[0]) * t, y = s[1] + (s[3] - s[1]) * t;
              const pg = g.createRadialGradient(x, y, 0, x, y, 9);
              pg.addColorStop(0, bc.glow + '0.85)');
              pg.addColorStop(1, bc.glow + '0)');
              g.fillStyle = pg;
              g.beginPath(); g.arc(x, y, 9, 0, 6.2832); g.fill();
              g.fillStyle = '#ffffff';
              g.beginPath(); g.arc(x, y, 2.6, 0, 6.2832); g.fill();
              break;
            }
            d -= s[4];
          }
        }
      }
    }
  }

  /* ================== ОТРИСОВКА ================== */
  function draw(now, dt) {
    const lv = ui.level;
    if (!lv || !ctx || !ui.view) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (boardBg) ctx.drawImage(boardBg, 0, 0);
    ctx.setTransform(canvas.width / (lv.w * U), 0, 0, canvas.height / (lv.h * U), 0, 0);

    const map = new Map();
    lv.walls.forEach(w => map.set(w[0] + ',' + w[1], { kind: 'wall', v: (w[0] * 7 + w[1] * 13) % 3 }));
    lv.fixed.forEach(f => map.set(f.x + ',' + f.y, { kind: 'fixed', o: f.o }));
    lv.targets.forEach((t, i) => map.set(t[0] + ',' + t[1], { kind: 'target', idx: i }));
    ui.pieces.forEach(p => map.set(p.x + ',' + p.y, { kind: 'mirror', o: p.o }));
    lv.emitters.forEach((e, i) => map.set(e.x + ',' + e.y, { kind: 'emitter', dir: e.dir, color: i }));

    // подсветка клетки под пальцем
    if (ui.touchCell) {
      const tx = ui.touchCell.x * U + 4, ty = ui.touchCell.y * U + 4;
      ctx.strokeStyle = 'rgba(95,242,255,0.5)';
      ctx.lineWidth = 2.2;
      rr(ctx, tx, ty, U - 8, U - 8, 11);
      ctx.stroke();
    }

    // лучи (под деталями)
    if (ui.sim) ui.sim.beams.forEach(b => drawBeam(ctx, b, now));

    // объекты
    const order = { wall: 1, fixed: 2, mirror: 3, target: 4, emitter: 5 };
    const list = [];
    map.forEach((c, k) => {
      const p = k.split(',');
      list.push({ c: c, x: Number(p[0]) * U + U / 2, y: Number(p[1]) * U + U / 2, o: order[c.kind] || 0 });
    });
    list.sort((a, b) => a.o - b.o);
    for (let i = 0; i < list.length; i++) {
      const it = list[i], c = it.c;
      if (c.kind === 'wall') drawWall(ctx, it.x, it.y, c.v);
      else if (c.kind === 'fixed') drawMirror(ctx, it.x, it.y, c.o, true);
      else if (c.kind === 'mirror') drawMirror(ctx, it.x, it.y, c.o, false);
      else if (c.kind === 'target') drawCrystal(ctx, it.x, it.y, !!ui.lit[c.idx], now, c.idx);
      else if (c.kind === 'emitter') drawEmitter(ctx, it.x, it.y, c.dir, c.color, now);
    }

    // частицы
    if (ui.particles.length) {
      for (let i = ui.particles.length - 1; i >= 0; i--) {
        const p = ui.particles[i];
        p.life += dt;
        if (p.life >= p.max) { ui.particles.splice(i, 1); continue; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 60 * dt;
        const k = 1 - p.life / p.max;
        ctx.globalAlpha = k;
        const pg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        pg.addColorStop(0, p.c);
        pg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = pg;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  let lastT = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016);
    lastT = now;
    if (ui.screen === 'play' && ui.level) draw(now, dt);
    else if (bgStatic) drawBg(now);
  }

  function fitBoard() {
    if (!ui.level || ui.screen !== 'play') return;
    const r = boardWrap.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const lv = ui.level;
    const availW = r.width - 10, availH = r.height - 10;
    const scale = Math.min(availW / (lv.w * U), availH / (lv.h * U));
    const cssW = Math.max(80, Math.round(lv.w * U * scale));
    const cssH = Math.max(80, Math.round(lv.h * U * scale));
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const pxW = Math.round(cssW * dpr), pxH = Math.round(cssH * dpr);
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }
    ui.view = { cssW: cssW, cssH: cssH, pxW: pxW, pxH: pxH };
    makeBoardBg();
  }

  /* ================== ЛОГИКА ================== */
  function pieceAt(x, y) { return ui.pieces.find(p => p.x === x && p.y === y); }
  function blockedCell(lv, x, y) {
    return lv.walls.some(w => w[0] === x && w[1] === y) ||
      lv.emitters.some(e => e.x === x && e.y === y) ||
      lv.targets.some(t => t[0] === x && t[1] === y) ||
      lv.fixed.some(f => f.x === x && f.y === y);
  }
  function usedMirrors() { return ui.pieces.length; }
  function starCountFor(used, hintUsed, par) {
    let stars = used <= par ? 3 : used <= par + 1 ? 2 : 1;
    if (hintUsed) stars = Math.min(stars, 2);
    return stars;
  }
  function updatePlayInfo() {
    const lv = ui.level;
    if (!lv) return;
    const used = ui.pieces.length;
    const litN = ui.lit.filter(Boolean).length, tot = lv.targets.length;
    const pot = starCountFor(used, ui.hintUsed, lv.par);
    const shown = ui.hintUsed ? Math.min(pot, 2) : pot;
    infoEl.innerHTML =
      '<span class="info-stars">' + [1, 2, 3].map(k => icon('star', k <= shown ? 'on' : '')).join('') + '</span>' +
      '<span>Кристаллы: <b class="' + (litN === tot ? 'ok' : '') + '">' + litN + '/' + tot + '</b></span>' +
      '<span>Зеркал: <b>' + used + '</b> из ' + lv.inv.mirror + '</span>' +
      '<span>Эталон: ' + lv.par + '</span>';
  }
  function spawnBurst(lx, ly) {
    const cx = lx * U + U / 2, cy = ly * U + U / 2;
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI * 2 * i) / 10 + Math.random() * 0.6;
      const sp = 46 + Math.random() * 60;
      ui.particles.push({
        x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0, max: 0.45 + Math.random() * 0.3, r: 4 + Math.random() * 4,
        c: i % 2 ? 'rgba(255,233,168,0.95)' : 'rgba(255,255,255,0.95)',
      });
    }
  }
  function afterChange() {
    const lv = ui.level;
    if (!lv) return;
    const s = SIM.simulate(lv, ui.pieces);
    const now = performance.now();
    s.lit.forEach((on, i) => {
      if (on && !ui.lit[i]) {
        ui.flash[i] = now;
        playSound('light');
        spawnBurst(lv.targets[i][0], lv.targets[i][1]);
      }
    });
    ui.sim = s;
    ui.lit = s.lit;
    updatePlayInfo();
    const all = s.lit.length > 0 && s.lit.every(Boolean);
    if (all && !ui.won) onWin();
    else if (!all && ui.won) ui.won = false;
  }
  function onWin() {
    ui.won = true;
    const lv = ui.level;
    const stars = starCountFor(ui.pieces.length, ui.hintUsed, lv.par);
    const prev = save.stars[lv.id] || 0;
    if (stars > prev) { save.stars[lv.id] = stars; saveGame(); }
    playSound('win');
    haptic(30);
    clearTimeout(winTimer);
    const lvId = lv.id;
    winTimer = setTimeout(() => {
      if (ui.won && ui.screen === 'play' && ui.level && ui.level.id === lvId) showWinModal(stars, lvId);
    }, 650);
  }

  function handleTap(cell) {
    const lv = ui.level;
    if (!lv) return;
    const piece = pieceAt(cell.x, cell.y);
    if (piece) {
      const now = performance.now();
      if (ui.lastTap && now - ui.lastTap.t < 330 && ui.lastTap.x === cell.x && ui.lastTap.y === cell.y) {
        ui.pieces = ui.pieces.filter(p => p !== piece);
        ui.lastTap = null;
        haptic(14);
        playSound('erase');
        afterChange();
      } else {
        piece.o = piece.o === '/' ? '\\' : '/';
        ui.lastTap = { x: cell.x, y: cell.y, t: now };
        haptic(8);
        playSound('rotate');
        afterChange();
      }
      return;
    }
    ui.lastTap = null;
    if (blockedCell(lv, cell.x, cell.y)) { haptic(4); return; }
    if (usedMirrors() >= lv.inv.mirror) {
      playSound('deny');
      toast('Зеркала закончились — убери лишнее двойным тапом');
      return;
    }
    ui.pieces.push({ x: cell.x, y: cell.y, type: 'mirror', o: '/' });
    haptic(8);
    playSound('place');
    afterChange();
  }

  /* ---------- жесты: ведение пальцем ---------- */
  const touch = { active: false, id: null, moved: false, anchor: null, lastCell: null, startX: 0, startY: 0, limitHit: false };

  function eventCell(e) {
    if (!ui.level || !ui.view) return null;
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    if (fx < 0 || fy < 0 || fx >= 1 || fy >= 1) return null;
    const cx = Math.floor(fx * ui.level.w), cy = Math.floor(fy * ui.level.h);
    if (cx < 0 || cy < 0 || cx >= ui.level.w || cy >= ui.level.h) return null;
    return { x: cx, y: cy };
  }

  function placeByDrag(x, y, dx, dy) {
    const lv = ui.level;
    if (!lv) return;
    if (blockedCell(lv, x, y)) return;
    if (pieceAt(x, y)) return;
    if (usedMirrors() >= lv.inv.mirror) {
      if (!touch.limitHit) {
        touch.limitHit = true;
        playSound('deny');
        toast('Зеркала закончились — убери лишнее двойным тапом');
      }
      return;
    }
    let o;
    if (dy < 0) o = dx >= 0 ? '/' : '\\';
    else if (dy > 0) o = dx >= 0 ? '\\' : '/';
    else o = dx >= 0 ? '\\' : '/';
    ui.pieces.push({ x: x, y: y, type: 'mirror', o: o });
    haptic(6);
    playSound('place');
    afterChange();
  }

  function dragTo(cell) {
    const last = touch.lastCell || touch.anchor;
    if (!last) { touch.lastCell = cell; return; }
    if (cell.x === last.x && cell.y === last.y) return;
    let dx = cell.x - last.x, dy = cell.y - last.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    let ox = last.x, oy = last.y;
    for (let i = 1; i <= steps; i++) {
      const nx = last.x + Math.round(dx * i / steps);
      const ny = last.y + Math.round(dy * i / steps);
      if (nx === ox && ny === oy) continue;
      placeByDrag(nx, ny, nx - ox, ny - oy);
      ox = nx; oy = ny;
    }
    touch.lastCell = cell;
  }

  function onPointerDown(e) {
    if (ui.screen !== 'play' || !ui.level) return;
    if (!modalRoot.classList.contains('hidden')) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ок */ }
    const cell = eventCell(e);
    touch.active = true; touch.id = e.pointerId; touch.moved = false;
    touch.anchor = cell; touch.lastCell = cell;
    touch.startX = e.clientX; touch.startY = e.clientY;
    touch.limitHit = false;
    ui.touchCell = cell;
  }
  function onPointerMove(e) {
    if (!touch.active || e.pointerId !== touch.id) return;
    e.preventDefault();
    const cell = eventCell(e);
    ui.touchCell = cell;
    if (!cell) return;
    const dx = e.clientX - touch.startX, dy = e.clientY - touch.startY;
    if (!touch.moved && (dx * dx + dy * dy) > 144) touch.moved = true;
    if (touch.moved) dragTo(cell);
  }
  function onPointerUp(e) {
    if (!touch.active || e.pointerId !== touch.id) return;
    touch.active = false;
    ui.touchCell = null;
    const moved = touch.moved;
    const cell = touch.anchor;
    touch.moved = false;
    if (!moved && cell) {
      if (touch.lastCell && (touch.lastCell.x !== cell.x || touch.lastCell.y !== cell.y)) return;
      handleTap(cell);
    } else {
      ui.lastTap = null;
    }
  }
  function onPointerCancel() {
    if (!touch.active) return;
    touch.active = false;
    touch.moved = false;
    ui.touchCell = null;
  }

  function resetLevel() {
    if (!ui.level) return;
    clearTimeout(winTimer);
    ui.pieces = [];
    ui.won = false;
    ui.hintUsed = false;
    ui.flash = [];
    ui.particles = [];
    ui.lastTap = null;
    ui.lit = ui.level.targets.map(() => false);
    afterChange();
  }

  function useHint() {
    const lv = ui.level;
    if (!lv) return;
    const sol = lv.sol || [];
    for (let i = 0; i < sol.length; i++) {
      const s = sol[i];
      const p = pieceAt(s.x, s.y);
      if (p && p.o === s.o) continue;
      if (p) {
        p.o = s.o;
      } else {
        if (usedMirrors() >= lv.inv.mirror) { playSound('deny'); toast('Не хватает зеркал для подсказки — убери лишние'); return; }
        ui.pieces.push({ x: s.x, y: s.y, type: 'mirror', o: s.o });
      }
      if (!ui.hintUsed) {
        ui.hintUsed = true;
        toast('Подсказка использована: максимум 2 звезды за уровень');
      }
      playSound('place');
      afterChange();
      return;
    }
    toast('Похоже, всё уже стоит как надо — проверь, все ли кристаллы горят');
  }

  /* ================== ЭКРАНЫ ================== */
  function openLevel(id) {
    const lv = LEVELS.find(l => l.id === id);
    if (!lv || !isUnlocked(id)) return;
    clearTimeout(winTimer);
    ui.level = lv;
    ui.pieces = [];
    ui.won = false;
    ui.hintUsed = false;
    ui.flash = [];
    ui.particles = [];
    ui.lastTap = null;
    ui.touchCell = null;
    ui.lit = lv.targets.map(() => false);
    ui.sim = null;
    ui.view = null;
    boardBg = null;
    ui.screen = 'play';
    menuEl.classList.add('hidden');
    playEl.classList.remove('hidden');
    playSector.textContent = 'Сектор ' + lv.sector + ' · ' + SECTORS[lv.sector - 1];
    playLevel.textContent = 'Уровень ' + lv.id;
    tipEl.textContent = lv.tip || '';
    afterChange();
    fitBoard();
    requestAnimationFrame(fitBoard);
  }

  function showMenu() {
    ui.screen = 'menu';
    ui.level = null;
    clearTimeout(winTimer);
    playEl.classList.add('hidden');
    menuEl.classList.remove('hidden');
    renderMenu();
  }

  function renderMenu() {
    totalStarsEl.innerHTML = icon('star') + '<span>' + totalStars() + ' / ' + (LEVELS.length * 3) + '</span>';
    const next = nextLevelId();
    if (next) {
      btnContinue.disabled = false;
      btnContinue.textContent = 'Продолжить · уровень ' + next;
    } else {
      btnContinue.disabled = true;
      btnContinue.textContent = 'Все уровни пройдены';
    }
    btnSound.innerHTML = icon(save.sound ? 'soundOn' : 'soundOff');
    btnSound.classList.toggle('off', !save.sound);
    let html = '';
    for (let s = 1; s <= 10; s++) {
      const lvls = LEVELS.filter(l => l.sector === s);
      if (!lvls.length) continue;
      const secStars = lvls.reduce((a, l) => a + (save.stars[l.id] || 0), 0);
      const secLocked = !isUnlocked(lvls[0].id);
      html += '<section class="sector' + (secLocked ? ' locked' : '') + '">' +
        '<div class="sector-head"><span class="sector-name">Сектор ' + s + ' · ' + SECTORS[s - 1] + '</span>' +
        '<span class="sector-stars">' + icon('star') + secStars + ' / ' + (lvls.length * 3) + '</span></div>' +
        '<div class="lv-grid">' + lvls.map(l => {
          const st = save.stars[l.id] || 0;
          if (!isUnlocked(l.id)) {
            return '<button type="button" class="lv locked" data-lv="' + l.id + '" aria-disabled="true" aria-label="Уровень ' + l.id + ' закрыт">' + icon('lock') + '</button>';
          }
          return '<button type="button" class="lv' + (st > 0 ? ' done' : ' next') + '" data-lv="' + l.id + '" aria-label="Уровень ' + l.id + ', звёзд: ' + st + '">' +
            '<span class="lv-num">' + l.id + '</span>' +
            '<span class="lv-stars">' + [1, 2, 3].map(k => icon('star', k <= st ? 'on' : '')).join('') + '</span></button>';
        }).join('') + '</div></section>';
    }
    sectorsEl.innerHTML = html;
  }

  /* ================== МОДАЛКИ ================== */
  function showRules(first) {
    openModal(
      '<h2>Как играть</h2>' +
      '<ul class="rules">' +
      '<li><span class="n">1</span><span>Из <b>маяка</b> на краю поля бьёт луч. Он летит прямо, пока не встретит зеркало или преграду.</span></li>' +
      '<li><span class="n">2</span><span>Коснись пустой клетки — появится <b>зеркало</b>. Коснись зеркала — оно повернётся.</span></li>' +
      '<li><span class="n">3</span><span><b>Двойной тап</b> по зеркалу убирает его. Можно <b>вести пальцем</b> по полю — зеркала встанут цепочкой.</span></li>' +
      '<li><span class="n">4</span><span>Зажги <b>все кристаллы</b> на поле. Астероиды и золотые зеркала не двигаются.</span></li>' +
      '<li><span class="n">5</span><span>Меньше зеркал — больше <b>звёзд</b>: три звезды дают, если уложиться в эталон.</span></li>' +
      '</ul>' +
      '<div class="modal-actions"><button class="btn btn-primary" type="button" data-act="rules-ok">' + (first ? 'Понятно, в путь!' : 'Закрыть') + '</button></div>',
      { locked: true }
    );
  }

  function showWinModal(stars, lvId) {
    const lv = LEVELS.find(l => l.id === lvId);
    const next = LEVELS.find(l => l.id === lvId + 1);
    const used = ui.pieces.length;
    const title = stars === 3 ? 'Идеальный луч!' : stars === 2 ? 'Кристаллы зажжены!' : 'Уровень пройден';
    let sub;
    if (stars === 3) sub = 'Все зеркала на месте — точно в цель.';
    else if (stars === 2) sub = ui.hintUsed ? 'Была подсказка: для трёх звёзд собери без неё.' : 'Ещё чуть-чуть — и будет три звезды.';
    else sub = 'Можно переиграть и потратить меньше зеркал.';
    const starHTML = [1, 2, 3].map(k => {
      if (k <= stars) return '<span class="on pop" style="animation-delay:' + (k * 0.12).toFixed(2) + 's">' + icon('star') + '</span>';
      return '<span>' + icon('star') + '</span>';
    }).join('');
    let actions = '';
    if (next) actions += '<button class="btn btn-primary" type="button" data-act="next">Следующий уровень</button>';
    actions += '<button class="btn btn-ghost" type="button" data-act="menu">К уровням</button>';
    actions += '<button class="btn btn-ghost" type="button" data-act="replay">Ещё раз</button>';
    openModal(
      '<div class="result-stars">' + starHTML + '</div>' +
      '<h2>' + title + '</h2>' +
      '<p class="result-sub">' + sub + '</p>' +
      '<p class="result-sub">Зеркал: <b>' + used + '</b> · эталон: ' + lv.par + '</p>' +
      (next ? '' : '<p class="result-sub">Это был последний уровень! Ты прошёл весь «Лазерный путь».</p>') +
      '<div class="modal-actions">' + actions + '</div>',
      { locked: true }
    );
  }

  function showResetConfirm() {
    openModal(
      '<h2>Сбросить прогресс?</h2>' +
      '<p class="mut" style="text-align:center">Все звёзды и открытые уровни будут удалены. Начать придётся с первого уровня.</p>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-red" type="button" data-act="reset-yes">Сбросить</button>' +
      '<button class="btn btn-ghost" type="button" data-act="reset-cancel">Отмена</button>' +
      '</div>'
    );
  }

  function onModalClick(e) {
    if (e.target === modalRoot) { if (!modalLocked) closeModal(); return; }
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.getAttribute('data-act');
    if (act === 'next') { const id = ui.level.id + 1; closeModal(); playSound('click'); openLevel(id); return; }
    if (act === 'menu') { closeModal(); playSound('click'); showMenu(); return; }
    if (act === 'replay') { closeModal(); resetLevel(); return; }
    if (act === 'rules-ok') { save.introSeen = true; saveGame(); closeModal(); playSound('click'); return; }
    if (act === 'reset-yes') {
      save = { v: 1, stars: {}, sound: save.sound, introSeen: save.introSeen };
      saveGame(); closeModal(); showMenu(); toast('Прогресс сброшен');
      return;
    }
    if (act === 'reset-cancel') { closeModal(); return; }
  }

  /* ================== СОБЫТИЯ ================== */
  function bindEvents() {
    btnBack.innerHTML = icon('back');
    btnHint.innerHTML = icon('bulb');
    btnReset.innerHTML = icon('reset');
    btnBack.addEventListener('click', () => { playSound('click'); showMenu(); });

    btnContinue.addEventListener('click', () => {
      const id = nextLevelId();
      if (id) { playSound('click'); openLevel(id); }
    });
    btnSound.addEventListener('click', () => {
      save.sound = !save.sound;
      saveGame();
      btnSound.innerHTML = icon(save.sound ? 'soundOn' : 'soundOff');
      btnSound.classList.toggle('off', !save.sound);
      if (save.sound) playSound('click');
      toast(save.sound ? 'Звук включён' : 'Звук выключен');
    });
    btnHelp.innerHTML = icon('help');
    btnHelp.addEventListener('click', () => { playSound('click'); showRules(false); });
    btnResetProgress.addEventListener('click', () => { playSound('click'); showResetConfirm(); });

    sectorsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-lv]');
      if (!b) return;
      const id = Number(b.getAttribute('data-lv'));
      if (!isUnlocked(id)) {
        playSound('deny');
        toast('Уровень закрыт: сначала пройди уровень ' + (id - 1));
        return;
      }
      playSound('click');
      openLevel(id);
    });

    btnReset.addEventListener('click', () => {
      if (!ui.level) return;
      resetLevel();
      playSound('erase');
      toast('Поле очищено');
    });
    btnHint.addEventListener('click', () => { playSound('click'); useHint(); });

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('lostpointercapture', () => { if (touch.active) onPointerCancel(); });
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    modalRoot.addEventListener('click', onModalClick);
    window.addEventListener('resize', () => { resizeBg(); fitBoard(); });
    if (window.ResizeObserver && boardWrap) new ResizeObserver(fitBoard).observe(boardWrap);
  }

  /* ================== СТАРТ ================== */
  function init() {
    bgCanvas = $('bg-canvas');
    menuEl = $('screen-menu');
    playEl = $('screen-play');
    sectorsEl = $('sectors');
    totalStarsEl = $('total-stars');
    btnContinue = $('btn-continue');
    btnSound = $('btn-sound');
    btnHelp = $('btn-help');
    btnResetProgress = $('btn-reset-progress');
    playSector = $('play-sector');
    playLevel = $('play-level');
    boardWrap = $('board-wrap');
    canvas = $('board');
    ctx = canvas.getContext('2d');
    tipEl = $('tip');
    infoEl = $('piece-info');
    btnBack = $('btn-back');
    btnReset = $('btn-reset');
    btnHint = $('btn-hint');
    modalRoot = $('modal-root');
    toastRoot = $('toast-root');

    ui.anims = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    loadSave();
    resizeBg();
    bindEvents();
    renderMenu();
    if (!save.introSeen) showRules(true);

    requestAnimationFrame(loop);

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { /* офлайн-кэш недоступен на file:// */ });
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
