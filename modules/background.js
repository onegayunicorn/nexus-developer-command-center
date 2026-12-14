// Animated background: falling neon tetrominoes + a glowing snake that weaves
// between them. Runs on its own canvas, full-bleed behind the telemetry UI.
import { fitCanvas } from './engine.js';

const COLS = 24;
const ROWS = 18;
const COLORS = ['#22d3ee', '#a78bfa', '#f472b6', '#34d399', '#facc15', '#fb7185'];

const TETROMINOES = [
  [[1, 1, 1, 1]],
  [[1, 1], [1, 1]],
  [[0, 1, 0], [1, 1, 1]],
  [[1, 0, 0], [1, 1, 1]],
  [[0, 0, 1], [1, 1, 1]],
  [[1, 1, 0], [0, 1, 1]],
  [[0, 1, 1], [1, 1, 0]],
];

export function initBackground(canvas) {
  const ctx = canvas.getContext('2d');
  const fit = fitCanvas(canvas, { mode: 'stretch' });
  let w = 0, h = 0, cell = 0, dpr = 1;
  let blocks = [];   // settled tetromino cells
  let snake = [];    // [{x,y}]
  let dir = { x: 1, y: 0 };
  let food = { x: 0, y: 0 };
  let raf = 0;
  let last = 0;
  let stepAcc = 0;

  function resize() {
    // Sizing handled by the universal engine (aspect-aware, capped DPR).
    w = fit.w;
    h = fit.h;
    cell = Math.max(8, Math.min(28, Math.floor(w / COLS)));
  }

  function randBlock() {
    const shape = TETROMINOES[(Math.random() * TETROMINOES.length) | 0];
    const color = COLORS[(Math.random() * COLORS.length) | 0];
    const x = (Math.random() * (COLS - shape[0].length)) | 0;
    blocks.push({ shape, color, x, y: -1 });
  }

  function spawnFood() {
    do {
      food = { x: (Math.random() * COLS) | 0, y: (Math.random() * ROWS) | 0 };
    } while (snake.some((s) => s.x === food.x && s.y === food.y));
  }

  function resetSnake() {
    const mid = { x: (COLS / 2) | 0, y: (ROWS / 2) | 0 };
    snake = [mid, { x: mid.x - 1, y: mid.y }, { x: mid.x - 2, y: mid.y }];
    dir = { x: 1, y: 0 };
    spawnFood();
  }

  function stepSnake() {
    const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
    const hitWall = head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS;
    const hitSelf = snake.some((s, i) => i < snake.length - 1 && s.x === head.x && s.y === head.y);
    const hitBlock = blocks.some((b) =>
      b.shape.some((row, ry) => row.some((v, rx) => v && (b.x + rx) === head.x && (b.y + ry) === head.y)),
    );
    if (hitWall || hitSelf || hitBlock) {
      // steer back toward center on collision
      const toward = {
        x: head.x < 0 ? 1 : head.x >= COLS ? -1 : 0,
        y: head.y < 0 ? 1 : head.y >= ROWS ? -1 : 0,
      };
      if (toward.x !== 0) dir = { x: toward.x, y: 0 };
      else if (toward.y !== 0) dir = { x: 0, y: toward.y };
      else dir = { x: -dir.x, y: -dir.y };
      return;
    }
    snake.unshift(head);
    if (head.x === food.x && head.y === food.y) {
      spawnFood();
    } else {
      snake.pop();
    }
  }

  function stepBlocks() {
    if (Math.random() < 0.06 && blocks.length < 14) randBlock();
    for (const b of blocks) b.y += 0.05;
    blocks = blocks.filter((b) => b.y < ROWS);
  }

  // --- Touch gestures: tap spawns a tetromino at that spot, swipe steers the
  // snake. These give the Home background a tactile, playable feel on mobile. ---
  let touchStart = null;
  function spawnAt(x, y) {
    if (blocks.length >= 16) return;
    const shape = TETROMINOES[(Math.random() * TETROMINOES.length) | 0];
    const color = COLORS[(Math.random() * COLORS.length) | 0];
    const bx = Math.max(0, Math.min(COLS - shape[0].length, Math.floor(x / cell)));
    blocks.push({ shape, color, x: bx, y: -1 });
  }
  function onBgTouchStart(e) {
    if (e.touches && e.touches.length === 1) {
      const t = e.touches[0];
      touchStart = { x: t.clientX, y: t.clientY };
    }
  }
  function onBgTouchMove(e) {
    if (e.touches && e.touches.length === 1 && touchStart) {
      e.preventDefault();
      const t = e.touches[0];
      const dx = t.clientX - touchStart.x;
      const dy = t.clientY - touchStart.y;
      if (Math.abs(dx) > 28 || Math.abs(dy) > 28) {
        if (Math.abs(dx) > Math.abs(dy)) dir = { x: dx > 0 ? 1 : -1, y: 0 };
        else dir = { x: 0, y: dy > 0 ? 1 : -1 };
        touchStart = { x: t.clientX, y: t.clientY };
      }
    }
  }
  function onBgTouchEnd(e) {
    if (touchStart && (!e.touches || e.touches.length === 0)) {
      const rect = canvas.getBoundingClientRect();
      const ct = e.changedTouches?.[0];
      spawnAt((ct ? ct.clientX : 0) - rect.left, (ct ? ct.clientY : 0) - rect.top);
      touchStart = null;
    }
  }
  // Pointer fallback for desktop mouse clicks on empty canvas areas.
  function onBgClick(e) {
    const rect = canvas.getBoundingClientRect();
    spawnAt(e.clientX - rect.left, e.clientY - rect.top);
  }

  function frame(ts) {
    if (!last) last = ts;
    const dt = ts - last;
    last = ts;
    stepAcc += dt;
    if (stepAcc > 160) {
      stepAcc = 0;
      stepSnake();
      stepBlocks();
    }
    draw();
    raf = requestAnimationFrame(frame);
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);
    const grid = ctx.createLinearGradient(0, 0, w, h);
    grid.addColorStop(0, 'rgba(6,6,14,0.0)');
    grid.addColorStop(1, 'rgba(6,6,14,0.0)');
    ctx.fillStyle = grid;
    ctx.fillRect(0, 0, w, h);

    // faint grid
    ctx.strokeStyle = 'rgba(34,211,238,0.04)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= COLS; x++) {
      ctx.beginPath();
      ctx.moveTo(x * cell, 0);
      ctx.lineTo(x * cell, h);
      ctx.stroke();
    }
    for (let y = 0; y <= ROWS; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * cell);
      ctx.lineTo(w, y * cell);
      ctx.stroke();
    }

    // settled blocks
    for (const b of blocks) {
      ctx.fillStyle = b.color;
      ctx.shadowColor = b.color;
      ctx.shadowBlur = 18;
      for (let ry = 0; ry < b.shape.length; ry++) {
        for (let rx = 0; rx < b.shape[ry].length; rx++) {
          if (!b.shape[ry][rx]) continue;
          const px = (b.x + rx) * cell;
          const py = (b.y + ry) * cell;
          ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
        }
      }
      ctx.shadowBlur = 0;
    }

    // snake body
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#22d3ee');
    grad.addColorStop(1, '#a78bfa');
    for (let i = snake.length - 1; i >= 0; i--) {
      const s = snake[i];
      const alpha = 0.35 + 0.65 * (1 - i / snake.length);
      ctx.fillStyle = grad;
      ctx.globalAlpha = alpha;
      ctx.shadowColor = '#22d3ee';
      ctx.shadowBlur = 16;
      const pad = 2;
      ctx.beginPath();
      ctx.roundRect(s.x * cell + pad, s.y * cell + pad, cell - pad * 2, cell - pad * 2, 4);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;

    // food
    ctx.fillStyle = '#f472b6';
    ctx.shadowColor = '#f472b6';
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.arc(food.x * cell + cell / 2, food.y * cell + cell / 2, cell * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  function start() {
    resetSnake();
    resize();
    window.addEventListener('resize', resize);
    canvas.addEventListener('touchstart', onBgTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onBgTouchMove, { passive: false });
    canvas.addEventListener('touchend', onBgTouchEnd);
    canvas.addEventListener('click', onBgClick);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
    canvas.removeEventListener('touchstart', onBgTouchStart);
    canvas.removeEventListener('touchmove', onBgTouchMove);
    canvas.removeEventListener('touchend', onBgTouchEnd);
    canvas.removeEventListener('click', onBgClick);
  }

  start();
  return { stop, pulse: stepBlocks, steer: (d) => { dir = d; } };
}
