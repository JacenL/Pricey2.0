// Joins the scene to the page: size, time, touch, the keyboard, VoiceOver and the chosen theme.
(() => {
  "use strict";

  const stage = document.getElementById("stage");
  const canvas = stage.querySelector("canvas");
  const picture = document.getElementById("picture");
  const glass = document.getElementById("glass");
  const wordsBox = document.getElementById("words");
  const said = document.getElementById("said");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const ask = new URLSearchParams(location.search);
  const { PHOTOS } = globalThis.PriceyPages;
  const photo = PHOTOS[ask.get("photo")] || PHOTOS.dark;

  // For taking pictures: index.html#price@0.5 stops half a second after the tap, at the size of an iPhone 17.
  const [, still, stillAt] = /^#(\w+)(?:@([\d.]+))?$/.exec(location.hash) || [];

  const KEY = "pricey-paper-theme";
  const remembered = () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null; // Private browsing. The first theme will do.
    }
  };

  // ---- the camera picture ----
  picture.style.width = `${photo.w / 2}px`;
  picture.style.height = `${photo.h / 2}px`;
  const [image, closer] = [picture.firstElementChild, glass.firstElementChild];
  closer.style.width = `${photo.w / 2}px`;
  function showPicture() {
    const f = scene.camera();
    picture.style.transform = `translate3d(${f.x}px, ${f.y}px, 0) scale(${f.k * 2})`;
    const seen = scene.mode !== "hello";
    picture.style.visibility = seen ? "visible" : "hidden";
    const l = scene.lens();
    glass.style.visibility = l.r > 2 ? "visible" : "hidden";
    if (l.r > 2) {
      const zoom = 1.75, k = f.k * 2 * zoom;
      glass.style.transform = `translate3d(${l.x - 70}px, ${l.y - 70}px, 0) scale(${l.r / 70})`;
      const undo = 70 / l.r;
      closer.style.transform = `translate(${70 - (l.x - f.x) * zoom * undo}px, ${70 - (l.y - f.y) * zoom * undo}px) scale(${k * undo})`;
    }
  }

  // ---- words ----
  let written = -1;
  // What the keyboard was on. While the tag turns, that button is away for a moment.
  let wanted = null, wantedAt = -Infinity; // nobody has asked for the focus yet
  function writeWords() {
    const list = scene.words();
    const old = [...wordsBox.children];
    const focused = document.activeElement;
    const inside = wordsBox.contains(focused);
    if (inside && performance.now() - wantedAt > 1500) wanted = focused.dataset.act;
    list.forEach((w, i) => {
      let node = old[i];
      if (!node || node.localName !== w.tag) {
        const fresh = document.createElement(w.tag);
        if (w.tag === "button") fresh.type = "button";
        if (node) node.replaceWith(fresh);
        else wordsBox.append(fresh);
        node = fresh;
      }
      if (node.textContent !== w.text) node.textContent = w.text;
      if (w.act) node.dataset.act = w.act;
      else delete node.dataset.act;
      if (w.href) Object.assign(node, { href: w.href, target: "_blank", rel: "noreferrer" });
      if (w.pressed === undefined) node.removeAttribute("aria-pressed");
      else node.setAttribute("aria-pressed", String(w.pressed));
      node.style.cssText = `left:${w.x}px;top:${w.y}px;width:${w.w}px;height:${w.h}px`;
    });
    old.slice(list.length).forEach((node) => node.remove());
    // On the way through the hole there is no button at all: wait for the next ones.
    const lost = document.activeElement === document.body && performance.now() - wantedAt < 4000;
    if (inside || lost) {
      const same = wanted && wordsBox.querySelector(`[data-act="${wanted}"]`);
      const next = same || (wordsBox.contains(document.activeElement) && document.activeElement.dataset.act ? null : wordsBox.querySelector("button"));
      if (next && next !== document.activeElement) next.focus({ preventScroll: true });
    }
    if (said.textContent !== scene.spoken) said.textContent = scene.spoken;
  }

  // ---- time ----
  let running = false, last = 0, wakeUp = 0, sleptAt = 0, wordsAt = 0;
  let waited = 0;
  const costs = []; // milliseconds of work for each of the last frames
  function show(time) {
    if (scene.moved()) {
      scene.draw();
      showPicture();
      if (ask.has("cost")) {
        // Measured with the graphics chip done, too.
        const asked = performance.now();
        paper.finish();
        waited = performance.now() - asked;
      }
    }
    if (scene.revision !== written || time - wordsAt > 250) {
      written = scene.revision;
      wordsAt = time;
      writeWords();
    }
  }
  function frame(time) {
    const began = performance.now();
    scene.step(Math.min(0.05, Math.max(0, (time - last) / 1000)));
    last = time;
    show(time);
    costs.push(performance.now() - began);
    if (costs.length > 600) costs.shift();
    if (ask.has("cost")) stage.dataset.cost = costs.map((c) => c.toFixed(2)).join();
    if (ask.has("cost") && costs.at(-1) > 8) stage.dataset.slow = `${stage.dataset.slow || ""} ${scene.mode} ${Math.round(time)}: ${costs.at(-1).toFixed(1)}, of it waiting ${waited.toFixed(1)};`;
    if (scene.resting()) {
      // Nothing moves, so nothing is drawn until something happens, or until the tag blinks.
      running = false;
      sleptAt = performance.now();
      writeWords();
      const blink = scene.nextBlink();
      if (blink !== null) wakeUp = setTimeout(wake, blink * 1000);
      return;
    }
    requestAnimationFrame(frame);
  }
  function wake() {
    if (running || still) return;
    clearTimeout(wakeUp);
    running = true;
    last = performance.now();
    if (sleptAt) scene.skip((last - sleptAt) / 1000);
    sleptAt = 0;
    requestAnimationFrame(frame);
  }

  if (ask.has("cost")) addEventListener("error", (event) => (stage.dataset.error = `${event.message} ${event.lineno} ${event.error?.stack}`));

  // ---- touch ----
  const at = (event) => {
    const r = stage.getBoundingClientRect();
    return [event.clientX - r.left, event.clientY - r.top];
  };
  let holding = null, touchedAt = -1e9, lastMouse = null;
  stage.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button) return;
    wake();
    holding = event.pointerId;
    touchedAt = performance.now();
    scene.down(...at(event));
  });
  addEventListener("pointermove", (event) => {
    if (event.pointerId === holding) {
      wake();
      scene.drag(...at(event));
    } else if (event.pointerType === "mouse" && event.target instanceof Node && stage.contains(event.target)) {
      wake();
      const t = performance.now();
      const p = at(event);
      if (lastMouse) {
        const dt = Math.max(4, t - lastMouse.t) / 1000;
        scene.breeze(...p, (p[0] - lastMouse.p[0]) / dt, (p[1] - lastMouse.p[1]) / dt);
      }
      lastMouse = { p, t };
    }
  });
  const end = (event, cancelled) => {
    if (event.pointerId !== holding) return;
    wake();
    holding = null;
    touchedAt = performance.now();
    const link = scene.release(...at(event), cancelled);
    if (link) globalThis.open(link, "_blank", "noreferrer");
  };
  addEventListener("pointerup", (event) => end(event, false));
  addEventListener("pointercancel", (event) => end(event, true));
  // A finger has already been dealt with above. What is left are the keyboard and VoiceOver.
  stage.addEventListener("click", (event) => {
    const control = event.target.closest("button, a");
    if (performance.now() - touchedAt < 700 && event.detail !== 0) {
      event.preventDefault();
      return;
    }
    if (!control || !control.dataset.act) return;
    wake();
    wanted = control.dataset.act;
    wantedAt = performance.now();
    scene.act(control.dataset.act);
  });
  addEventListener("keydown", (event) => {
    if (event.key === "Tab") wantedAt = -Infinity;
    if (event.key !== "Escape") return;
    wake();
    scene.act("back");
  });
  stage.addEventListener("dragstart", (event) => event.preventDefault());
  stage.addEventListener("contextmenu", (event) => event.preventDefault());
  // iOS zooms on a double tap, and that would swallow the second tap.
  stage.addEventListener("touchstart", (event) => event.preventDefault(), { passive: false });

  // ---- size ----
  function fit() {
    const phone = innerWidth <= 500 && !still;
    const width = phone ? innerWidth : 402;
    const height = still ? 874 : phone ? innerHeight : Math.min(874, innerHeight);
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;
    const dpr = still ? 3 : Math.min(3, Math.max(1, devicePixelRatio || 1));
    const foot = phone ? document.getElementById("foot").offsetHeight * 0.6 : 0;
    paper.resize({ width, height, dpr });
    scene.resize({ width, height, dpr, foot });
  }

  const paper = globalThis.makePriceyPaper(canvas, { keep: Boolean(still) });
  if (!paper) {
    stage.classList.add("plain");
    wordsBox.innerHTML = "<h1>This look needs WebGL</h1><p>Turn on graphics in your browser’s settings, then open the page again.</p>";
    return;
  }
  const scene = globalThis.makePriceyScene({ paper, photo, themes: globalThis.PriceyThemes, theme: ask.get("theme") || remembered(), reduced: reduce.matches || ask.has("calm") });
  scene.onTheme((id) => {
    try {
      localStorage.setItem(KEY, id);
    } catch {
      // Not remembered, but worn.
    }
  });
  reduce.addEventListener("change", () => {
    wake();
    scene.setCalm(reduce.matches || ask.has("calm"));
  });

  const wait = (seconds) => {
    for (let i = 0; i < Math.round(seconds * 120); i++) scene.step(1 / 120 + 1e-7);
  };
  function takeStill() {
    const one = photo.things.find((t) => !t.versions).id, unsure = photo.things.find((t) => t.versions).id;
    const start = [2, "start", 3];
    const stills = {
      hello: [2],
      tear: [2, "start"],
      looking: start,
      price: [...start, `pick:${ask.get("thing") || one}`],
      checking: [...start, `pick:${unsure}`],
      range: [...start, `pick:${unsure}`, 4],
      narrowed: [...start, `pick:${unsure}`, 4, "version:1"],
      details: [...start, `pick:${ask.get("thing") || one}`, 3, "details"],
      wrong: [...start, `pick:${one}`, 3, "details", 2, "wrong"],
      // A finger that holds a corner, turns the tag over, or changes the paper.
      lifted: [...start, `pick:${one}`, 3, [260, 600], [330, 520]],
      pushed: [...start, `pick:${one}`, 3, [200, 610], [205, 500]],
      turning: [...start, `pick:${one}`, 3, [270, 560], [195, 560]],
      theme: [2, "theme:1"],
      thanks: [...start, `pick:${one}`, 3, "details", 2, "wrong", 2, "none"],
    };
    let held = null;
    for (const part of stills[still] || [2]) {
      if (typeof part === "number") wait(part);
      else if (typeof part === "string") scene.act(part);
      else if (held) {
        for (let i = 1; i <= 20; i++) {
          scene.drag(held[0] + ((part[0] - held[0]) * i) / 20, held[1] + ((part[1] - held[1]) * i) / 20);
          wait(0.02);
        }
      } else {
        held = part;
        scene.down(...part);
        wait(0.05);
      }
    }
    wait(Number(stillAt || 0));
    scene.moved();
    scene.draw();
    showPicture();
    writeWords();
    stage.dataset.ready = "yes";
  }

  const loaded = (img, src) =>
    new Promise((done) => {
      // Without the photo the sketch still works, on a plain dark ground.
      img.onload = done;
      img.onerror = () => {
        img.style.display = "none";
        done();
      };
      img.src = src;
    });
  Promise.allSettled([loaded(image, photo.src), loaded(closer, photo.src), document.fonts.load('400 20px "Klee One"'), document.fonts.load('600 20px "Klee One"')]).then(() => {
    fit();
    if (still) return takeStill();
    addEventListener("resize", () => {
      wake();
      fit();
    });
    wake();
  });
})();
