// A counter for memory, off unless the address asks for it: index.html#memory
// It counts what the page gives to the graphics chip and every canvas it makes: how much there is now, and how much there ever was.
// It also shows the memory of the script, which other pages of the same address may share. What the browser takes for itself cannot be seen from in here.
(() => {
  "use strict";

  if (!decodeURIComponent(location.hash).split(/[#,]/).includes("memory")) return;

  const kinds = {};
  for (const kind of ["textures", "buffers", "vertexArrays", "canvases", "frames"]) kinds[kind] = { live: 0, bytes: 0, most: 0, made: 0, madeBytes: 0, gone: 0, writes: 0 };
  const sizes = new WeakMap(); // what belongs to the chip, and its bytes
  const bound = new Map();
  let unit = 0;

  function resize(kind, thing, bytes) {
    const k = kinds[kind];
    k.bytes += bytes - (sizes.get(thing) || 0);
    k.madeBytes += bytes;
    k.writes += 1;
    k.most = Math.max(k.most, k.bytes);
    sizes.set(thing, bytes);
  }

  const GL = WebGL2RenderingContext.prototype;
  const wrap = (name, after) => {
    const real = GL[name];
    GL[name] = function (...args) {
      const result = real.apply(this, args);
      after.call(this, result, args);
      return result;
    };
  };
  for (const [kind, make, drop] of [["textures", "createTexture", "deleteTexture"], ["buffers", "createBuffer", "deleteBuffer"], ["vertexArrays", "createVertexArray", "deleteVertexArray"]]) {
    wrap(make, (thing) => {
      kinds[kind].live += 1;
      kinds[kind].made += 1;
      sizes.set(thing, 0);
    });
    wrap(drop, (_, [thing]) => {
      if (!sizes.has(thing)) return;
      kinds[kind].live -= 1;
      kinds[kind].gone += 1;
      kinds[kind].bytes -= sizes.get(thing);
      sizes.delete(thing);
    });
  }
  wrap("activeTexture", (_, [which]) => { unit = which; });
  wrap("bindTexture", (_, [, texture]) => bound.set(unit, texture));
  // An index buffer belongs to the vertex array, but here one is always bound just before it is filled.
  wrap("bindBuffer", (_, [target, buffer]) => bound.set(target, buffer));
  wrap("bufferData", (_, [target, data, , , length]) => {
    if (bound.get(target)) resize("buffers", bound.get(target), typeof data === "number" ? data : length ? length * data.BYTES_PER_ELEMENT : data.byteLength);
  });
  wrap("texImage2D", function (_, args) {
    const from = args[args.length - 1];
    const [wide, high] = args.length > 6 ? [args[3], args[4]] : [from.width, from.height];
    const each = args[args.length > 6 ? 6 : 3] === this.RGBA ? 4 : 1;
    resize("textures", bound.get(unit), wide * high * each);
  });
  wrap("generateMipmap", () => {
    const texture = bound.get(unit);
    resize("textures", texture, Math.round((sizes.get(texture) * 4) / 3));
  });
  wrap("clear", function (_, [what]) { if (what & this.COLOR_BUFFER_BIT) kinds.frames.made += 1; });

  // A canvas nobody holds any more still takes its memory until the browser gets round to it. That one counts, too.
  let canvases = [];
  const create = document.createElement;
  document.createElement = function (name, ...rest) {
    const node = create.call(this, name, ...rest);
    if (String(name).toLowerCase() === "canvas") {
      kinds.canvases.made += 1;
      canvases.push(new WeakRef(node));
    }
    return node;
  };

  /** The photos: the file unpacked, and what a browser needs that paints each of them as a layer at its laid-out size. */
  function pictures() {
    const shown = [...document.images].filter((img) => img.naturalWidth && img.offsetWidth && getComputedStyle(img).visibility !== "hidden");
    const files = new Map(shown.map((img) => [img.src, img.naturalWidth * img.naturalHeight * 4]));
    const dots = window.devicePixelRatio ** 2;
    return {
      live: shown.length,
      file: [...files.values()].reduce((a, b) => a + b, 0),
      layers: shown.reduce((sum, img) => sum + img.offsetWidth * img.offsetHeight * dots * 4, 0),
    };
  }

  /** The numbers now, in bytes. The screen itself is two pictures, and one for depth and stencil. */
  function read() {
    const k = kinds.canvases;
    canvases = canvases.filter((ref) => ref.deref());
    const held = canvases.map((ref) => ref.deref()).filter((c) => c && c.width * c.height > 1);
    k.live = held.length;
    k.bytes = held.reduce((sum, c) => sum + c.width * c.height * 4, 0);
    k.most = Math.max(k.most, k.bytes);
    k.gone = k.made - k.live;
    const paper = document.getElementById("paper");
    const screen = paper ? paper.width * paper.height * 12 : 0;
    const all = screen + kinds.textures.bytes + kinds.buffers.bytes + k.bytes;
    return { ...JSON.parse(JSON.stringify(kinds)), pictures: pictures(), script: script(), screen, all };
  }

  /** What the script itself holds, with the rubbish that was not cleaned up yet. Only some browsers tell, so 0 means not known. */
  let mostScript = 0;
  function script() {
    const used = performance.memory ? performance.memory.usedJSHeapSize : 0;
    mostScript = Math.max(mostScript, used);
    return { used, most: mostScript };
  }

  const MB = (bytes) => (bytes / 1e6).toFixed(1);
  window.memory = { read };
  window.addEventListener("DOMContentLoaded", () => {
    const note = document.createElement("pre");
    note.setAttribute("aria-hidden", "true");
    note.id = "memory";
    document.body.append(note);
    setInterval(() => {
      const m = read();
      note.textContent = [
        `all ${MB(m.all)} MB, the screen ${MB(m.screen)}`,
        ...["textures", "buffers", "canvases"].map((kind) => `${kind} ${m[kind].live}, ${MB(m[kind].bytes)} MB, at most ${MB(m[kind].most)}. Made ${m[kind].made}, gone ${m[kind].gone}`),
        `photo ${MB(m.pictures.file)} MB, as ${m.pictures.live} layers ${MB(m.pictures.layers)}`,
        m.script.used ? `script ${MB(m.script.used)} MB, at most ${MB(m.script.most)}` : "script: this browser does not tell",
        `written in all ${MB(m.buffers.madeBytes + m.textures.madeBytes)} MB`,
      ].join("\n");
    }, 1000);
  });
})();
