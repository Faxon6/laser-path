'use strict';

/* Симулятор лазерных лучей. Общий для игры (браузер) и генератора уровней (Node). */
(function (root) {
  // 0: вверх, 1: вправо, 2: вниз, 3: влево
  const DX = [0, 1, 0, -1];
  const DY = [-1, 0, 1, 0];
  const SLASH = [1, 0, 3, 2];      // '/'
  const BACKSLASH = [3, 2, 1, 0];  // '\\'

  function reflect(dir, o) {
    return o === '/' ? SLASH[dir] : BACKSLASH[dir];
  }

  function buildCells(level, pieces) {
    const cells = new Map();
    (level.walls || []).forEach(w => cells.set(w[0] + ',' + w[1], { kind: 'wall' }));
    (level.fixed || []).forEach(f => cells.set(f.x + ',' + f.y, { kind: 'mirror', o: f.o, fixed: true }));
    (level.emitters || []).forEach((e, i) => cells.set(e.x + ',' + e.y, { kind: 'emitter', dir: e.dir, color: i }));
    (level.targets || []).forEach((t, i) => cells.set(t[0] + ',' + t[1], { kind: 'target', idx: i }));
    (pieces || []).forEach(p => cells.set(p.x + ',' + p.y, { kind: p.type, o: p.o }));
    return cells;
  }

  // Возвращает { lit: [bool...], beams: [{ color, points: [{x,y}...] }] }
  function simulate(level, pieces) {
    const cells = buildCells(level, pieces);
    const lit = (level.targets || []).map(() => false);
    const beams = [];
    (level.emitters || []).forEach((e, ei) => {
      const stack = [{ x: e.x + DX[e.dir], y: e.y + DY[e.dir], dir: e.dir, pts: [{ x: e.x, y: e.y }] }];
      const seen = new Set();
      let guard = 0;
      while (stack.length && guard++ < 4000) {
        const s = stack.pop();
        if (s.x < 0 || s.y < 0 || s.x >= level.w || s.y >= level.h) {
          let ex = s.x, ey = s.y;
          if (s.x < 0) ex = -1; if (s.x >= level.w) ex = level.w;
          if (s.y < 0) ey = -1; if (s.y >= level.h) ey = level.h;
          beams.push({ color: ei, points: s.pts.concat([{ x: ex, y: ey }]) });
          continue;
        }
        const pts = s.pts.concat([{ x: s.x, y: s.y }]);
        const key = s.x + ',' + s.y + ',' + s.dir;
        if (seen.has(key)) { beams.push({ color: ei, points: pts }); continue; }
        seen.add(key);
        const cell = cells.get(s.x + ',' + s.y);
        if (!cell) {
          stack.push({ x: s.x + DX[s.dir], y: s.y + DY[s.dir], dir: s.dir, pts });
          continue;
        }
        if (cell.kind === 'wall' || cell.kind === 'emitter') {
          beams.push({ color: ei, points: pts });
          continue;
        }
        if (cell.kind === 'target') {
          lit[cell.idx] = true;
          stack.push({ x: s.x + DX[s.dir], y: s.y + DY[s.dir], dir: s.dir, pts });
          continue;
        }
        if (cell.kind === 'mirror') {
          const nd = reflect(s.dir, cell.o);
          stack.push({ x: s.x + DX[nd], y: s.y + DY[nd], dir: nd, pts });
          continue;
        }
        if (cell.kind === 'prism') {
          stack.push({ x: s.x + DX[s.dir], y: s.y + DY[s.dir], dir: s.dir, pts });
          const nd = reflect(s.dir, cell.o);
          stack.push({ x: s.x + DX[nd], y: s.y + DY[nd], dir: nd, pts: pts.slice() });
          continue;
        }
      }
    });
    return { lit, beams };
  }

  const api = { DX, DY, reflect, buildCells, simulate };
  root.LaserSim = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
