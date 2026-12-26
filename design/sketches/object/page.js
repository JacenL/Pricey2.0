// Joins the scene to the page: size, time, touch, keyboard, VoiceOver and the lean of the phone.
(() => {
  const T = globalThis.PriceyTag;
  const PHOTO = "../photos/desk-dark.jpg";
  const find = (id) => document.getElementById(id);
  const stage = find("stage");
  const canvas = stage.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const [things, print, words, said] = ["things", "print", "words", "said"].map(find);
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  const makeCanvas = (width, height) => Object.assign(document.createElement("canvas"), { width: Math.ceil(width), height: Math.ceil(height) });
  const scene = globalThis.makePriceyScene({ makeCanvas, reduced: calm.matches });
  calm.addEventListener("change", () => scene.calm(calm.matches));

  function fit() {
    // On a phone it fills the screen. On a computer it is the size of an iPhone 17.
    const phone = innerWidth <= 500;
    const width = phone ? innerWidth : 402;
    const height = phone ? innerHeight : Math.min(874, innerHeight);
    const dpr = Math.min(3, Math.max(1, devicePixelRatio || 1));
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    scene.resize({ width, height, dpr, bottom: phone ? find("inset").offsetHeight : 0 });
    drawn = "";
  }

  // ---- the words as real elements ----
  function element(tag, text, act) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (tag === "button") node.type = "button";
    if (act) node.dataset.act = act;
    return node;
  }
  function box(node, x, y, w, h) {
    Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  }

  let written = -1;
  function write() {
    if (scene.revision === written) return;
    written = scene.revision;
    const active = document.activeElement;
    const hadFocus = active && active !== document.body && stage.contains(active);

    const page = scene.page();
    print.replaceChildren(
      ...(page ? page.items : []).map((item) => {
        const node = element(item.tag, item.lines.join(" "), item.act);
        const top = item.y - item.size;
        const tall = item.leading * item.lines.length;
        const left = -T.W / 2;
        node.style.fontSize = `${item.size}px`;
        node.style.lineHeight = `${item.leading}px`;
        if (item.stub) {
          box(node, left, T.TEAR - T.HOLE_Y, T.W, T.H - T.TEAR);
          if (page.page.stub.solid) node.className = "solid";
        } else if (item.act || item.href) {
          const reach = Math.max(tall, 46 / scene.pose().s);
          box(node, left + item.x - 8, top + tall / 2 - reach / 2 - T.HOLE_Y, T.W - 40, reach);
        } else box(node, left + item.x, top - T.HOLE_Y, item.widest + 4, tall);
        if (item.href) Object.assign(node, { href: item.href, target: "_blank", rel: "noreferrer" });
        return node;
      }),
    );
    words.replaceChildren(
      ...scene.words().map((word) => {
        const node = element(word.act ? "button" : "p", word.text, word.act);
        node.style.fontSize = `${word.size}px`;
        box(node, word.x - 12, word.y - 32, 160, 52);
        return node;
      }),
    );
    things.replaceChildren(
      ...scene.things().map((thing) => element("button", `See the price of the ${thing.label.toLowerCase()}`, `pick:${thing.id}`)),
    );
    if (said.textContent !== scene.spoken) said.textContent = scene.spoken;
    if (hadFocus) stage.querySelector("#print > [data-act], #things > button, #words > button")?.focus({ preventScroll: true });
  }

  function follow() {
    const p = scene.pose();
    const turn = p.yaw + (scene.side() ? Math.PI : 0);
    print.style.transform =
      `translate(${p.x}px, ${p.y}px) scale(${p.s}) perspective(${T.LENS}px) rotateZ(${p.roll}rad) rotateX(${p.pitch}rad) rotateY(${turn}rad)`;
    scene.things().forEach((thing, i) => {
      if (things.children[i]) box(things.children[i], thing.x, thing.y, thing.w, thing.h);
    });
  }

  // ---- touch ----
  let dragged = false;
  const at = (event) => {
    const r = stage.getBoundingClientRect();
    return [event.clientX - r.left, event.clientY - r.top];
  };
  stage.addEventListener("pointerdown", (event) => {
    dragged = false;
    if (event.isPrimary) scene.down(...at(event));
  });
  addEventListener("pointermove", (event) => event.isPrimary && scene.drag(...at(event)));
  addEventListener("pointerup", (event) => {
    if (event.isPrimary) dragged = scene.up();
  });
  addEventListener("pointercancel", () => scene.up());
  stage.addEventListener("dragstart", (event) => event.preventDefault());
  stage.addEventListener("click", (event) => {
    if (dragged) {
      dragged = false;
      event.preventDefault();
      return;
    }
    const control = event.target.closest("[data-act]");
    if (control) {
      if (control.dataset.act === "start") feelLean();
      scene.act(control.dataset.act);
    } else if (!event.target.closest("a")) scene.tap(...at(event));
    said.textContent = scene.spoken;
  });
  addEventListener("keydown", (event) => event.key === "Escape" && scene.act("back"));

  // The tag hangs true when the phone leans. iOS asks first, and "no" is fine.
  async function feelLean() {
    if (calm.matches || typeof DeviceOrientationEvent === "undefined") return;
    try {
      if (DeviceOrientationEvent.requestPermission && (await DeviceOrientationEvent.requestPermission()) !== "granted") return;
      addEventListener("deviceorientation", (event) => {
        if (event.gamma === null || Math.abs(event.beta) > 90) return;
        const g = (event.gamma * Math.PI) / 180;
        scene.lean(Math.sin(g) * Math.abs(Math.sin((event.beta * Math.PI) / 180)));
      });
    } catch {
      // No sensor here. A finger still moves the tag.
    }
  }

  // ---- time ----
  let last = 0;
  let drawn = "";
  function show() {
    write();
    follow();
    const signature = scene.signature();
    if (signature === drawn) return;
    drawn = signature;
    scene.draw(ctx);
  }
  function frame(time) {
    scene.step(Math.min(0.05, (time - last) / 1000 || 0));
    last = time;
    show();
    requestAnimationFrame(frame);
  }

  // For taking pictures: index.html#price@0.5 stops half a second after the tap.
  const STILLS = {
    welcome: [["wait", 2]],
    looking: [["wait", 2], ["start"], ["wait", 3]],
    price: [["wait", 2], ["start"], ["wait", 3], ["pick:mouse"]],
    checking: [["wait", 2], ["start"], ["wait", 3], ["pick:laptop"]],
    details: [["wait", 2], ["start"], ["wait", 3], ["pick:mouse"], ["wait", 3], ["details"]],
  };
  function still(name, seconds) {
    const wait = (s) => {
      for (let i = 0; i < Math.round(s * 240); i++) scene.step(1 / 240 + 1e-9);
    };
    for (const [act, s] of STILLS[name]) {
      if (act === "wait") wait(s);
      else scene.act(act);
    }
    wait(seconds);
    show();
  }

  function begin() {
    fit();
    const [, name, seconds] = /^#(\w+)(?:@([\d.]+))?$/.exec(location.hash) || [];
    if (STILLS[name]) return still(name, Number(seconds || 0));
    addEventListener("resize", fit);
    requestAnimationFrame(frame);
  }
  const photo = new Image();
  const seen = new Promise((done) => {
    photo.onload = () => {
      scene.setPhoto(photo);
      done();
    };
    // Without the photo the sketch still works, on a plain dark ground.
    photo.onerror = done;
  });
  photo.src = PHOTO;
  const fonts = ['400 40px "Mochiy Pop P One"', '500 20px "Zen Maru Gothic"', '700 20px "Zen Maru Gothic"'].map((font) => document.fonts.load(font));
  Promise.allSettled([seen, ...fonts]).then(begin);
})();
