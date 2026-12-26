// The materials: paper, pencil, twine, wall and the pencil itself. WebGL2, without a library.
// Lines are laid out once. How far a line is written and how far it is rubbed out are single numbers
// that the graphics chip reads, so writing costs almost nothing.
(() => {
  "use strict";

  const { noise, clamp } = window.Hand;
  const LENS = 1500; // how far the eye is from the paper
  const CURL_X = 0.72, CURL_Y = 0.694; // the way a corner curls

  const BEND = `
    uniform vec2 uView;
    uniform vec4 uPose;   // x, y, scale, side
    uniform vec3 uTurn;   // yaw, pitch, roll
    uniform vec4 uBend;   // along, across, twist, flutter
    uniform vec4 uCurl;   // angle, length, corner x, corner y
    uniform float uPhase;
    uniform vec2 uShift;
    vec3 bend(vec2 q) {
      vec2 p = q + uShift;
      float z = 0.0;
      if (abs(uCurl.x) > 0.002) {
        vec2 dir = vec2(${CURL_X}, ${CURL_Y});
        float s = dot(p - uCurl.zw, dir) + uCurl.y;
        if (s > 0.0) {
          float r = uCurl.y / uCurl.x;
          p += dir * (r * sin(s / r) - s);
          z += r * (1.0 - cos(s / r));
        }
      }
      z += uBend.z * p.x * p.y + uBend.w * sin(p.y * 0.017 + p.x * 0.007 - uPhase) * smoothstep(-20.0, 420.0, p.y);
      if (abs(uBend.x) > 0.00001) {
        float a = uBend.x * p.y;
        z += (1.0 - cos(a)) / uBend.x;
        p.y = sin(a) / uBend.x;
      }
      if (abs(uBend.y) > 0.00001) {
        float a = uBend.y * p.x;
        z += (1.0 - cos(a)) / uBend.y;
        p.x = sin(a) / uBend.y;
      }
      return vec3(p, z);
    }
    vec3 turn(vec3 p) {
      float cy = cos(uTurn.x), sy = sin(uTurn.x), cp = cos(uTurn.y), sp = sin(uTurn.y), cr = cos(uTurn.z), sr = sin(uTurn.z);
      vec3 a = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
      vec3 b = vec3(a.x, a.y * cp - a.z * sp, a.y * sp + a.z * cp);
      return vec3(b.x * cr - b.y * sr, b.x * sr + b.y * cr, b.z);
    }
    vec4 place(vec3 v) {
      float f = uPose.z * ${LENS}.0 / (${LENS}.0 - v.z * min(uPose.z, 1.5));
      vec2 s = uPose.xy + v.xy * f;
      return vec4(s.x / uView.x * 2.0 - 1.0, 1.0 - s.y / uView.y * 2.0, clamp(-v.z / 900.0, -0.99, 0.99), 1.0);
    }
    vec3 across(vec2 q) {
      vec3 o = bend(q);
      return normalize(turn(cross(bend(q + vec2(1.5, 0.0)) - o, bend(q + vec2(0.0, 1.5)) - o)));
    }
  `;
  // When the eraser gets to a place: broad strokes, back and forth, from the bottom up.
  const ERASER = `
    float rubbed(vec2 p, vec2 view, float rough, float tooth, float rub) {
      vec2 h = vec2(dot(p, vec2(0.90, -0.436)), dot(p, vec2(0.436, 0.90)));
      float whole = dot(view, vec2(0.436, 0.90));
      float band = (whole - h.y) / 118.0 + (rough - 0.5) * 0.5;
      float bi = floor(band);
      float along = clamp((h.x + view.y * 0.436) / (view.x * 0.9 + view.y * 0.436), 0.0, 1.0);
      if (mod(bi, 2.0) > 0.5) along = 1.0 - along;
      float count = whole / 118.0;
      float when = (bi * 0.62 + along + abs(fract(band) - 0.5) * 0.35) / (count * 0.62 + 1.9);
      return 1.0 - smoothstep(when - 0.01, when + 0.05, rub * 1.07 - (tooth - 0.5) * 0.05);
    }
  `;
  const LIGHT = "normalize(vec3(-0.46, -0.52, 0.72))";
  const HEAD = "#version 300 es\nprecision highp float;\n";

  const SHADERS = {
    // ---- a sheet of paper, or its shadow
    paper: [`
      layout(location=0) in vec2 aAt;
      uniform vec4 uRect;
      uniform vec2 uDrop;
      out vec2 vP; out vec3 vN;
      ${BEND}
      void main() {
        vP = mix(uRect.xy, uRect.zw, aAt);
        vN = across(vP);
        vec4 at = place(turn(bend(vP)));
        at.xy += uDrop / uView * vec2(2.0, -2.0);
        gl_Position = at;
      }`, `
      in vec2 vP; in vec3 vN;
      uniform sampler2D uGrain;
      uniform vec4 uShape;  // half width, top, bottom, cut corner
      uniform vec4 uHole;   // x, y, radius, which edge was punched (-1 top, 1 bottom)
      uniform vec3 uPaper, uShade, uAccent;
      uniform vec4 uCurl; uniform vec2 uShift;
      uniform float uFibre, uFill, uBlur, uDark;
      uniform vec4 uStain;  // x, y, radius, how dark. Only on the back
      out vec4 color;
      float shape(vec2 p, float rough) {
        float top = uShape.y - p.y, low = p.y - uShape.z, side = abs(p.x) - uShape.x;
        float bite = 1.9 * smoothstep(0.18, 0.34, abs(fract(p.x / 11.0) - 0.5)) - 0.6;
        if (uHole.w > 0.5) low += bite + rough * 1.2;
        if (uHole.w < -0.5) top += bite + rough * 1.2;
        float d = max(max(top, low), side);
        d = max(d, (abs(p.x) - (uShape.x - uShape.w) + uShape.y - p.y) * 0.7071);
        d = max(d, uHole.z - length(vec2(abs(p.x) - uHole.x, p.y - uHole.y)));
        return d + rough * 0.55;
      }
      void main() {
        vec4 g = texture(uGrain, vP / 256.0);
        vec4 far = texture(uGrain, vP / 610.0 + 0.37);
        if (uBlur > 0.0) {
          float d = shape(vP, 0.0);
          float a = 1.0 - smoothstep(-uBlur, uBlur, d);
          color = vec4(uShade * a * uDark, a * uDark);
          return;
        }
        float d = shape(vP, g.r - 0.5);
        float aa = max(fwidth(d), 0.001);
        float alpha = 1.0 - smoothstep(-aa * 0.6, aa * 0.6, d);
        if (alpha < 0.02) discard;
        vec3 n = normalize(vN);
        float side = n.z >= 0.0 ? 1.0 : -1.0;
        n *= side;
        // Fibres and tooth lean the surface a little, so the light finds them.
        n.xy += (vec2(g.g, far.g) - 0.5) * 0.05 * uFibre;
        float light = dot(normalize(n), ${LIGHT}) - 0.72;
        vec3 c = uPaper;
        c *= 1.0 + ((g.b - 0.5) * 0.10 + (far.b - 0.5) * 0.05 + (g.r - 0.5) * 0.045) * uFibre;
        if (uFill > 0.0 && side > 0.0) {
          // Coloured in with the side of the lead, up to a loose edge.
          vec2 h = vec2(dot(vP, vec2(0.955, -0.296)), dot(vP, vec2(0.296, 0.955)));
          float lead = texture(uGrain, vec2(h.x / 900.0, h.y / 74.0)).g;
          float room = min(uShape.x - abs(vP.x), min(vP.y - uShape.y, uShape.z - vP.y)) - 7.0 + (lead - 0.5) * 9.0;
          float press = 0.93 + (lead - 0.5) * 0.42 - (1.0 - smoothstep(-0.5, 2.5, room)) * 1.4;
          float cover = smoothstep(g.r * 0.62 - 0.08, g.r * 0.62 + 0.22, press) * uFill;
          c = mix(c, uAccent * (0.97 + 0.12 * (lead - 0.5)), cover);
        }
        if (uStain.w > 0.0 && side < 0.0) {
          // Somebody put a mug down here. It dried darkest at its rim, and not everywhere.
          vec2 q = vP - uStain.xy;
          float around = atan(q.y, q.x);
          vec4 wet = texture(uGrain, vP / 330.0 + 0.61);
          float ring = length(q * vec2(1.0, 1.04)) - uStain.z + (wet.g - 0.5) * 7.0;
          float second = length((q - vec2(3.2, -2.2)) * vec2(1.03, 1.0)) - uStain.z + (far.g - 0.5) * 5.0;
          float dry = smoothstep(0.30, 0.62, 0.5 + 0.32 * sin(around + 0.9) + 0.9 * (wet.g - 0.5));
          float mark = exp(-ring * ring / 5.0) * dry + 0.45 * exp(-second * second / 1.4) * (1.0 - 0.6 * dry);
          // Two drops beside it.
          mark += 0.7 * smoothstep(2.8, 1.8, length(q - vec2(uStain.z * 1.22, -uStain.z * 0.72))) + 0.6 * smoothstep(1.9, 1.0, length(q - vec2(uStain.z * 1.42, -uStain.z * 0.46)));
          c = mix(c, uShade, clamp(mark, 0.0, 1.0) * (0.75 + 0.5 * g.r) * uStain.w);
        }
        c = light > 0.0 ? mix(c, vec3(1.0), min(0.35, light * 0.55)) : mix(c, uShade, min(0.78, -light * 0.78));
        // Where a corner lifts, it keeps the light off the sheet beside it.
        if (abs(uCurl.x) > 0.02) {
          float s = dot(vP + uShift - uCurl.zw, vec2(${CURL_X}, ${CURL_Y})) + uCurl.y;
          float lifted = side * uCurl.x;
          if (s < 0.0 && lifted > 0.0) c = mix(c, uShade, 0.24 * min(1.0, lifted) * exp(s / 13.0));
        }
        // The cut edge is a hair thick.
        float rim = smoothstep(1.7, 0.2, -d);
        vec2 out2 = vec2(dFdx(d), -dFdy(d));
        float lit = dot(normalize(out2 + 0.00001), vec2(-0.66, -0.75));
        c = mix(c, lit > 0.0 ? vec3(1.0) : uShade, rim * abs(lit) * 0.42);
        color = vec4(c * alpha, alpha);
      }`],

    // ---- pencil lines, on paper or on the picture
    line: [`
      layout(location=0) in vec4 aAt;    // middle, sideways
      layout(location=1) in vec4 aRun;   // along, across, long, wide
      layout(location=2) in vec4 aHow;   // when, seed, pressure, which pencil
      uniform vec3 uFlat;                // scale and place, when it is not on paper
      uniform float uOnPaper, uWide, uSpin;
      out vec4 vRun; out vec4 vHow; out vec2 vP; out vec2 vS; out float vLight;
      ${BEND}
      void main() {
        float reach = (aRun.w * uWide * 0.5 + 1.0) * aRun.y;
        vHow = aHow;
        vS = vec2(0.0);
        if (uOnPaper > 0.5) {
          vec2 p = aAt.xy + aAt.zw * reach;
          vP = p;
          p.x *= uPose.w;
          vec3 b = bend(p);
          vec3 n = across(p);
          vLight = dot(n * sign(n.z + 0.0001), ${LIGHT}) - 0.72;
          b.z += 1.4 * uPose.w;
          gl_Position = place(turn(b));
          vRun = vec4(aRun.x, reach, aRun.z, aRun.w * uWide);
        } else {
          float c = cos(uSpin), t = sin(uSpin);
          vec2 q = aAt.xy * uFlat.x + aAt.zw * reach;
          vec2 s = vec2(q.x * c - q.y * t, q.x * t + q.y * c) + uFlat.yz;
          vS = s;
          vP = aAt.xy * uFlat.x + aAt.zw * reach;
          vLight = 0.0;
          gl_Position = vec4(s.x / uView.x * 2.0 - 1.0, 1.0 - s.y / uView.y * 2.0, 0.0, 1.0);
          float cap = aRun.x < 0.0 ? aRun.x : aRun.x > aRun.z ? aRun.x - aRun.z + aRun.z * uFlat.x : aRun.x * uFlat.x;
          vRun = vec4(cap, reach, aRun.z * uFlat.x, aRun.w * uWide);
        }
      }`, `
      in vec4 vRun; in vec4 vHow; in vec2 vP; in vec2 vS; in float vLight;
      uniform sampler2D uGrain;
      uniform vec3 uPencil, uAccent;
      uniform vec2 uView;
      uniform vec4 uClip;   // only inside this: left, top, right, bottom
      uniform float uWrite, uWear, uAlpha, uSoft, uPress, uWorn, uRub;
      out vec4 color;
      ${ERASER}
      void main() {
        if (vHow.x > uWrite || any(lessThan(vS, uClip.xy)) || any(greaterThan(vS, uClip.zw))) discard;
        float r = vRun.w * 0.5;
        float over = max(max(-vRun.x, vRun.x - vRun.z), 0.0);
        float d = length(vec2(over, vRun.y));
        if (uSoft > 0.0) {
          float a = (1.0 - smoothstep(r * 0.25, r, d)) * uAlpha * (1.0 - uWear);
          color = vec4(uPencil * a, a);
          return;
        }
        float seed = vHow.y * 0.173;
        float tooth = texture(uGrain, vP / 256.0 + seed * 0.13).r;
        vec4 lead = texture(uGrain, vec2(vRun.x / 420.0 + seed, vRun.y / 64.0 + seed * 1.7));
        float hand = texture(uGrain, vec2(vRun.x / 330.0 + seed * 2.3, seed)).g;
        float wide = r * (0.90 + (hand - 0.5) * 0.34);
        float edge = d / wide;
        float press = vHow.z * uPress + (lead.g - 0.5) * 0.55 + (hand - 0.5) * 0.35 - edge * edge * edge * 0.50;
        press -= uWear * (1.5 + (lead.g - 0.5) * 1.6);
        float a = smoothstep(tooth * 0.85 - 0.10, tooth * 0.85 + 0.20, press);
        float aa = max(fwidth(d), 0.001);
        a *= 1.0 - smoothstep(wide - aa * 0.5 + (tooth - 0.7) * r * 0.22, wide + aa * 0.6, d);
        // What the eraser leaves: almost nothing.
        a *= uAlpha;
        vec3 c = mix(uPencil, uAccent, vHow.w);
        c *= 1.0 + clamp(vLight, -0.5, 0.2) * 0.8;
        float strand = texture(uGrain, vec2(vRun.x / 700.0 + seed, vRun.y / 21.0 + seed * 3.1)).g;
        if (uRub > 0.0) a *= rubbed(vS, uView, texture(uGrain, vS / 900.0).g, texture(uGrain, vS / 256.0).r, uRub);
        a *= 1.0 - uWorn * clamp(0.14 * (tooth - 0.35) + 0.20 * (strand - 0.44) + 0.05 * edge, 0.0, 0.09);
        color = vec4(c * a, a);
      }`],

    // ---- words
    words: [`
      layout(location=0) in vec4 aAt;  // place, place in the picture of the words
      layout(location=1) in vec2 aHow; // when, which pencil
      out vec2 vUv; out vec2 vHow; out vec2 vP; out float vLight;
      ${BEND}
      void main() {
        vec2 p = aAt.xy;
        vP = p; vUv = aAt.zw; vHow = aHow;
        p.x *= uPose.w;
        vec3 b = bend(p);
        vec3 n = across(p);
        vLight = dot(n * sign(n.z + 0.0001), ${LIGHT}) - 0.72;
        b.z += 1.2 * uPose.w;
        gl_Position = place(turn(b));
      }`, `
      in vec2 vUv; in vec2 vHow; in vec2 vP; in float vLight;
      uniform sampler2D uGrain, uWords;
      uniform vec3 uPencil, uAccent;
      uniform float uWrite, uWear, uAlpha;
      out vec4 color;
      void main() {
        if (vHow.x > uWrite) discard;
        float ink = texture(uWords, vUv, -0.6).a;
        vec4 g = texture(uGrain, vP / 200.0);
        float rub = clamp(uWear * 1.7 - g.g * 0.7, 0.0, 1.0);
        float a = clamp(ink * (1.16 - g.r * 0.22), 0.0, 1.0);
        a = clamp(a - rub * (0.75 + g.r * 0.5), 0.0, 1.0) * uAlpha;
        vec3 c = mix(uPencil, uAccent, vHow.y) * (1.0 + clamp(vLight, -0.5, 0.2) * 0.8);
        color = vec4(c * a, a);
      }`],

    // ---- baker's twine
    twine: [`
      layout(location=0) in vec4 aAt;
      layout(location=1) in vec3 aRun;
      uniform vec2 uView, uDrop;
      uniform float uGrow;
      out vec3 vRun;
      void main() {
        float reach = (aRun.z * 0.5 * uGrow + 1.0) * aRun.y;
        vec2 s = aAt.xy + aAt.zw * reach + uDrop;
        vRun = vec3(aRun.x, reach, aRun.z * uGrow);
        gl_Position = vec4(s.x / uView.x * 2.0 - 1.0, 1.0 - s.y / uView.y * 2.0, 0.0, 1.0);
      }`, `
      in vec3 vRun;
      uniform sampler2D uGrain;
      uniform vec3 uA, uB, uDeep;
      uniform float uSoft, uAlpha;
      out vec4 color;
      void main() {
        float r = vRun.z * 0.5;
        float v = vRun.y / r;
        if (uSoft > 0.0) {
          float a = (1.0 - smoothstep(0.1, 1.0, abs(v))) * uAlpha;
          color = vec4(uDeep * a, a);
          return;
        }
        float fuzz = texture(uGrain, vec2(vRun.x / 90.0, vRun.y / 60.0)).r;
        float edge = 1.0 - smoothstep(r * (0.80 + fuzz * 0.2) - 0.35, r * (0.80 + fuzz * 0.2) + 0.35, abs(vRun.y));
        if (edge < 0.01) discard;
        // Two plies, one of them coloured, around each other.
        float run = vRun.x / (vRun.z * 2.5) + v * 0.34 + asin(clamp(v, -1.0, 1.0)) * 0.10;
        float ply = fract(run);
        float inner = abs(fract(run * 2.0) - 0.5) * 2.0;
        vec3 c = mix(uA, uB, smoothstep(0.44, 0.52, ply) * (1.0 - smoothstep(0.92, 1.0, ply)));
        float round = sqrt(max(0.0, 1.0 - v * v * 0.86));
        float light = 0.60 + 0.42 * round - 0.20 * v;
        light *= 1.0 - 0.36 * smoothstep(0.62, 1.0, inner);
        light *= 0.94 + 0.14 * fuzz;
        c = mix(uDeep, c, clamp(light, 0.0, 1.0));
        color = vec4(c * edge, edge) * uAlpha;
      }`],

    // ---- the wall of the first visit, and the eraser that takes it away. Also the dark over the picture.
    wall: [`
      layout(location=0) in vec2 aAt;
      uniform vec2 uView;
      out vec2 vP;
      void main() { vP = aAt * uView; gl_Position = vec4(aAt.x * 2.0 - 1.0, 1.0 - aAt.y * 2.0, 0.0, 1.0); }`, `
      in vec2 vP;
      uniform vec2 uView;
      uniform sampler2D uGrain;
      uniform vec3 uColor, uShade, uPrint;
      uniform float uRub, uPlain, uAlpha, uEdge, uRight;
      out vec4 color;
      ${ERASER}
      void main() {
        if (uPlain > 0.5) {
          color = vec4(uColor * uAlpha, uAlpha);
          return;
        }
        vec4 g = texture(uGrain, vP / 256.0);
        vec4 far = texture(uGrain, vP / 900.0);
        vec3 c = uColor * (1.0 + (g.r - 0.5) * 0.035 + (g.b - 0.5) * 0.05 + (far.g - 0.5) * 0.05);
        // A lamp at the upper left, and it is a wall, so it falls off slowly.
        float lamp = length((vP - uView * vec2(0.22, 0.10)) / uView.y);
        c = mix(c, uShade, clamp(lamp * 0.34 - 0.06, 0.0, 0.4));
        float a = 1.0;
        if (uEdge > 0.0) {
          // The stopped picture is a print. It ends in a strip of its own paper, and lies on the wall.
          float d = max(vP.y - uEdge, vP.x - uRight) + (g.r - 0.5) * 1.3 + (far.g - 0.5) * 3.0;
          float under = max(0.0, d - 8.0);
          c = mix(c, uShade, 0.62 * exp(-under / 5.0) + 0.24 * exp(-under / 26.0));
          c = mix(uPrint * (0.985 + (g.b - 0.5) * 0.08), c, smoothstep(7.6, 8.4, d));
          a = smoothstep(-0.5, 0.5, d);
        }
        if (uRub > 0.0) {
          a = rubbed(vP, uView, far.g, g.r, uRub);
        }
        a *= uAlpha;
        color = vec4(c * a, a);
      }`],

    // ---- shapes without a look of their own, for cutting holes in the dark
    mask: [`
      layout(location=0) in vec2 aAt;
      uniform vec2 uView; uniform vec3 uFlat;
      void main() { vec2 s = aAt * uFlat.x + uFlat.yz; gl_Position = vec4(s.x / uView.x * 2.0 - 1.0, 1.0 - s.y / uView.y * 2.0, 0.0, 1.0); }`, `
      out vec4 color;
      void main() { color = vec4(0.0); }`],

    // ---- the pencil
    pencil: [`
      layout(location=0) in vec2 aAt;
      uniform vec2 uView;
      uniform vec4 uTip;   // x, y, angle, scale
      uniform float uSoft;
      out vec2 vP;
      void main() {
        vP = vec2(mix(-3.0, 176.0, aAt.x), mix(-12.0, 12.0, aAt.y));
        vec2 q = vP * uTip.w;
        float c = cos(uTip.z), s = sin(uTip.z);
        vec2 at = uTip.xy + vec2(q.x * c - q.y * s, q.x * s + q.y * c);
        if (uSoft > 0.0) at += vec2(0.20, 0.30) * max(0.0, vP.x) * uTip.w * 0.55;
        gl_Position = vec4(at.x / uView.x * 2.0 - 1.0, 1.0 - at.y / uView.y * 2.0, 0.0, 1.0);
      }`, `
      in vec2 vP;
      uniform sampler2D uGrain;
      uniform vec3 uBarrel, uLead, uWood, uCap, uDeep;
      uniform float uSoft;
      out vec4 color;
      const float R = 5.6;
      void main() {
        float x = vP.x, y = vP.y;
        float r = clamp(0.7 + (R - 0.7) * x / 33.0, 0.7, R);
        float d = max(max(abs(y) - r, -x - 0.4), x - 170.0);
        if (uSoft > 0.0) {
          float blur = 0.8 + max(0.0, x) * 0.045;
          float a = (1.0 - smoothstep(-blur, blur, d)) * 0.34 * (1.0 - smoothstep(60.0, 172.0, x) * 0.7);
          color = vec4(uDeep * a, a);
          return;
        }
        float aa = fwidth(y);
        float a = 1.0 - smoothstep(-aa * 0.6, aa * 0.6, d);
        if (a < 0.01) discard;
        float v = y / R;
        // Three of the six sides can be seen.
        float facet = v < -0.42 ? 1.16 : v < 0.44 ? 0.98 : 0.70;
        vec3 paint = uBarrel * facet;
        paint = mix(paint, vec3(1.0), smoothstep(0.10, 0.0, abs(v + 0.60)) * 0.42);
        // Sharpening cuts a wave into the paint.
        float wave = 32.0 - 3.6 * abs(cos((v * 1.5 + 0.09) * 3.1416));
        vec4 g = texture(uGrain, vec2(x / 160.0, y / 40.0));
        float turned = y / max(r, 0.7);
        vec3 wood = uWood * (1.04 - 0.24 * turned * turned - 0.12 * turned) * (0.95 + 0.12 * g.g);
        vec3 lead = mix(uLead, vec3(1.0), 0.16 * smoothstep(0.5, 0.0, abs(turned + 0.35))) * (1.0 - 0.2 * turned);
        vec3 c = mix(lead, wood, smoothstep(9.2, 9.9, x + (g.r - 0.5) * 1.4));
        c = mix(c, paint, smoothstep(wave - 0.4, wave + 0.4, x));
        float end = smoothstep(157.6, 158.4, x);
        c = mix(c, uCap * facet, end);
        color = vec4(c * a, a);
      }`],
  };

  // --------------------------------------------------------------- the grain

  /** Four kinds of unevenness in one picture that repeats without a seam. */
  function grain() {
    const size = 512;
    const data = new Uint8Array(size * size * 4);
    // Five layers of soft noise. How far each column and row is between two places of a layer is worked out once,
    // and a layer is laid in one loop: a function for each of the 262,144 pixels made 12 MB of loose numbers.
    const layer = (cells, seed, share) => {
      const grid = new Float32Array(cells * cells);
      for (let i = 0; i < grid.length; i++) grid[i] = window.Hand.hash(i, seed);
      const near = new Uint16Array(size), far = new Uint16Array(size), part = new Float64Array(size);
      for (let i = 0; i < size; i++) {
        const g = (i / size) * cells;
        const f = g - Math.floor(g);
        near[i] = Math.floor(g);
        far[i] = (near[i] + 1) % cells;
        part[i] = f * f * (3 - 2 * f);
      }
      for (let y = 0, i = 0; y < size; y++) {
        const up = near[y] * cells, low = far[y] * cells, fy = part[y];
        for (let x = 0; x < size; x++, i++) {
          const a = grid[up + near[x]], b = grid[up + far[x]], c = grid[low + near[x]], d = grid[low + far[x]], fx = part[x];
          sum[i] += share * (a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy);
        }
      }
    };
    const sum = new Float64Array(size * size);
    const pile = (to, ...layers) => {
      sum.fill(0.5);
      for (const [cells, seed, share] of layers) layer(cells, seed, share);
      for (let i = 0; i < sum.length; i++) data[i * 4 + to] = clamp(sum[i], 0, 1) * 255;
    };
    pile(0, [256, 3, 0.30], [128, 8, 0.28], [48, 12, 0.16]);
    pile(1, [14, 21, 0.42], [37, 22, 0.24]);

    // Fibres: short bent hairs, pale and dark, drawn nine times so they run over the seam.
    const hair = document.createElement("canvas");
    hair.width = hair.height = size;
    const h = hair.getContext("2d", { willReadFrequently: true });
    h.fillStyle = "#808080";
    h.fillRect(0, 0, size, size);
    h.lineCap = "round";
    for (let i = 0; i < 520; i++) {
      const [x, y, turn, long, bow, tone, thick] = [31, 32, 33, 34, 35, 36, 37].map((seed) => window.Hand.hash(i, seed) * 0.5 + 0.5);
      const a = turn * Math.PI * 2, l = 9 + long * 34, b = (bow - 0.5) * 26;
      h.strokeStyle = tone > 0.5 ? `rgba(255,255,255,${0.2 + thick * 0.5})` : `rgba(0,0,0,${0.12 + thick * 0.34})`;
      h.lineWidth = 0.8 + thick * 1.2;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const px = x * size + ox * size, py = y * size + oy * size;
          if (px < -60 || px > size + 60 || py < -60 || py > size + 60) continue;
          const dx = Math.cos(a) * l, dy = Math.sin(a) * l;
          h.beginPath();
          h.moveTo(px, py);
          h.quadraticCurveTo(px + dx / 2 - dy * b / l, py + dy / 2 + dx * b / l, px + dx, py + dy);
          h.stroke();
        }
      }
    }
    const hairs = h.getImageData(0, 0, size, size).data;
    hair.width = hair.height = 0;
    for (let i = 0; i < data.length; i += 4) {
      data[i + 2] = hairs[i];
      data[i + 3] = 255;
    }
    return { data, size };
  }

  // ------------------------------------------------------------- the painter

  function makePainter(canvas) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, stencil: true, depth: true, premultipliedAlpha: true, powerPreference: "low-power" });
    if (!gl) return null;

    const programs = {};
    for (const [name, [vertex, fragment]] of Object.entries(SHADERS)) {
      const program = gl.createProgram();
      for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(kind);
        gl.shaderSource(shader, HEAD + source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`${name}: ${gl.getShaderInfoLog(shader)}`);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      const at = {};
      const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < count; i++) {
        const info = gl.getActiveUniform(program, i);
        at[info.name] = [gl.getUniformLocation(program, info.name), info.type];
      }
      for (const shader of gl.getAttachedShaders(program) || []) {
        gl.detachShader(program, shader);
        gl.deleteShader(shader);
      }
      programs[name] = { program, at };
    }

    let current = null;
    function load(name, values) {
      const next = programs[name];
      if (current !== next) {
        gl.useProgram(next.program);
        current = next;
        set({ uView: view });
        if (next.at.uGrain) gl.uniform1i(next.at.uGrain[0], 0);
        if (next.at.uWords) gl.uniform1i(next.at.uWords[0], 1);
      }
      set(values);
    }
    function set(values) {
      for (const key in values) {
        const slot = current.at[key];
        if (!slot) continue;
        const v = values[key];
        if (slot[1] === gl.FLOAT) gl.uniform1f(slot[0], v);
        else if (slot[1] === gl.FLOAT_VEC2) gl.uniform2f(slot[0], v[0], v[1]);
        else if (slot[1] === gl.FLOAT_VEC3) gl.uniform3f(slot[0], v[0], v[1], v[2]);
        else gl.uniform4f(slot[0], v[0], v[1], v[2], v[3]);
      }
    }

    // The grain never changes.
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const g = grain();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, g.size, g.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, g.data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

    // Everything that is laid out goes on one bench of plain numbers, and from there to the graphics chip. The bench is
    // kept and grows when it has to. Lists of points made anew for every line were most of the 100 MB a start took.
    const bench = { at: new Float32Array(12 * 4096), order: new Uint16Array(6 * 4096), x: new Float64Array(1024), y: new Float64Array(1024), way: new Float64Array(1024), used: 0, count: 0 };
    function larger(old, need) {
      if (need <= old.length) return old;
      const next = new old.constructor(Math.max(need, old.length * 2));
      next.set(old);
      return next;
    }
    function room(numbers, places) {
      bench.at = larger(bench.at, numbers);
      bench.order = larger(bench.order, places);
    }

    function mesh(layout, vertices, indices, usage = gl.STATIC_DRAW) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      if (vertices) gl.bufferData(gl.ARRAY_BUFFER, vertices, usage);
      const stride = layout.reduce((a, b) => a + b, 0) * 4;
      let offset = 0;
      layout.forEach((size, i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
        offset += size * 4;
      });
      const index = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
      if (indices) gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, usage);
      return { vao, buffer, index, count: indices ? indices.length : 0 };
    }
    function draw(m) {
      gl.bindVertexArray(m.vao);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    }
    function drop(m) {
      gl.deleteVertexArray(m.vao);
      gl.deleteBuffer(m.buffer);
      gl.deleteBuffer(m.index);
    }

    // One sheet, used for every piece of paper.
    function sheet(nx, ny) {
      const at = [], index = [];
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) at.push(i / nx, j / ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const a = j * (nx + 1) + i, b = a + nx + 1;
          index.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
      return mesh([2], new Float32Array(at), new Uint16Array(index));
    }
    const fineSheet = sheet(44, 60);
    const roughSheet = sheet(14, 18);
    const plain = sheet(1, 1);

    /** The two triangles between one pair of points and the next. */
    function strap(order, o, a) {
      order[o] = a;
      order[o + 1] = a + 1;
      order[o + 2] = a + 2;
      order[o + 3] = a + 1;
      order[o + 4] = a + 3;
      order[o + 5] = a + 2;
    }

    // ---- lines
    /** The line in equal steps, on the bench, and how many points that is. The same sums as in Hand.even. */
    function spread(points, step) {
      const last = points.length - 1;
      let long = 0;
      for (let i = 1; i <= last; i++) {
        const dx = points[i][0] - points[i - 1][0], dy = points[i][1] - points[i - 1][1];
        long += Math.sqrt(dx * dx + dy * dy);
      }
      const count = Math.max(1, Math.round(long / step));
      const each = long / count;
      bench.x = larger(bench.x, count + 1);
      bench.y = larger(bench.y, count + 1);
      const { x, y } = bench;
      x[0] = points[0][0];
      y[0] = points[0][1];
      let n = 1, left = each;
      for (let i = 1; i <= last && n < count; i++) {
        let x0 = points[i - 1][0], y0 = points[i - 1][1];
        const x1 = points[i][0], y1 = points[i][1];
        let d = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0));
        while (d >= left && n < count) {
          const k = left / d;
          x0 += (x1 - x0) * k;
          y0 += (y1 - y0) * k;
          x[n] = x0;
          y[n++] = y0;
          d -= left;
          left = each;
        }
        left -= d;
      }
      x[n] = points[last][0];
      y[n++] = points[last][1];
      return n;
    }
    /** A hand is never quite steady. */
    function shake(v, n, step, slow, seed, wobble) {
      for (let i = 0; i < n; i++) v[i] += noise((i * step) / slow, seed) * wobble;
    }
    /** How long the line is, and how far along it each point is. */
    function measureUp(x, y, n) {
      bench.way = larger(bench.way, n);
      const { way } = bench;
      way[0] = 0;
      for (let i = 1; i < n; i++) {
        const dx = x[i] - x[i - 1], dy = y[i] - y[i - 1];
        way[i] = way[i - 1] + Math.sqrt(dx * dx + dy * dy);
      }
      return way[n - 1];
    }
    /** The left and right edge of the line at one point: where it is and which way is out. */
    function pair(at, o, x, y, i, n, tip) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const dx = x[b] - x[a], dy = y[b] - y[a];
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      at[o] = at[o + 12] = x[i] + (dx / d) * tip;
      at[o + 1] = at[o + 13] = y[i] + (dy / d) * tip;
      at[o + 2] = at[o + 14] = -dy / d;
      at[o + 3] = at[o + 15] = dx / d;
      at[o + 5] = -1;
      at[o + 17] = 1;
    }
    /** Lines to numbers. A line is { points, w, press, t0, t1, tone, seed, wobble }. */
    function layLines(lines) {
      bench.used = bench.count = 0;
      for (const line of lines) {
        const w = line.w, seed = line.seed || 1;
        const step = clamp(w * 0.34, 1.6, 3.6);
        const n = spread(line.points, step);
        const { x, y } = bench;
        const wobble = line.wobble === undefined ? 0.5 : line.wobble;
        const slow = 26 * (line.calm || 1);
        if (wobble) {
          shake(x, n, step, slow, seed, wobble);
          shake(y, n, step, slow, seed + 40, wobble);
        }
        const long = Math.max(0.01, measureUp(x, y, n));
        const cap = w / 2 + 1;
        const t0 = line.t0 === undefined ? -1 : line.t0;
        const t1 = line.t1 === undefined ? t0 : line.t1;
        const press = line.press === undefined ? 0.9 : line.press;
        const tone = line.tone || 0;
        const first = bench.used / 12;
        room(bench.used + (n + 2) * 24, bench.count + (n + 1) * 6);
        const { at, order } = bench;
        // One more pair before the beginning and one after the end, for the round tips.
        for (let row = 0; row < n + 2; row++) {
          const i = Math.min(n - 1, Math.max(0, row - 1));
          const o = bench.used + row * 24;
          const tip = row === 0 ? -cap : row === n + 1 ? cap : 0;
          pair(at, o, x, y, i, n, tip);
          const far = bench.way[i];
          const along = tip < 0 ? tip : tip ? long + tip : far;
          const t = tip < 0 ? t0 : tip ? t1 : t0 + (t1 - t0) * (far / long);
          for (let e = o; e < o + 24; e += 12) {
            at[e + 4] = along;
            at[e + 6] = long;
            at[e + 7] = w;
            at[e + 8] = t;
            at[e + 9] = seed;
            at[e + 10] = press;
            at[e + 11] = tone;
          }
          if (row) strap(order, bench.count + (row - 1) * 6, first + (row - 1) * 2);
        }
        bench.used += (n + 2) * 24;
        bench.count += (n + 1) * 6;
      }
    }
    const LINE = [4, 4, 4];
    function lines(list) {
      layLines(list);
      const m = mesh(LINE, null, null);
      refill(m, gl.STATIC_DRAW);
      return m;
    }
    const changing = mesh(LINE, null, null, gl.DYNAMIC_DRAW);
    /** Lines that are different in every frame, such as the face. */
    function quickLines(list) {
      layLines(list);
      refill(changing);
      return changing;
    }
    /** What is on the bench goes to the chip. */
    function refill(m, usage = gl.DYNAMIC_DRAW) {
      gl.bindVertexArray(m.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.index);
      m.count = bench.count;
      if (!m.count) return; // A length of nothing would mean all of it.
      gl.bufferData(gl.ARRAY_BUFFER, bench.at, usage, 0, bench.used);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bench.order, usage, 0, bench.count);
    }

    // ---- words
    const FONT = "Klee, sans-serif";
    const ruler = document.createElement("canvas").getContext("2d");
    function measure(text, size, weight) {
      ruler.font = `${weight} 100px ${FONT}`;
      return (ruler.measureText(text).width * size) / 100;
    }
    /** Words to a picture and the pieces of paper it goes on. A word is { text, x, y, size, weight, t0, t1, tone }. */
    function words(list, density) {
      if (!list.length) return null;
      const pad = 3;
      const wide = list.map((w) => measure(w.text, w.size, w.weight) + pad * 2);
      const high = list.map((w) => w.size * 1.42);
      const W = Math.ceil(Math.max(...wide) * density);
      const H = Math.ceil(high.reduce((a, b) => a + b, 0) * density);
      const picture = document.createElement("canvas");
      picture.width = W;
      picture.height = H;
      const c = picture.getContext("2d");
      c.scale(density, density);
      c.fillStyle = "#fff";
      c.textBaseline = "alphabetic";
      const data = [], index = [];
      let top = 0;
      list.forEach((w, i) => {
        c.font = `${w.weight} ${w.size}px ${FONT}`;
        c.fillText(w.text, pad, top + w.size * 1.04);
        const n = Math.max(1, Math.ceil(wide[i] / 12));
        const base = data.length / 6;
        const t0 = w.t0 === undefined ? -1 : w.t0;
        const t1 = w.t1 === undefined ? t0 : w.t1;
        for (let k = 0; k <= n; k++) {
          const x = (wide[i] * k) / n;
          const t = t0 + ((t1 - t0) * k) / n;
          for (const y of [0, high[i]]) {
            data.push(w.x - pad + x, w.y - w.size * 1.04 + y, (x * density) / W, ((top + y) * density) / H, t, w.tone || 0);
          }
          if (k) {
            const a = base + (k - 1) * 2;
            index.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
          }
        }
        top += high[i];
      });
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      // The words are on the graphics chip now. A canvas keeps its memory until somebody collects it, so it is given back here.
      picture.width = picture.height = 0;
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return { ...mesh([4, 2], new Float32Array(data), new Uint16Array(index)), tex };
    }

    // ---- twine
    const rope = mesh([4, 3], null, null, gl.DYNAMIC_DRAW);
    function twine(points, w, theme, { shadow = 0.34, drop = [w * 0.5, w * 1.2], start = 0 } = {}) {
      const n = points.length;
      if (n < 2) return;
      room(n * 14, (n - 1) * 6);
      const { at, order } = bench;
      let s = start;
      for (let i = 0; i < n; i++) {
        const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const x = points[i][0], y = points[i][1];
        if (i) {
          const ex = x - points[i - 1][0], ey = y - points[i - 1][1];
          s += Math.sqrt(ex * ex + ey * ey);
        }
        for (let k = 0; k < 2; k++) {
          const o = (i * 2 + k) * 7;
          at[o] = x;
          at[o + 1] = y;
          at[o + 2] = -dy / d;
          at[o + 3] = dx / d;
          at[o + 4] = s;
          at[o + 5] = k ? 1 : -1;
          at[o + 6] = w;
        }
        if (i) strap(order, (i - 1) * 6, i * 2 - 2);
      }
      bench.used = n * 14;
      bench.count = (n - 1) * 6;
      refill(rope);
      if (shadow) {
        load("twine", { uDrop: drop, uGrow: 2.6, uSoft: 1, uAlpha: shadow, uDeep: theme.markShade });
        draw(rope);
      }
      load("twine", { uDrop: [0, 0], uGrow: 1, uSoft: 0, uAlpha: 1, uA: theme.twineA, uB: theme.twineB, uDeep: theme.markShade });
      draw(rope);
    }

    // ---- one frame
    let view = [402, 874];
    function begin(W, H) {
      view = [W, H];
      current = null;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.stencilMask(0xff);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.CULL_FACE);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }

    /** The wall. With an edge, only the part of it below the picture and to the right of it. */
    function wall(theme, rub, edge = 0, right = 9999) {
      load("wall", { uColor: theme.wall, uShade: theme.shade, uPrint: theme.print, uRub: rub, uPlain: 0, uAlpha: 1, uEdge: edge, uRight: right });
      draw(plain);
    }

    const cut = mesh([2], null, null, gl.DYNAMIC_DRAW);
    /** Darkens the picture, except inside the shapes. A shape is { points, flat: [scale, x, y] }. */
    function veil(theme, alpha, shapes) {
      gl.enable(gl.STENCIL_TEST);
      gl.colorMask(false, false, false, false);
      shapes.forEach(({ points, flat }, k) => {
        // Turning one bit over for every triangle of a fan leaves it set inside, whatever the shape.
        const n = points.length;
        room(n * 2, (n - 2) * 3);
        for (let i = 0; i < n; i++) {
          bench.at[i * 2] = points[i][0];
          bench.at[i * 2 + 1] = points[i][1];
        }
        for (let i = 1, o = 0; i < n - 1; i++) {
          bench.order[o++] = 0;
          bench.order[o++] = i;
          bench.order[o++] = i + 1;
        }
        bench.used = n * 2;
        bench.count = (n - 2) * 3;
        refill(cut);
        gl.stencilMask(1 << k);
        gl.stencilFunc(gl.ALWAYS, 0, 0xff);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
        load("mask", { uFlat: flat });
        draw(cut);
      });
      gl.colorMask(true, true, true, true);
      gl.stencilFunc(gl.EQUAL, 0, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      load("wall", { uColor: theme.veil, uPlain: 1, uAlpha: alpha, uRub: 0 });
      draw(plain);
      gl.disable(gl.STENCIL_TEST);
    }

    const ANYWHERE = [-9999, -9999, 9999, 9999];
    /** A line on the picture: white pencil, with a soft dark one under it so it also shows on white. */
    function onPicture(m, flat, theme, { color = theme.mark, write = 9, wear = 0, wide = 1, under = 0.55, press = 1, alpha = 1, spin = 0, rub = 0, clip = ANYWHERE } = {}) {
      load("line", { uOnPaper: 0, uSpin: spin, uRub: rub, uClip: clip, uFlat: flat, uWrite: write, uAccent: color, uWorn: 0.4 });
      if (under) {
        set({ uPencil: theme.markShade, uWide: wide * 2.5, uSoft: 1, uAlpha: under, uWear: Math.min(1, wear * 1.3), uPress: 1 });
        draw(m);
      }
      set({ uPencil: color, uWide: wide, uSoft: 0, uAlpha: alpha, uWear: wear, uPress: press });
      draw(m);
    }

    const bodyOf = (pose) => ({
      uTurn: [pose.yaw, pose.pitch, pose.roll],
      uBend: [pose.along, pose.across, pose.twist, pose.flutter],
      uCurl: [pose.curl, pose.curlLong, pose.curlAt[0], pose.curlAt[1]],
      uPhase: pose.phase,
      uShift: pose.shift || [0, 0],
    });

    /** The shadow of a sheet. lift is how far it hangs in front of what is behind it. */
    function shadow(pose, sheetShape, theme, lift, dark) {
      const [half, top, low, corner] = sheetShape.size;
      const blur = 6 + lift * 0.85;
      load("paper", {
        ...bodyOf(pose),
        uCurl: [0, 1, 0, 0],
        uPose: [pose.x, pose.y, pose.s, 1],
        uRect: [-half - blur, top - blur, half + blur, low + blur],
        uDrop: [lift * 0.55 * pose.s, lift * 0.95 * pose.s],
        uShape: [half, top, low, corner], uHole: [0, 0, 0, 0],
        uBlur: blur, uDark: dark, uShade: theme.markShade,
      });
      draw(roughSheet);
    }

    function paper(pose, sheetShape, theme, { fill = 0, fine = true, stain = [0, 0, 1, 0] } = {}) {
      const [half, top, low, corner] = sheetShape.size;
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      load("paper", {
        ...bodyOf(pose),
        uPose: [pose.x, pose.y, pose.s, 1],
        uRect: [-half - 2, top - 2, half + 2, low + 2],
        uDrop: [0, 0],
        uShape: [half, top, low, corner], uHole: sheetShape.hole,
        uBlur: 0, uFill: fill, uStain: stain, uFibre: theme.fibre,
        uPaper: theme.paper, uShade: theme.shade, uAccent: theme.accent,
      });
      draw(fine ? fineSheet : roughSheet);
      gl.disable(gl.DEPTH_TEST);
    }

    /** What is written on a sheet. side is 1 for the front and -1 for the back. */
    function ink(pose, side, theme, writing, { write = 99, wear = 0, alpha = 1, ghost = false, pencil = theme.pencil, worn = 1 } = {}) {
      if (!ghost) gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      const values = { ...bodyOf(pose), uPose: [pose.x, pose.y, pose.s, side], uPencil: pencil, uAccent: theme.accent, uWrite: write, uWear: wear, uAlpha: alpha };
      if (writing.words) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, writing.words.tex);
        load("words", values);
        draw(writing.words);
      }
      if (writing.lines) {
        load("line", { ...values, uOnPaper: 1, uRub: 0, uClip: ANYWHERE, uWide: 1, uSoft: 0, uPress: 1, uWorn: worn });
        draw(writing.lines);
      }
      gl.depthMask(true);
      gl.disable(gl.DEPTH_TEST);
    }

    function pencil(x, y, angle, scale, theme) {
      load("pencil", { uTip: [x, y, angle, scale], uSoft: 1, uDeep: theme.markShade });
      draw(plain);
      set({ uSoft: 0, uBarrel: theme.barrel, uLead: theme.lead, uWood: theme.wood, uCap: theme.twineA });
      draw(plain);
    }

    function forget(writing) {
      if (writing.words) {
        gl.deleteTexture(writing.words.tex);
        drop(writing.words);
      }
      if (writing.lines) drop(writing.lines);
      if (writing.rider) drop(writing.rider.mesh);
    }

    /** The page is going: everything goes with it, instead of when the browser finds the time. */
    function close() {
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      canvas.width = canvas.height = 0;
    }

    return { gl, close, begin, wall, veil, onPicture, shadow, paper, ink, twine, pencil, lines, quickLines, words, measure, forget, drop };
  }

  /** Where a point of a sheet lands on the screen. The same sums as in the shaders, without the flutter. */
  function project(pose, qx, qy) {
    let x = qx + (pose.shift ? pose.shift[0] : 0);
    let y = qy + (pose.shift ? pose.shift[1] : 0);
    let z = 0;
    if (Math.abs(pose.curl) > 0.002) {
      const s = (x - pose.curlAt[0]) * CURL_X + (y - pose.curlAt[1]) * CURL_Y + pose.curlLong;
      if (s > 0) {
        const r = pose.curlLong / pose.curl;
        const go = r * Math.sin(s / r) - s;
        x += CURL_X * go;
        y += CURL_Y * go;
        z += r * (1 - Math.cos(s / r));
      }
    }
    z += pose.twist * x * y;
    if (Math.abs(pose.along) > 1e-5) {
      const a = pose.along * y;
      z += (1 - Math.cos(a)) / pose.along;
      y = Math.sin(a) / pose.along;
    }
    if (Math.abs(pose.across) > 1e-5) {
      const a = pose.across * x;
      z += (1 - Math.cos(a)) / pose.across;
      x = Math.sin(a) / pose.across;
    }
    const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cr = Math.cos(pose.roll), sr = Math.sin(pose.roll);
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    const f = (pose.s * LENS) / (LENS - z2 * Math.min(pose.s, 1.5));
    return [pose.x + (x1 * cr - y2 * sr) * f, pose.y + (x1 * sr + y2 * cr) * f];
  }

  /** The point of the sheet that is under a point of the screen. */
  function unproject(pose, sx, sy) {
    let x = 0, y = 150;
    for (let i = 0; i < 9; i++) {
      const p = project(pose, x, y), a = project(pose, x + 1, y), b = project(pose, x, y + 1);
      const ax = a[0] - p[0], ay = a[1] - p[1], bx = b[0] - p[0], by = b[1] - p[1];
      const det = ax * by - ay * bx;
      if (Math.abs(det) < 1e-5) return null;
      const ex = sx - p[0], ey = sy - p[1];
      x += clamp((ex * by - ey * bx) / det, -200, 200);
      y += clamp((ey * ax - ex * ay) / det, -200, 200);
    }
    return Number.isFinite(x + y) ? [x, y] : null;
  }

  window.Paint = { makePainter, project, unproject };
})();
