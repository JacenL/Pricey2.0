// Paper, twine, pencil lines and light, drawn with WebGL. No library.
// It knows nothing about prices or moments. scene.js says where things are, and this draws them.
(() => {
  "use strict";

  const { SPAN, randomFrom } = globalThis.PriceyPencil;
  const LENS = 1500; // How far the eye is from the screen.
  const GRAIN = 170; // Units covered by one tile of paper fibres.

  const HEAD = `#version 300 es
  precision highp float;
  `;

  // ---- what every sheet of paper has in common ----
  const PAPER_VERTEX = `${HEAD}
  layout(location=0) in vec2 aUnit; layout(location=1) in vec3 aAt; layout(location=2) in vec3 aNormal;
  uniform vec2 uView;
  out vec2 vUnit; out vec3 vNormal;
  void main() {
    vUnit = aUnit; vNormal = aNormal;
    gl_Position = vec4((aAt.x / uView.x * 2. - 1.) * aAt.z, (1. - aAt.y / uView.y * 2.) * aAt.z, 0., aAt.z);
  }`;

  // The outline of a tag: a die-cut top, a punched hole, a line of small holes, and a ragged edge once it is torn.
  const FORM = `
  uniform vec4 uForm; // half width, top, bottom, cut corner
  uniform vec4 uHole; // y, radius, ring, y of the line of small holes
  uniform vec2 uTorn; // 1 when the top, the bottom is torn
  float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
  float rough(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.), f * f * (3. - 2. * f)); }
  float smax(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return max(a, b) + h * h * k * .25; }
  float rag(float x) { return (rough(x * .55) - .5) * 2.6 + (rough(x * 1.9 + 40.) - .5) * 1.5; }
  float edge(vec2 p) {
    float top = uForm.y - p.y;
    float bottom = p.y - uForm.z;
    float r = uForm.w * .11;
    if (uTorn.x > .5) top += rag(p.x);
    if (uTorn.y > .5) bottom -= rag(p.x);
    float side = abs(p.x) - uForm.x;
    float d = smax(side, bottom, r);
    d = uTorn.x > .5 ? max(d, top) : smax(smax(d, top, r), (side + top + uForm.w) * .7071, r * 1.6);
    return d;
  }
  float small(vec2 p) {
    if (uHole.w < 0.) return -99.;
    return 1.9 - length(vec2(mod(p.x, 8.) - 4., p.y - uHole.w));
  }`;

  const PAPER_FRAGMENT = `${HEAD}
  in vec2 vUnit; in vec3 vNormal; out vec4 color;
  uniform sampler2D uPrint, uFibre;
  uniform vec4 uSheet; // width, height and first unit of the print, side: 1 or -1
  uniform vec3 uPaper, uShade, uFleck, uCore, uPencil, uAccent, uStub, uStubPencil;
  uniform float uTime, uLayer, uTear, uShine;
  uniform vec4 uFace; // x, y, size, how open the eyes are
  uniform vec4 uMood; // look x, look y, wide, glad
  ${FORM}
  const vec3 LIGHT = vec3(-.40, -.53, .748);
  float oval(vec2 p, vec2 r) { float k = length(p / r); return (k - 1.) * min(r.x, r.y); }
  float arc(vec2 p, float r, float w, float half_) { // open side up
    float a = atan(p.x, p.y);
    a = clamp(a, -half_, half_);
    return length(p - r * vec2(sin(a), cos(a))) - w;
  }
  void main() {
    vec2 p = vUnit;
    float px = max(length(vec2(dFdx(p.x), dFdy(p.x))), length(vec2(dFdx(p.y), dFdy(p.y))));
    float hole = length(vec2(p.x, p.y - uHole.x));
    float d = edge(p);
    float out_ = max(max(d, uHole.y - hole), small(p));
    float a = clamp(.5 - out_ / px, 0., 1.);
    if (a <= 0.) discard;
    vec3 fibre = texture(uFibre, p / ${GRAIN}.).rgb;
    float stub = step(uTear, p.y + (uTorn.x + uTorn.y > .5 ? rag(p.x) : 0.)) * step(0., uSheet.w);
    vec3 n = vNormal * uSheet.w;
    // Fibres lie in the sheet and catch the light from the side.
    float gx = texture(uFibre, (p + vec2(.55, 0.)) / ${GRAIN}.).g - fibre.g;
    float gy = texture(uFibre, (p + vec2(0., .55)) / ${GRAIN}.).g - fibre.g;
    float near = clamp(1.4 - px, 0., 1.);
    vec3 calm = n;
    n = normalize(n + vec3(gx, gy, 0.) * -.30 * near);
    float lit = 1. + (dot(n, LIGHT) - LIGHT.z) * .95;

    if (uLayer > .5) { // the cut edge, seen beside the sheet
      vec3 c = mix(uShade, uCore, clamp(lit * .9, 0., 1.));
      color = vec4(c * a, a);
      return;
    }

    vec3 paper = mix(uPaper, uStub, stub);
    vec3 dark = mix(uShade, uStub * .35, stub);
    paper *= 1. + (fibre.b - .5) * .035 + (fibre.g - .5) * .03 * near;
    paper = mix(paper, uFleck, smoothstep(.70, .86, texture(uFibre, p.yx / 260. + .37).g) * .22 * near * (1. - stub));
    // A paper ring around the hole, glued on, and the burr that the punch left.
    float ring = hole - uHole.z;
    vec2 toward = normalize(vec2(p.x, p.y - uHole.x) + 1e-4);
    float side = dot(toward, vec2(-.6, -.8)) * uSheet.w;
    lit += exp(-ring * ring * 1.6) * side * .12 * step(.5, uHole.z);
    lit += exp(-pow((hole - uHole.y - 1.1) * .9, 2.)) * -side * .13;
    // The sheet is a little thinner at its edge.
    lit += smoothstep(-2.2, 0., d) * .035;

    vec2 at = vec2((p.x * uSheet.w + uSheet.x * .5) / uSheet.x, (p.y - uSheet.z) / uSheet.y);
    vec4 mark = texture(uPrint, at);
    float early = mark.g / max(mark.r, .004);
    float reached = (1. - early) * ${SPAN.toFixed(1)};
    float now = mark.r * smoothstep(reached - .012, reached + .012, uTime + .012);
    float blue = mark.b / max(mark.r, .004);

    if (uFace.w >= 0.) {
      vec2 f = (p - uFace.xy) / uFace.z - uMood.xy * vec2(3.2, 2.4);
      float big = 1. + uMood.z * .42;
      float best = 9.;
      for (int i = 0; i < 2; i++) {
        vec2 e = f - vec2(i == 0 ? -17. : 17., 0.);
        float open = oval(e, vec2(3.7, 5. * max(.06, uFace.w)) * big);
        vec2 g = e - uMood.xy * .9 - vec2(-1.1, -1.9) * big;
        open = max(open, (1.25 * big - length(g)) * step(.5, uFace.w));
        float glad = arc(vec2(e.x, -(e.y - 3.2)), 5., .95, 1.05);
        float shut = arc(e + vec2(0., 3.6), 5., .9, .95);
        float eye = uMood.w > .5 ? glad : (uFace.w < .22 ? shut : open);
        best = min(best, eye);
      }
      vec2 m = f - vec2(0., 9.4);
      float mouth = uMood.z > .5 ? abs(oval(m - vec2(0., 1.4), vec2(2.5, 3.))) - .8 : arc(m + vec2(0., 5.4), 7.6 + uMood.w * .4, 1., .68 + uMood.w * .28);
      best = min(best, mouth);
      float s = px / uFace.z;
      float ink = clamp(.5 - best / max(s, .5), 0., 1.);
      if (ink > now) { now = ink; blue = 0.; }
    }

    // Graphite holds on to the high spots of the sheet: solid where the pencil pressed, grainy at the edge.
    float tooth = smoothstep(.24, .80, fibre.r);
    float held = smoothstep(-.10, .13, now - .10 - .72 * tooth);
    held = mix(now, held, near) * (.90 + .10 * now);
    vec3 pencil = mix(mix(uPencil, uAccent, blue), uStubPencil, stub);
    // It shines a little while the sheet turns through the light. Never at rest, so it costs no contrast.
    float shine = pow(clamp(dot(normalize(mix(calm, n, .25)), normalize(LIGHT + vec3(0., 0., 1.))) , 0., 1.), 30.);
    float still = pow(clamp(normalize(LIGHT + vec3(0., 0., 1.)).z, 0., 1.), 30.);
    pencil += vec3(.62, .66, .72) * clamp((shine - still + .02) * 1.8, 0., .45) * uShine * (1. - stub) * (1. - blue);

    vec3 c = mix(dark, paper, clamp(lit, 0., 1.));
    c += max(lit - 1., 0.) * vec3(.35);
    c = mix(c, pencil * mix(1., clamp(lit, .5, 1.), .35), held);
    // Where it was torn, the undyed middle of the sheet shows.
    float torn = uTorn.x > .5 ? smoothstep(3.2, .4, p.y - uForm.y - rag(p.x) + rough(p.x * 1.3) * 1.4) : 0.;
    torn = max(torn, uTorn.y > .5 ? smoothstep(2.2, .2, uForm.z + rag(p.x) - p.y + rough(p.x * 1.1 + 9.) * 1.2) : 0.);
    c = mix(c, uCore * mix(.86, 1., fibre.r) * clamp(lit, .5, 1.), torn * .95);
    color = vec4(c * a, a);
  }`;

  const SHADOW_VERTEX = `${HEAD}
  layout(location=0) in vec2 aUnit; layout(location=1) in vec3 aAt;
  uniform vec2 uView;
  out vec2 vUnit; out float vHigh;
  void main() {
    vUnit = aUnit; vHigh = aAt.z;
    gl_Position = vec4(aAt.x / uView.x * 2. - 1., 1. - aAt.y / uView.y * 2., 0., 1.);
  }`;
  // The higher the paper is above the surface, the softer and paler its shadow.
  const SHADOW_FRAGMENT = `${HEAD}
  in vec2 vUnit; in float vHigh; out vec4 color;
  uniform float uSize, uStrength; uniform vec3 uDark;
  ${FORM}
  void main() {
    float soft = (3. + max(vHigh, 0.) * .62) / uSize;
    // Each side fades by itself, and together they round the corners, as a real shadow does.
    float side = abs(vUnit.x) - uForm.x, top = uForm.y - vUnit.y;
    vec4 k4 = clamp(.5 - vec4(side, top, vUnit.y - uForm.z, uTorn.x > .5 ? -99. : (side + top + uForm.w) * .7071) / (2.2 * soft), 0., 1.);
    k4 = k4 * k4 * (3. - 2. * k4);
    float k = k4.x * k4.y * k4.z * k4.w;
    float hole = smoothstep(-soft * .5, soft * .5, length(vec2(vUnit.x, vUnit.y - uHole.x)) - uHole.y);
    float a = k * mix(1., hole, .6) * uStrength / (1. + max(vHigh, 0.) * .011);
    color = vec4(uDark * a, a);
  }`;

  const TWINE_VERTEX = `${HEAD}
  layout(location=0) in vec4 aAt; layout(location=1) in vec2 aNormal; // x, y, across, along
  uniform vec2 uView, uShift; uniform float uWide;
  out float vAcross, vAlong; out vec2 vNormal;
  void main() {
    vAcross = aAt.z; vAlong = aAt.w; vNormal = aNormal;
    vec2 p = aAt.xy + uShift + aNormal * aAt.z * uWide * .5;
    gl_Position = vec4(p.x / uView.x * 2. - 1., 1. - p.y / uView.y * 2., 0., 1.);
  }`;
  const TWINE_FRAGMENT = `${HEAD}
  in float vAcross, vAlong; in vec2 vNormal; out vec4 color;
  uniform vec3 uA, uB; uniform float uCore, uShadow, uPx;
  void main() {
    float across = vAcross;
    if (uShadow > 0.) {
      float s = 1. - smoothstep(.1, 1., abs(across));
      color = vec4(0., 0., 0., s * uShadow);
      return;
    }
    // Two plies laid around each other. Each has its own round back and its own fine strands.
    float turn = vAlong / (uCore * 2.05) + across * .36;
    float ply = fract(turn);
    float half_ = fract(ply * 2.) - .5;
    float back = cos(half_ * 3.1416);
    float strands = sin(half_ * 24. + across * 3.) * .5 + .5;
    vec3 c = ply < .5 ? uA : uB;
    float round_ = dot(vNormal, vec2(-.6, -.8)) * across;
    float lit = (.42 + .58 * sqrt(back)) * (.80 + .34 * round_ - .22 * across * across) * (.95 + .07 * strands);
    // The plies bulge past the edge, so the outline of twine is never straight.
    float reach = .80 + .17 * back + .03 * strands;
    float a = clamp((reach - abs(across)) / uPx + .5, 0., 1.);
    color = vec4(c * min(lit * 1.08, 1.05) * a, a);
  }`;

  const LINE_VERTEX = `${HEAD}
  layout(location=0) in vec4 aAt; layout(location=1) in vec4 aMore; // x, y, normal; across, part, wobble, long
  uniform vec2 uView; uniform vec3 uCam; uniform vec4 uOut; uniform vec4 uPluck; uniform float uWide;
  out float vAcross, vPart, vLong;
  void main() {
    vAcross = aMore.x; vPart = aMore.y; vLong = aMore.w * uCam.x;
    float from = abs(aMore.y - uPluck.x); from = min(from, 1. - from);
    float wave = uPluck.y * sin(from * uPluck.w - uPluck.z) * exp(-from * 5.);
    vec2 p = aAt.xy * uCam.x + uCam.yz + aAt.zw * (uOut.x + aMore.z * uOut.y + wave + aMore.x * uWide * .5);
    gl_Position = vec4(p.x / uView.x * 2. - 1., 1. - p.y / uView.y * 2., 0., 1.);
  }`;
  // A pencil on a picture: grain, pressure that comes and goes, and ends that lift off.
  const LINE_FRAGMENT = `${HEAD}
  in float vAcross, vPart, vLong; out vec4 color;
  uniform sampler2D uFibre; uniform vec3 uColor; uniform vec2 uSpan; uniform float uAlpha, uWide, uSoft, uWhole;
  void main() {
    if (vPart < uSpan.x || vPart > uSpan.y) discard;
    float off = abs(vAcross);
    if (uSoft > .5) { float a = (1. - smoothstep(.0, 1., off)) * uAlpha; color = vec4(0., 0., 0., a); return; }
    float grain = texture(uFibre, vec2(vLong, vAcross * uWide * .5) / 200.).r;
    float press = .93 + .13 * sin(vLong * .031) * sin(vLong * .0117 + 2.);
    float ends = mix(smoothstep(0., .016, vPart - uSpan.x) * smoothstep(0., .02, uSpan.y - vPart), 1., uWhole);
    float a = 1. - smoothstep(.35, 1.05, off / mix(.55, 1., ends));
    a = smoothstep(-.10, .16, a * press * mix(.75, 1., ends) - .10 - .74 * smoothstep(.24, .80, grain)) * uAlpha;
    color = vec4(uColor * a, a);
  }`;

  const FULL_VERTEX = `${HEAD}
  out vec2 vAt;
  void main() { vAt = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; gl_Position = vec4(vAt * 2. - 1., 0., 1.); vAt.y = 1. - vAt.y; }`;
  const DIM_FRAGMENT = `${HEAD}
  uniform vec4 uColor; out vec4 color;
  void main() { color = vec4(uColor.rgb * uColor.a, uColor.a); }`;
  // A plain wall with a window somewhere up on the left.
  const WALL_FRAGMENT = `${HEAD}
  in vec2 vAt; out vec4 color;
  uniform sampler2D uFibre; uniform vec2 uView; uniform vec3 uWall, uDark; uniform vec3 uHoleAt; uniform float uPx;
  void main() {
    vec2 p = vAt * uView;
    float a = uHoleAt.z > 0. ? clamp((length(p - uHoleAt.xy) - uHoleAt.z) / uPx + .5, 0., 1.) : 1.;
    vec2 q = (p - uView * vec2(.22, .2)) / uView.y;
    float fall = smoothstep(.05, 1.15, length(q * vec2(1.25, 1.)));
    vec3 g = texture(uFibre, p / 300.).rgb;
    float plaster = (g.b - .5) * .05 + (texture(uFibre, p / 74.).b - .5) * .022 + (g.r - .5) * .012;
    color = vec4(mix(uWall, uDark, fall * .8) * (1.03 + plaster), 1.) * a;
  }`;

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  /** One tile of paper: how rough it is (red), its fibres (green), and how evenly it was poured (blue). */
  function makeFibre() {
    const size = 512;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    const random = randomFrom(12);
    ctx.fillStyle = "#808080";
    ctx.fillRect(0, 0, size, size);
    ctx.lineCap = "round";
    for (let i = 0; i < 2600; i++) {
      const x = random() * size, y = random() * size;
      const a = random() * Math.PI * 2, bend = a + (random() - 0.5) * 1.7;
      const long = 8 + random() * 34;
      ctx.strokeStyle = random() < 0.5 ? `rgba(255,255,255,${0.1 + random() * 0.26})` : `rgba(0,0,0,${0.08 + random() * 0.2})`;
      ctx.lineWidth = 0.7 + random() * 1.5;
      for (const [ox, oy] of [[0, 0], [size, 0], [-size, 0], [0, size], [0, -size]]) {
        const px = x + ox, py = y + oy;
        if (px < -60 || py < -60 || px > size + 60 || py > size + 60) continue;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo(px + Math.cos(a) * long * 0.5, py + Math.sin(a) * long * 0.5, px + Math.cos(bend) * long, py + Math.sin(bend) * long);
        ctx.stroke();
      }
    }
    const image = ctx.getImageData(0, 0, size, size);
    const layer = (cells) => {
      const grid = Float32Array.from({ length: cells * cells }, random);
      const out = new Float32Array(size * size);
      for (let y = 0; y < size; y++) {
        const gy = (y / size) * cells, iy = Math.floor(gy), fy = gy - iy, sy = fy * fy * (3 - 2 * fy);
        const r0 = (iy % cells) * cells, r1 = ((iy + 1) % cells) * cells;
        for (let x = 0; x < size; x++) {
          const gxx = (x / size) * cells, ix = Math.floor(gxx), fx = gxx - ix, sx = fx * fx * (3 - 2 * fx);
          const j = (ix + 1) % cells;
          const top = grid[r0 + ix] + (grid[r0 + j] - grid[r0 + ix]) * sx;
          const low = grid[r1 + ix] + (grid[r1 + j] - grid[r1 + ix]) * sx;
          out[y * size + x] = top + (low - top) * sy;
        }
      }
      return out;
    };
    const fine = layer(256), mid = layer(128), wide = layer(24), broad = layer(7);
    for (let i = 0; i < size * size; i++) {
      const g = image.data[i * 4 + 1] / 255;
      image.data[i * 4] = 255 * Math.min(1, Math.max(0, 0.5 * fine[i] + 0.34 * mid[i] + (g - 0.5) * 0.5 + 0.08));
      image.data[i * 4 + 1] = 255 * Math.min(1, Math.max(0, g * 0.82 + mid[i] * 0.18));
      image.data[i * 4 + 2] = 255 * (0.55 * wide[i] + 0.45 * broad[i]);
    }
    return image;
  }

  globalThis.makePriceyPaper = function makePriceyPaper(canvas, { keep = false } = {}) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, stencil: true, depth: false, preserveDrawingBuffer: keep, powerPreference: "low-power" });
    if (!gl) return null;

    function program(vertex, fragment) {
      const p = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      const at = {};
      const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < count; i++) {
        const { name } = gl.getActiveUniform(p, i);
        at[name] = gl.getUniformLocation(p, name);
      }
      return { p, at };
    }
    const paper = program(PAPER_VERTEX, PAPER_FRAGMENT);
    const shadow = program(SHADOW_VERTEX, SHADOW_FRAGMENT);
    const twine = program(TWINE_VERTEX, TWINE_FRAGMENT);
    const line = program(LINE_VERTEX, LINE_FRAGMENT);
    const dimmer = program(FULL_VERTEX, DIM_FRAGMENT);
    const wall = program(FULL_VERTEX, WALL_FRAGMENT);

    function texture(source, repeat) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      const edge = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, edge);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, edge);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      return t;
    }
    const fibre = texture(makeFibre(), true);

    let width = 1, height = 1, dpr = 1;
    const view = (p) => gl.uniform2f(p.at.uView, width, height);

    // ---- sheets ----
    /** The mesh of a sheet, in units around its hole. It reaches past the paper, for the shadow. */
    function sheet({ half, top, bottom, columns = 16, rows = 24, margin = 36 }) {
      const nx = columns + 1, ny = rows + 1, n = nx * ny;
      const lx = new Float32Array(nx), ly = new Float32Array(ny);
      for (let i = 0; i < nx; i++) lx[i] = -half - margin + ((half + margin) * 2 * i) / columns;
      for (let j = 0; j < ny; j++) ly[j] = top - margin + ((bottom - top + margin * 2) * j) / rows;
      let zero = 0;
      for (let j = 1; j < ny; j++) if (Math.abs(ly[j]) < Math.abs(ly[zero])) zero = j;
      ly[zero] = 0;
      const index = new Uint16Array(columns * rows * 6);
      for (let j = 0, k = 0; j < rows; j++) {
        for (let i = 0; i < columns; i++, k += 6) {
          const a = j * nx + i;
          index.set([a, a + 1, a + nx, a + 1, a + nx + 1, a + nx], k);
        }
      }
      const face = new Float32Array(n * 8), under = new Float32Array(n * 5);
      const make = (data, sizes) => {
        const vao = gl.createVertexArray(), buffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
        let offset = 0;
        const stride = sizes.reduce((a, b) => a + b, 0) * 4;
        sizes.forEach((size, i) => {
          gl.enableVertexAttribArray(i);
          gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
          offset += size * 4;
        });
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
        return { vao, buffer };
      };
      const elements = gl.createBuffer();
      return {
        nx, ny, n, lx, ly, zero, middle: columns / 2, count: index.length, face, under,
        x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
        a: make(face, [2, 3, 3]), b: make(under, [2, 3]),
      };
    }

    /**
     * Bends the sheet and puts it in the room.
     * bend(x, y): how far a spot stands out of the flat sheet. pose: { o, X, Y, N, s }.
     * surface: how far behind the screen the thing is that catches the shadow.
     */
    function shape(m, bend, pose, { shiftY = 0, surface = -30, flat = 1 } = {}) {
      const { nx, ny, lx, ly, x, y, z, zero, middle, face, under } = m;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = bend(lx[i], ly[j]);
      // Paper bends but does not stretch: where it rises, it reaches less far.
      const reach = (step, rise) => Math.sign(step) * Math.sqrt(Math.max(step * step * 0.06, step * step - rise * rise));
      for (let j = 0; j < ny; j++) {
        const r = j * nx;
        x[r + middle] = 0;
        for (let i = middle + 1; i < nx; i++) x[r + i] = x[r + i - 1] + reach(lx[i] - lx[i - 1], z[r + i] - z[r + i - 1]);
        for (let i = middle - 1; i >= 0; i--) x[r + i] = x[r + i + 1] + reach(lx[i] - lx[i + 1], z[r + i] - z[r + i + 1]);
      }
      for (let i = 0; i < nx; i++) {
        y[zero * nx + i] = 0;
        for (let j = zero + 1; j < ny; j++) y[j * nx + i] = y[(j - 1) * nx + i] + reach(ly[j] - ly[j - 1], z[j * nx + i] - z[(j - 1) * nx + i]);
        for (let j = zero - 1; j >= 0; j--) y[j * nx + i] = y[(j + 1) * nx + i] + reach(ly[j] - ly[j + 1], z[j * nx + i] - z[(j + 1) * nx + i]);
      }
      const { o, X, Y, N, s } = pose;
      const cx = width / 2, cy = height * 0.42;
      for (let j = 0, k = 0, h = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++, k += 8, h += 5) {
          const v = j * nx + i;
          const px = x[v] * s, py = y[v] * s, pz = z[v] * s;
          const wx = o[0] + X[0] * px + Y[0] * py + N[0] * pz;
          const wy = o[1] + X[1] * px + Y[1] * py + N[1] * pz;
          const wz = (o[2] + X[2] * px + Y[2] * py + N[2] * pz) * flat;
          const w = Math.max(0.2, (LENS - wz) / LENS);
          const i0 = i ? v - 1 : v, i1 = i < nx - 1 ? v + 1 : v, j0 = j ? v - nx : v, j1 = j < ny - 1 ? v + nx : v;
          const sx = -(z[i1] - z[i0]) / (x[i1] - x[i0]), sy = -(z[j1] - z[j0]) / (y[j1] - y[j0]);
          const l = 1 / Math.sqrt(sx * sx + sy * sy + 1);
          face[k] = lx[i];
          face[k + 1] = ly[j] + shiftY;
          face[k + 2] = cx + (wx - cx) / w;
          face[k + 3] = cy + (wy - cy) / w;
          face[k + 4] = w;
          face[k + 5] = (X[0] * sx + Y[0] * sy + N[0]) * l;
          face[k + 6] = (X[1] * sx + Y[1] * sy + N[1]) * l;
          face[k + 7] = (X[2] * sx + Y[2] * sy + N[2]) * l;
          const high = Math.max(0, wz - surface);
          under[h] = face[k];
          under[h + 1] = face[k + 1];
          under[h + 2] = face[k + 2] + high * 0.3;
          under[h + 3] = face[k + 3] + high * 0.52;
          under[h + 4] = high;
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, m.a.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, face);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.b.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, under);
    }

    /** Where a spot of the sheet, in units around its hole, is on the screen. Uses the last shape. */
    function where(m, ux, uy) {
      const find = (list, v) => {
        let i = 0;
        while (i < list.length - 2 && list[i + 1] < v) i++;
        return [i, (v - list[i]) / (list[i + 1] - list[i])];
      };
      const [i, fx] = find(m.lx, ux), [j, fy] = find(m.ly, uy);
      const at = (k) => {
        const g = (a, b) => m.face[(b * m.nx + a) * 8 + k];
        return (g(i, j) * (1 - fx) + g(i + 1, j) * fx) * (1 - fy) + (g(i, j + 1) * (1 - fx) + g(i + 1, j + 1) * fx) * fy;
      };
      return [at(2), at(3), (1 - at(4)) * LENS];
    }

    function form(p, f) {
      gl.uniform4f(p.at.uForm, f.half, f.top, f.bottom, f.cut);
      gl.uniform4f(p.at.uHole, f.holeY ?? -999, f.hole ?? 0, f.ring ?? 0, f.line ?? -1);
      gl.uniform2f(p.at.uTorn, f.tornTop ? 1 : 0, f.tornBottom ? 1 : 0);
    }

    function drawShadow(m, f, { size, strength, dark = [0.03, 0.04, 0.07] }) {
      gl.useProgram(shadow.p);
      view(shadow);
      form(shadow, f);
      gl.uniform1f(shadow.at.uSize, size);
      gl.uniform1f(shadow.at.uStrength, strength);
      gl.uniform3fv(shadow.at.uDark, dark);
      gl.bindVertexArray(m.b.vao);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    }

    /** Waits until everything is really drawn. Only for measuring. */
    function finish() {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }

    /** prints: [front, back]. Draws the cut edge first and then the side that faces us. */
    function drawSheet(m, f, colors, prints, { front, time = 99, face, thick = 1.5, s = 1, shine = 0 }) {
      gl.useProgram(paper.p);
      view(paper);
      form(paper, f);
      const u = paper.at;
      gl.uniform3fv(u.uPaper, colors.paper);
      gl.uniform3fv(u.uShade, colors.shade);
      gl.uniform3fv(u.uFleck, colors.fibre);
      gl.uniform3fv(u.uCore, colors.core);
      gl.uniform3fv(u.uPencil, colors.pencil);
      gl.uniform3fv(u.uAccent, colors.accent);
      gl.uniform3fv(u.uStub, colors.stub);
      gl.uniform3fv(u.uStubPencil, colors.stubPencil);
      gl.uniform1f(u.uTear, f.dyed ?? 9999);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fibre);
      gl.activeTexture(gl.TEXTURE0);
      const print = prints[front ? 0 : 1] || blank;
      gl.bindTexture(gl.TEXTURE_2D, print.texture);
      gl.uniform1i(u.uPrint, 0);
      gl.uniform1i(u.uFibre, 1);
      gl.uniform4f(u.uSheet, print.wide, print.high, print.top, front ? 1 : -1);
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uShine, shine);
      if (face) {
        gl.uniform4f(u.uFace, face.x, face.y, face.size, Math.max(0, face.open));
        gl.uniform4f(u.uMood, face.lookX, face.lookY, face.wide, face.glad);
      } else gl.uniform4f(u.uFace, 0, 0, 1, -1);
      gl.bindVertexArray(m.a.vao);
      // The far side of the sheet, a hair away along its own normal: that is its thickness.
      gl.uniform1f(u.uLayer, 1);
      const data = m.face, side = front ? -1 : 1, t = thick * s * side;
      const keepX = thickness.length >= data.length ? thickness : (thickness = new Float32Array(data.length));
      keepX.set(data);
      for (let k = 0; k < data.length; k += 8) {
        keepX[k + 2] += data[k + 5] * t + 0.35 * s;
        keepX[k + 3] += data[k + 6] * t + 0.6 * s;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, m.a.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, keepX, 0, data.length);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      gl.uniform1f(u.uLayer, 0);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    }
    let thickness = new Float32Array(0);

    function print(made, { wide, high, top = 0 }) {
      return { texture: texture(made.canvas, false), wide, high, top, items: made.items };
    }
    const none = document.createElement("canvas");
    none.width = none.height = 2;
    none.getContext("2d", { alpha: false }).fillRect(0, 0, 2, 2);
    const blank = print({ canvas: none, items: [] }, { wide: 1, high: 1 });
    const forget = (p) => p && p !== blank && gl.deleteTexture(p.texture);

    // ---- twine ----
    const twineVao = gl.createVertexArray(), twineBuffer = gl.createBuffer();
    const twineData = new Float32Array(400 * 6 * 2);
    gl.bindVertexArray(twineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, twineBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, twineData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);

    /** A soft curve through the points. */
    function through(points, step) {
      const out = [points[0]];
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[Math.max(0, i - 1)], b = points[i], c = points[i + 1], d = points[Math.min(points.length - 1, i + 2)];
        const long = Math.hypot(c[0] - b[0], c[1] - b[1]);
        const parts = Math.min(24, Math.max(1, Math.ceil(long / step)));
        for (let k = 1; k <= parts; k++) {
          const t = k / parts, t2 = t * t, t3 = t2 * t;
          out.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3)));
        }
      }
      return out;
    }

    function drawTwine(points, wide, [a, b], { shadow: dark = 0, shift = [0, 0], from = 0 } = {}) {
      const p = through(points, 4);
      const n = Math.min(p.length, 400);
      let along = from, k = 0;
      for (let i = 0; i < n; i++) {
        const q = p[Math.max(0, i - 1)], r = p[Math.min(n - 1, i + 1)];
        const long = Math.hypot(r[0] - q[0], r[1] - q[1]) || 1;
        const nx = (r[1] - q[1]) / long, ny = -(r[0] - q[0]) / long;
        if (i) along += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
        for (const side of [-1, 1]) {
          twineData[k++] = p[i][0];
          twineData[k++] = p[i][1];
          twineData[k++] = side;
          twineData[k++] = along;
          twineData[k++] = nx;
          twineData[k++] = ny;
        }
      }
      gl.useProgram(twine.p);
      view(twine);
      gl.bindVertexArray(twineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, twineBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, twineData, 0, k);
      gl.uniform3fv(twine.at.uA, a);
      gl.uniform3fv(twine.at.uB, b);
      gl.uniform1f(twine.at.uCore, wide);
      gl.uniform1f(twine.at.uPx, 2 / (wide * dpr));
      if (dark) {
        gl.uniform1f(twine.at.uShadow, dark);
        gl.uniform2fv(twine.at.uShift, shift);
        gl.uniform1f(twine.at.uWide, wide * 2.3);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2);
      }
      gl.uniform1f(twine.at.uShadow, 0);
      gl.uniform2f(twine.at.uShift, 0, 0);
      gl.uniform1f(twine.at.uWide, wide * 1.12);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n * 2);
    }

    // ---- pencil lines ----
    /** points: { p, n, wobble }. The line is kept on the graphics card and only moved after that. */
    function makeLine(points) {
      const data = new Float32Array(points.length * 16);
      let long = 0;
      points.forEach(({ p, n, wobble }, i) => {
        if (i) long += Math.hypot(p[0] - points[i - 1].p[0], p[1] - points[i - 1].p[1]);
        [-1, 1].forEach((side, s) => data.set([p[0], p[1], n[0], n[1], side, i / (points.length - 1), wobble, long], i * 16 + s * 8));
      });
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
      return { vao, count: points.length * 2 };
    }
    function setLine(l, { cam, out, loose, pluck = [0, 0, 0, 0], wide }) {
      gl.useProgram(line.p);
      view(line);
      gl.bindVertexArray(l.vao);
      gl.uniform3fv(line.at.uCam, cam);
      gl.uniform4f(line.at.uOut, out, loose, 0, 0);
      gl.uniform4fv(line.at.uPluck, pluck);
      gl.uniform1f(line.at.uWide, wide);
    }
    function drawLine(l, o) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fibre);
      const { from = 0, to = 1, alpha = 1, wide = 3, color = [1, 1, 1], whole = 0 } = o;
      for (const soft of [1, 0]) {
        setLine(l, { ...o, wide: soft ? wide * 3.4 : wide });
        gl.uniform1i(line.at.uFibre, 1);
        gl.uniform3fv(line.at.uColor, color);
        gl.uniform2f(line.at.uSpan, from, to);
        gl.uniform1f(line.at.uAlpha, soft ? alpha * 0.34 : alpha);
        gl.uniform1f(line.at.uSoft, soft);
        gl.uniform1f(line.at.uWhole, whole);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, l.count);
      }
    }

    /** Darkens the picture, except inside the line. */
    function dim(amount, color, l, o) {
      if (l) {
        gl.enable(gl.STENCIL_TEST);
        gl.clear(gl.STENCIL_BUFFER_BIT);
        gl.colorMask(false, false, false, false);
        gl.stencilFunc(gl.ALWAYS, 0, 1);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
        setLine(l, { ...o, wide: 0 });
        gl.uniform2f(line.at.uSpan, 0, 1);
        gl.uniform1f(line.at.uSoft, 1);
        gl.drawArrays(gl.TRIANGLE_FAN, 0, l.count);
        gl.colorMask(true, true, true, true);
        gl.stencilFunc(gl.EQUAL, 0, 1);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      }
      gl.useProgram(dimmer.p);
      gl.uniform4f(dimmer.at.uColor, ...color, amount);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.STENCIL_TEST);
    }

    function drawWall(light, dark, hole) {
      gl.useProgram(wall.p);
      view(wall);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, fibre);
      gl.uniform1i(wall.at.uFibre, 1);
      gl.uniform3fv(wall.at.uWall, light);
      gl.uniform3fv(wall.at.uDark, dark);
      gl.uniform3fv(wall.at.uHoleAt, hole || [0, 0, 0]);
      gl.uniform1f(wall.at.uPx, 1 / dpr);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    return {
      LENS, rgb, finish, sheet, shape, where, drawShadow, drawSheet, print, forget, drawTwine, makeLine, drawLine, dim, drawWall,
      resize(next) {
        ({ width, height, dpr } = next);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      },
      begin() {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      },
    };
  };
})();
