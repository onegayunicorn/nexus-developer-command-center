// Neural Mesh: interactive 5D spatial node graph. Memories are embedded to a
// 5-dimensional vector and projected to screen space (3 axes + color + size as
// the extra 2 "spatial" dims). Drag to orbit, scroll to zoom, click to focus.
import { fitCanvas } from './engine.js';

export function initMesh(canvas, memories) {
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1;
  let raf = 0;
  let rot = { x: -0.6, y: 0.4, z: 0 };
  let targetRot = { x: -0.6, y: 0.4, z: 0 };
  let zoom = 1;
  let dragging = false, px = 0, py = 0;
  let moved = false;
  let selectedIdx = -1;
  let onSelect = null;
  let nodes = [];
  let links = [];
  let time = 0;

  // Route sizing through the universal engine: aspect-aware fit, capped DPR,
  // ResizeObserver + orientation handling all live in modules/engine.js.
  const fit = fitCanvas(canvas, {
    mode: 'stretch',
    onResize: (nw, nh, ndpr) => {
      w = nw;
      h = nh;
      dpr = ndpr;
    },
  });

  function embed(text) {
    // Deterministic 5-dim hash embedding from the text (stable across reloads).
    let v = [0, 0, 0, 0, 0];
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      v[i % 5] += (c % 97) / 97;
    }
    const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
    return v.map((x) => x / norm);
  }

  function buildGraph(list) {
    const list2 = list && list.length ? list : defaultMemories();
    nodes = list2.map((m) => ({
      id: m.id,
      label: m.text,
      v: m.vector || embed(m.text),
      ts: m.ts || 0,
    }));
    links = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const d = dist(nodes[i].v, nodes[j].v);
        if (d < 1.6) links.push([i, j, 1 - d / 1.6]);
      }
    }
  }

  function dist(a, b) {
    return Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
  }

  function defaultMemories() {
    const txt = [
      'Boot sequence complete',
      'Integrate repository tree',
      'Security integrity verified',
      'Communication bridge online',
      'Vector memory mapping',
      'Truth center armed',
      'Cloud control handshake',
      'Module forge ready',
    ];
    return txt.map((text, i) => ({ id: `seed-${i}`, text, vector: embed(text), ts: Date.now() - (8 - i) * 60000 }));
  }

  function project(v) {
    // 5d -> 3d rotation then perspective.
    const [a, b, c, d, e] = v;
    let x = a * 1.2 + c * 0.4;
    let y = b * 1.0 - d * 0.3;
    let z = e * 1.2;
    // rotate Y
    const cy = Math.cos(targetRot.y), sy = Math.sin(targetRot.y);
    let x1 = x * cy - z * sy, z1 = x * sy + z * cy;
    // rotate X
    const cx = Math.cos(targetRot.x), sx = Math.sin(targetRot.x);
    let y1 = y * cx - z1 * sx, z2 = y * sx + z1 * cx;
    const scale = zoom * Math.min(w, h) * 0.16;
    const persp = 4 / (4 + z2);
    return {
      sx: w / 2 + x1 * scale * persp,
      sy: h / 2 + y1 * scale * persp,
      sz: z2,
      persp,
      extra: (c - d) * 0.5,   // 4th spatial dim -> hue shift
      size: 0.6 + Math.abs(e), // 5th dim -> node size
    };
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);
    time += 0.01;

    // subtle nebula backdrop
    const bg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) / 2);
    bg.addColorStop(0, 'rgba(34,211,238,0.06)');
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const proj = nodes.map((n) => project(n.v));

    // links
    for (const [i, j, t] of links) {
      const pi = proj[i], pj = proj[j];
      ctx.strokeStyle = `rgba(34,211,238,${0.12 + t * 0.25})`;
      ctx.lineWidth = 1 + t;
      ctx.beginPath();
      ctx.moveTo(pi.sx, pi.sy);
      ctx.lineTo(pj.sx, pj.sy);
      ctx.stroke();
    }

    // nodes
    for (let i = 0; i < nodes.length; i++) {
      const p = proj[i];
      const hue = 190 + p.extra * 90;
      const size = (p.size * 7 + 4) * p.persp;
      ctx.globalAlpha = Math.min(1, p.persp + 0.3);
      ctx.fillStyle = `hsl(${hue}, 90%, 62%)`;
      ctx.shadowColor = `hsl(${hue}, 90%, 62%)`;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      // pulsing ring
      ctx.strokeStyle = `hsl(${hue}, 90%, 62%)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, size + 3 + Math.sin(time * 3 + i) * 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // nearest label
    let best = null, bestD = 1e9;
    for (let i = 0; i < proj.length; i++) {
      const dx = proj[i].sx - w / 2, dy = proj[i].sy - h / 2;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    // highlight selection
    if (selectedIdx >= 0 && proj[selectedIdx]) {
      const p = proj[selectedIdx];
      ctx.strokeStyle = 'rgba(167,139,250,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, p.size * 7 + 6 + Math.sin(time * 4) * 2, 0, Math.PI * 2);
      ctx.stroke();
      // connector to nearest label
      ctx.strokeStyle = 'rgba(167,139,250,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.sx, p.sy);
      ctx.lineTo(proj[best]?.sx ?? p.sx, proj[best]?.sy ?? p.sy);
      ctx.stroke();
    }
    if (best != null) {
      const p = proj[best];
      ctx.fillStyle = 'rgba(226,232,240,0.92)';
      ctx.font = '600 12px ui-monospace, monospace';
      ctx.textAlign = 'center';
      const label = nodes[best].label.length > 28 ? nodes[best].label.slice(0, 28) + '…' : nodes[best].label;
      ctx.fillText(selectedIdx === best ? '● ' + label : label, p.sx, p.sy - 12);
    }
  }

  function frame() {
    rot.x += (targetRot.x - rot.x) * 0.08;
    rot.y += (targetRot.y - rot.y) * 0.08;
    targetRot.z = rot.z;
    draw();
    raf = requestAnimationFrame(frame);
  }

  function onDown(e) { dragging = true; moved = false; px = e.clientX; py = e.clientY; }
  function onMove(e) {
    if (!dragging) return;
    const dx = e.clientX - px, dy = e.clientY - py;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
    targetRot.y += dx * 0.008;
    targetRot.x += dy * 0.008;
    targetRot.x = Math.max(-1.5, Math.min(1.5, targetRot.x));
    px = e.clientX; py = e.clientY;
  }
  function onUp(e) {
    dragging = false;
    if (!moved && onSelect) {
      // hit-test against projected nodes
      const proj = nodes.map((n) => project(n.v));
      let hit = -1, hitD = 1e9;
      for (let i = 0; i < proj.length; i++) {
        const dx = proj[i].sx - e.clientX, dy = proj[i].sy - e.clientY;
        const d = dx * dx + dy * dy;
        if (d < hitD) { hitD = d; hit = i; }
      }
      if (hit >= 0 && hitD < 900) selectedIdx = hit;
      else selectedIdx = -1;
      onSelect(selectedIdx >= 0 ? nodes[selectedIdx] : null, selectedIdx);
    }
  }
  function onWheel(e) {
    e.preventDefault();
    zoom = Math.max(0.4, Math.min(3, zoom + (e.deltaY < 0 ? 0.1 : -0.1)));
  }

  // Touch support: single-finger drag rotates (handled via pointer events),
  // two-finger pinch zooms. During a pinch we suspend rotation.
  let pinchDist = 0;
  let pinching = false;
  function onTouchStart(e) {
    if (e.touches.length === 2) {
      pinching = true;
      dragging = false;
      pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      e.preventDefault();
    }
  }
  function onTouchMove(e) {
    if (pinching && e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      if (pinchDist > 0) zoom = Math.max(0.4, Math.min(3, zoom * (d / pinchDist)));
      pinchDist = d;
      e.preventDefault();
    }
  }
  function onTouchEnd(e) {
    if (e.touches.length < 2) pinching = false;
  }

  function bind() {
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd);
    canvas.addEventListener('touchcancel', onTouchEnd);
  }
  function unbind() {
    canvas.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('touchstart', onTouchStart);
    canvas.removeEventListener('touchmove', onTouchMove);
    canvas.removeEventListener('touchend', onTouchEnd);
    canvas.removeEventListener('touchcancel', onTouchEnd);
  }

  buildGraph(memories);
  bind();
  raf = requestAnimationFrame(frame);

  return {
    stop() { cancelAnimationFrame(raf); unbind(); },
    setData(list) { buildGraph(list); },
    onSelect(fn) { onSelect = fn; },
    clearSelection() { selectedIdx = -1; },
    resetView() { zoom = 1; targetRot.x = -0.6; targetRot.y = 0.4; },
    updateNode(id, text) {
      const idx = nodes.findIndex((n) => n.id === id);
      if (idx < 0) return false;
      nodes[idx].label = text;
      nodes[idx].v = embed(text);
      // Rebuild link topology for the updated embedding.
      links = [];
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const d = dist(nodes[i].v, nodes[j].v);
          if (d < 1.6) links.push([i, j, 1 - d / 1.6]);
        }
      }
      return true;
    },
  };
}
