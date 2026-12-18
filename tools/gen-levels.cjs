'use strict';

/*
 * Генератор 100 уровней для «Лазерного пути» (только зеркала).
 * Строит уровень от известного решения: ведёт луч, ставит на его пути зеркала,
 * затем проверяет симулятором, минимизирует решение и рассыпает астероиды-декор.
 * Запуск: node tools/gen-levels.cjs
 */

const fs = require('fs');
const path = require('path');
const SIM = require(path.join(__dirname, '..', 'js', 'sim.js'));
const DX = SIM.DX, DY = SIM.DY;

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}
const key = (x, y) => x + ',' + y;
const inB = (x, y, W, H) => x >= 0 && y >= 0 && x < W && y < H;

function diff(num) {
  const o = { w: 5, h: 5, mirrors: 1, fixed: 0, emitters: 1, targets: 1, walls: 1, pTurn: 0.5, extra: 1 };
  if (num <= 4) { o.w = 5; o.h = 5; o.mirrors = 1; o.targets = 1; o.walls = 1; o.pTurn = 0.55; }
  else if (num <= 10) { o.w = num > 7 ? 6 : 5; o.h = num > 8 ? 6 : 5; o.mirrors = 2; o.targets = 1; o.walls = 2; o.pTurn = 0.5; }
  else if (num <= 20) { o.w = 6; o.h = num > 16 ? 7 : 6; o.mirrors = num > 15 ? 3 : 2; o.targets = num > 14 ? 2 : 1; o.walls = 3 + (num % 2); o.pTurn = 0.45; }
  else if (num <= 32) { o.w = num > 26 ? 7 : 6; o.h = 7; o.mirrors = 3; o.targets = 2; o.walls = 4 + (num % 3); o.fixed = num > 23 ? 1 : 0; o.pTurn = 0.45; }
  else if (num <= 46) { o.w = 7; o.h = num > 40 ? 8 : 7; o.mirrors = num > 40 ? 4 : 3; o.targets = num > 36 ? 3 : 2; o.walls = 5 + (num % 3); o.fixed = num > 33 ? 1 : 0; o.pTurn = 42 / 100; }
  else if (num <= 60) { o.w = num > 52 ? 8 : 7; o.h = 8; o.mirrors = 4 + (num > 54 ? 1 : 0); o.targets = 3; o.walls = 6 + (num % 3); o.fixed = 1; o.pTurn = 0.4; o.extra = num > 54 ? 2 : 1; }
  else if (num <= 76) { o.w = 8; o.h = num > 68 ? 9 : 8; o.mirrors = 5; o.targets = 3; o.walls = 7 + (num % 4); o.fixed = num > 66 ? 2 : 1; o.pTurn = 0.38; o.extra = 2; }
  else if (num <= 88) { o.w = num > 82 ? 9 : 8; o.h = 9; o.mirrors = 5; o.targets = num > 82 ? 4 : 3; o.walls = 8 + (num % 4); o.fixed = 2; o.emitters = num > 79 ? 2 : 1; o.pTurn = 0.36; o.extra = 2; }
  else { o.w = 9; o.h = num > 95 ? 10 : 9; o.mirrors = 6; o.targets = 4; o.walls = 9 + (num % 3); o.fixed = 2; o.emitters = num >= 96 ? 2 : 1; o.pTurn = 0.34; o.extra = 2; }
  return o;
}

function minPiecesFor(num) {
  if (num <= 4) return 1;
  if (num <= 15) return 2;
  if (num <= 40) return 3;
  if (num <= 60) return 4;
  return 5;
}

