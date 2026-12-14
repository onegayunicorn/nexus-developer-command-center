// Universal render engine: aspect-ratio-aware canvas fitting + a WebGL shader
// layer. Every canvas in the app (background, neural mesh) registers here so
// sizing, DPR, orientation and the shader backdrop behave identically everywhere.

const DPR_CAP = 2; // cap backing-store scale; keeps fill-rate sane on phones

/**
 * Fit a canvas to its element with correct aspect handling.
 * mode 'stretch' fills the box exactly (grids, meshes).
 * mode 'cover' | 'contain' preserve `aspect` inside the parent box.
 * Returns { w, h, aspect, detach } — w/h are logical (CSS) pixels.
 */
export function fitCanvas(canvas, opts = {}) {
  const { mode = 'stretch', aspect = null, onResize = null } = opts;
  let w = 0;
  let h = 0;
  let ro = null;

  function apply() {
    const parent = canvas.parentElement || document.body;
    const pw = parent.clientWidth || window.innerWidth;
    const ph = parent.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);

    if (mode === 'stretch' || !aspect) {
      w = pw;
      h = ph;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
    } else {
      // preserve aspect inside the parent box
      const boxAR = pw / Math.max(1, ph);
      let cw;
      let ch;
      if (mode === 'cover' ? boxAR > aspect : boxAR < aspect) {
        cw = pw;
        ch = pw / aspect;
      } else {
        ch = ph;
        cw = ph * aspect;
      }
      w = cw;
      h = ch;
      canvas.style.width = Math.round(cw) + 'px';
      canvas.style.height = Math.round(ch) + 'px';
    }

    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    onResize && onResize(w, h, dpr);
  }

  apply();
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(apply);
    ro.observe(canvas.parentElement || canvas);
  }
  window.addEventListener('orientationchange', apply);
  window.addEventListener('resize', apply);

  return {
    get w() { return w; },
    get h() { return h; },
    detach() {
      if (ro) ro.disconnect();
      window.removeEventListener('orientationchange', apply);
      window.removeEventListener('resize', apply);
    },
  };
}

/**
 * Shader engine: runs a fullscreen fragment shader on a canvas behind the UI.
 * Falls back gracefully (returns null) when WebGL is unavailable, so callers
 * can simply skip the effect. Pauses automatically when the tab is hidden.
 */
const VERT = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

// Neon lattice: drifting grid + slow plasma glow in the NEXUS cyan/violet.
const FRAG = `
precision mediump float;
uniform vec2 u_res;
uniform float u_time;

float grid(vec2 p, float scale, float thick) {
  vec2 g = abs(fract(p * scale - 0.5) - 0.5) / fwidth(p * scale);
  return 1.0 - min(min(g.x, g.y) / thick, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  vec2 p = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);

  float t = u_time * 0.05;
  // slow plasma drift
  float plasma = sin(p.x * 3.0 + t) * cos(p.y * 2.5 - t * 1.3)
               + sin((p.x + p.y) * 2.0 + t * 0.7);
  plasma = plasma * 0.25 + 0.5;

  // perspective-ish lattice: lines compress toward the top
  float persp = mix(1.0, 0.45, uv.y);
  vec2 gp = vec2(p.x, p.y + 0.35 * (1.0 - uv.y));
  float lines = grid(gp * persp, 6.0, 1.4) * 0.6
              + grid(gp * persp, 24.0, 1.0) * 0.25;

  vec3 cyan = vec3(0.13, 0.83, 0.93);
  vec3 violet = vec3(0.65, 0.54, 0.98);
  vec3 base = mix(vec3(0.02, 0.02, 0.05), vec3(0.03, 0.05, 0.10), uv.y);
  vec3 col = base
    + cyan * lines * (0.30 + 0.25 * plasma)
    + violet * pow(1.0 - uv.y, 3.0) * 0.20
    + cyan * plasma * 0.05;

  // vignette keeps the center readable under UI text
  float vig = smoothstep(1.2, 0.3, length(p));
  gl_FragColor = vec4(col * vig, 1.0);
}
`;

export function initShaderEngine(canvas, opts = {}) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false })
    || canvas.getContext('experimental-webgl');
  if (!gl) return null;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  }

  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, opts.fragment || FRAG);
  if (!vs || !fs) return null;

  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, 'u_res');
  const uTime = gl.getUniformLocation(prog, 'u_time');

  const fit = fitCanvas(canvas, { mode: 'stretch' });
  let raf = 0;
  let start = performance.now();
  let running = true;

  function frame(now) {
    if (!running) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, (now - start) / 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    raf = requestAnimationFrame(frame);
  }

  function play() {
    if (running) return;
    running = true;
    start = performance.now() - 0; // resume timeline
    raf = requestAnimationFrame(frame);
  }
  function pause() {
    running = false;
    cancelAnimationFrame(raf);
  }
  function setEnabled(on) {
    if (on) play(); else pause();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') play();
    else pause();
  });

  play();
  return {
    canvas,
    setEnabled,
    get enabled() { return running; },
    destroy() { pause(); fit.detach(); },
  };
}