function tryBuild(num, rnd, p) {
  const W = p.w, H = p.h;
  const occ = new Map();
  const solution = [];
  const fixed = [];
  const targets = [];
  const visitedCells = new Set();

  // --- маяки на границе
  const border = [];
  for (let x = 0; x < W; x++) { border.push([x, 0, 2]); border.push([x, H - 1, 0]); }
  for (let y = 1; y < H - 1; y++) { border.push([0, y, 1]); border.push([W - 1, y, 3]); }
  shuffle(border, rnd);
  const emitters = [];
  for (let i = 0; i < p.emitters; i++) {
    let chosen = null;
    for (const c of border) {
      if (occ.has(key(c[0], c[1]))) continue;
      if (emitters.some(e => Math.abs(e.x - c[0]) + Math.abs(e.y - c[1]) <= 3)) continue;
      chosen = c; break;
    }
    if (!chosen) return null;
    emitters.push({ x: chosen[0], y: chosen[1], dir: chosen[2] });
    occ.set(key(chosen[0], chosen[1]), { kind: 'emitter' });
  }

  // --- бюджет зеркал на каждый маяк
  const n = emitters.length;
  const budgets = emitters.map(() => ({ mirrors: Math.floor(p.mirrors / n), fixed: Math.floor(p.fixed / n) }));
  for (let i = 0; i < p.mirrors % n; i++) budgets[Math.floor(rnd() * n)].mirrors++;
  for (let i = 0; i < p.fixed % n; i++) budgets[Math.floor(rnd() * n)].fixed++;

  const candidates = emitters.map(() => []);

  for (let ei = 0; ei < n; ei++) {
    const e = emitters[ei], b = budgets[ei];
    let mLeft = b.mirrors, fLeft = b.fixed;
    let d = e.dir;
    let x = e.x + DX[d], y = e.y + DY[d];
    let usedPlayer = false;
    const visitedMain = new Set([key(e.x, e.y)]);
    let steps = 0;

    while (inB(x, y, W, H) && steps++ < W * H * 3) {
      const k = key(x, y);
      if (occ.has(k)) break;
      if (visitedMain.has(k)) break;
      visitedMain.add(k); visitedCells.add(k);

      // зеркало: поворот луча
      let turned = false;
      if ((mLeft + fLeft) > 0 && rnd() < p.pTurn) {
        const opts = rnd() < 0.5 ? ['/', '\\'] : ['\\', '/'];
        for (const o of opts) {
          const nd = SIM.reflect(d, o);
          const nx = x + DX[nd], ny = y + DY[nd];
          if (!inB(nx, ny, W, H)) continue;
          if (occ.has(key(nx, ny)) || visitedMain.has(key(nx, ny))) continue;
          const isFixed = fLeft > 0 && (mLeft === 0 || rnd() < 0.3);
          if (isFixed) {
            occ.set(k, { kind: 'fixed', o: o });
            fixed.push({ x: x, y: y, o: o });
            fLeft--;
          } else {
            occ.set(k, { kind: 'mirror', o: o });
            solution.push({ x: x, y: y, type: 'mirror', o: o });
            mLeft--; usedPlayer = true;
          }
          d = nd; x = nx; y = ny; turned = true;
          break;
        }
      }
      if (turned) continue;

      if (usedPlayer && !occ.has(k)) candidates[ei].push({ x: x, y: y });
      x += DX[d]; y += DY[d];
    }

    if (!candidates[ei].length) return null;
  }

  // --- цели: минимум по одной с каждого маяка, остальные случайно
  const chosen = [];
  const taken = new Set();
  for (let ei = 0; ei < n; ei++) {
    const list = candidates[ei].filter(c => !taken.has(key(c.x, c.y)));
    if (!list.length) return null;
    const c = list[Math.floor(rnd() * list.length)];
    chosen.push(c); taken.add(key(c.x, c.y));
  }
  const pool = [];
  const seenPool = new Set();
  candidates.forEach(list => list.forEach(c => {
    const k = key(c.x, c.y);
    if (taken.has(k) || seenPool.has(k)) return;
    seenPool.add(k); pool.push(c);
  }));
  shuffle(pool, rnd);
  while (chosen.length < p.targets && pool.length) {
    const c = pool.pop(); chosen.push(c); taken.add(key(c.x, c.y));
  }
  if (chosen.length < p.targets) return null;
  chosen.forEach(c => { occ.set(key(c.x, c.y), { kind: 'target' }); targets.push([c.x, c.y]); });

  const level = { w: W, h: H, emitters: emitters, targets: targets, walls: [], fixed: fixed };

  // --- проверка решения
  if (!SIM.simulate(level, solution).lit.every(Boolean)) return null;

  // --- минимизация: убираем ненужные зеркала
  let changed = true;
  while (changed && solution.length > 0) {
    changed = false;
    for (let i = 0; i < solution.length; i++) {
      const trial = solution.filter((_, j) => j !== i);
      if (SIM.simulate(level, trial).lit.every(Boolean)) { solution.splice(i, 1); changed = true; break; }
    }
  }
  if (solution.length < minPiecesFor(num)) return null;
  if (SIM.simulate(level, []).lit.every(Boolean)) return null;

  // --- астероиды подальше от трасс лучей
  const free = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = key(x, y);
    if (occ.has(k) || visitedCells.has(k)) continue;
    free.push([x, y]);
  }
  shuffle(free, rnd);
  level.walls = free.slice(0, Math.min(p.walls, free.length));
  if (!SIM.simulate(level, solution).lit.every(Boolean)) return null;

  return {
    level: level,
    solution: solution,
    inv: { mirror: solution.length + p.extra },
    par: solution.length,
  };
}

const TIPS = {
  1: 'Коснись пустой клетки — появится зеркало. Коснись зеркала — оно повернётся. Двойной тап убирает зеркало. Можно просто вести пальцем по полю!',
  2: 'Луч из маяка должен попасть в кристалл. Зеркало поворачивает луч на 90°.',
  5: 'Веди пальцем по пустым клеткам — зеркала встанут цепочкой. Направление движения задаёт их поворот.',
  8: 'Зажги все кристаллы на поле. Лишние зеркала можно убрать двойным тапом.',
  11: 'Астероиды не пропускают луч — учитывай их при постройке пути.',
  21: 'Золотые зеркала — древние обломки: их нельзя повернуть или убрать.',
  33: 'Чем меньше зеркал потратишь, тем больше звёзд: три звезды — если уложиться в эталон.',
  80: 'Лучей становится больше: у каждого маяка свой цвет, а кристаллы общие.',
  90: 'Финал близко: два маяка и россыпь кристаллов.',
};

const SECTOR_NAMES = ['Край карты', 'Пояс астероидов', 'Туманность Ориона', 'Мёртвый маяк', 'Кристальные поля', 'Разлом', 'Тёмная сторона', 'Эхо пульсара', 'Обитель теней', 'Ядро'];

function generate() {
  const levels = [];
  for (let num = 1; num <= 100; num++) {
    const p = diff(num);
    let built = null;
    for (let attempt = 0; attempt < 2000 && !built; attempt++) {
      const rnd = mulberry32(num * 7919 + attempt * 104729 + 13);
      const res = tryBuild(num, rnd, p);
      if (res) built = res;
    }
    if (!built) {
      console.error('Не удалось построить уровень ' + num, p);
      process.exit(1);
    }
    const lv = built.level;
    levels.push({
      id: num,
      sector: Math.ceil(num / 10),
      w: lv.w, h: lv.h,
      emitters: lv.emitters,
      targets: lv.targets,
      walls: lv.walls,
      fixed: lv.fixed,
      inv: built.inv,
      par: built.par,
      sol: built.solution,
      tip: TIPS[num] || '',
    });
    console.log('#' + String(num).padStart(3) + '  ' + lv.w + 'x' + lv.h +
      '  lam=' + lv.emitters.length +
      '  sol=' + built.solution.length +
      '  inv=' + built.inv.mirror +
      '  targets=' + lv.targets.length + ' walls=' + lv.walls.length + ' fixed=' + lv.fixed.length);
  }
  return levels;
}

function verify(levels) {
  let ok = true;
  levels.forEach((lv, i) => {
    if (lv.id !== i + 1) { console.error('bad id', lv.id); ok = false; }
    const s1 = SIM.simulate(lv, lv.sol);
    if (!s1.lit.every(Boolean)) { console.error('level', lv.id, 'solution does not light all'); ok = false; }
    const s0 = SIM.simulate(lv, []);
    if (s0.lit.every(Boolean)) { console.error('level', lv.id, 'solved with zero pieces'); ok = false; }
    if (lv.inv.mirror < lv.par) { console.error('level', lv.id, 'inventory < solution'); ok = false; }
    if (lv.par !== lv.sol.length) { console.error('level', lv.id, 'par mismatch'); ok = false; }
    const used = new Set();
    const add = (x, y, what) => {
      const k = x + ',' + y;
      if (x < 0 || y < 0 || x >= lv.w || y >= lv.h) { console.error('oob', lv.id, what); ok = false; }
      if (used.has(k)) { console.error('overlap', lv.id, what, k); ok = false; }
      used.add(k);
    };
    lv.emitters.forEach(e => add(e.x, e.y, 'emitter'));
    lv.targets.forEach(t => add(t[0], t[1], 'target'));
    lv.walls.forEach(t => add(t[0], t[1], 'wall'));
    lv.fixed.forEach(f => add(f.x, f.y, 'fixed'));
    lv.sol.forEach(s => add(s.x, s.y, 'sol'));
  });
  if (!ok) process.exit(1);
  console.log('Verification OK for ' + levels.length + ' levels');
}

const levels = generate();
verify(levels);
const out = "'use strict';\n\n/* Сгенерировано tools/gen-levels.cjs — не редактировать вручную. */\nwindow.LASER_LEVELS = " + JSON.stringify(levels) + ";\n";
fs.writeFileSync(path.join(__dirname, '..', 'js', 'levels.js'), out, 'utf8');
console.log('Wrote js/levels.js (' + levels.length + ' levels, ' + out.length + ' bytes)');
console.log('Sectors: ' + SECTOR_NAMES.join(', '));
