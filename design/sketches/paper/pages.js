// What is on the desk, and what is written on each side of the tag.
// The makers, shops, prices and dates are all invented for the sketch.
(() => {
  "use strict";

  const W = 320;
  const H = 514;
  const TEAR = 430;
  const HOLE = 36;
  const LEFT = 28;
  const RIGHT = W - LEFT;
  const LINK = "https://example.com/";

  // The corners of things were read from the photos at 2353 wide.
  const PHOTOS = {
    dark: {
      src: "../photos/desk-dark.jpg", w: 2353, h: 1568, zoom: 0.86, middle: 1545,
      things: [
        {
          id: "mouse", label: "mouse", name: "Pellowick M2 mouse", full: "Pellowick M2 mouse,\nwireless, white", price: "$79", kind: "New",
          facts: [
            { price: "$79", kind: "new", checked: "Checked December 22", source: "Thimblemart" },
            { price: "$40", to: "$55", kind: "used", checked: "Checked December 21", source: "31 listings on Rummagely" },
          ],
          others: [["Quorlet Low mouse", "$30", "New"], ["Huxabee Bow mouse", "$84", "New"], ["Pellowick M1 mouse", "$25", "Used"]],
          begin: 0.1, zoom: 1.5, at: 0.2,
          shape: [[1785, 520], [1888, 544], [1900, 566], [1862, 664], [1822, 692], [1765, 692], [1706, 665], [1700, 638], [1742, 552]],
        },
        {
          id: "laptop", label: "laptop", name: "Tambrel Loft 15", full: "Tambrel Loft 15 laptop,\n2019, silver", price: "$180", to: "$240", kind: "Used",
          depends: "Depends on storage",
          versions: [["256 GB", "$180"], ["512 GB", "$210"], ["1 TB", "$240"]],
          facts: [{ price: "$180", to: "$240", kind: "used", checked: "Checked December 20", source: "52 listings on Rummagely" }],
          others: [["Tambrel Loft 13", "$165", "Used"], ["Quorlet Leaf 15", "$420", "Used"], ["Huxabee Fold 14", "$275", "Used"]],
          begin: 0.3, zoom: 0.92, at: 0.19,
          shape: [[818, 158], [1095, 155], [1760, 360], [1768, 384], [1570, 660], [1540, 676], [1500, 668], [810, 428], [796, 408], [990, 228]],
        },
        {
          id: "chair", label: "chair", name: "Huxabee Shell chair", full: "Huxabee Shell chair,\nwhite, oak legs", price: "$320", kind: "New",
          facts: [
            { price: "$320", kind: "new", checked: "Checked December 19", source: "Thimblemart" },
            { price: "$140", to: "$190", kind: "used", checked: "Checked December 19", source: "14 listings on Rummagely" },
          ],
          others: [["Huxabee Shell stool", "$210", "New"], ["Quorlet Bucket chair", "$145", "Used"], ["Tambrel Scoop chair", "$95", "Used"]],
          begin: 0.4, zoom: 0.66, at: 0.2,
          shape: [[270, 378], [300, 392], [420, 476], [620, 600], [900, 670], [1190, 690], [1340, 840], [1460, 980], [1522, 1110], [1500, 1192], [1250, 1300], [1000, 1396], [800, 1412], [600, 1345], [440, 1180], [300, 910], [190, 680], [163, 540], [200, 440]],
        },
      ],
    },
    bright: {
      src: "../photos/desk-bright.jpg", w: 2353, h: 1568, zoom: 0.94, middle: 1790,
      things: [
        {
          id: "stylus", label: "stylus", name: "Quorlet Wedge stylus", full: "Quorlet Wedge stylus,\nblack", price: "$34", kind: "Used",
          facts: [{ price: "$34", kind: "used", checked: "Checked December 18", source: "9 listings on Rummagely" }],
          others: [["Quorlet Round stylus", "$99", "New"], ["Pellowick S1 stylus", "$40", "New"], ["Huxabee Stub stylus", "$70", "New"]],
          begin: 0.1, zoom: 1.3, at: 0.18,
          shape: [[1398, 990], [1440, 964], [1680, 909], [1698, 922], [1700, 950], [1685, 962], [1440, 1010], [1404, 1002]],
        },
        {
          id: "mouse", label: "mouse", name: "Pellowick M2 mouse", full: "Pellowick M2 mouse,\nwireless, white", price: "$79", kind: "New",
          facts: [
            { price: "$79", kind: "new", checked: "Checked December 22", source: "Thimblemart" },
            { price: "$40", to: "$55", kind: "used", checked: "Checked December 21", source: "31 listings on Rummagely" },
          ],
          others: [["Quorlet Low mouse", "$30", "New"], ["Huxabee Bow mouse", "$84", "New"], ["Pellowick M1 mouse", "$25", "Used"]],
          begin: 0.4, zoom: 1.3, at: 0.18,
          shape: [[2040, 958], [2080, 918], [2160, 895], [2252, 903], [2322, 938], [2333, 966], [2302, 992], [2248, 1000], [2130, 982], [2050, 970]],
        },
        {
          id: "keyboard", label: "keyboard", name: "Pellowick K2 keyboard", full: "Pellowick K2 keyboard,\nwireless, white", price: "$99", kind: "New",
          facts: [
            { price: "$99", kind: "new", checked: "Checked December 22", source: "Thimblemart" },
            { price: "$45", to: "$60", kind: "used", checked: "Checked December 19", source: "14 listings on Rummagely" },
          ],
          others: [["Pellowick K1 keyboard", "$35", "Used"], ["Quorlet Low keyboard", "$104", "New"], ["Huxabee 60 keyboard", "$70", "New"]],
          begin: 0.3, zoom: 0.94, at: 0.18,
          shape: [[1755, 1078], [2050, 1150], [2052, 1170], [1622, 1482], [1590, 1484], [1286, 1428], [1268, 1394]],
        },
        {
          id: "phone", label: "phone", name: "Tambrel One", full: "Tambrel One phone,\nwhite", price: "$180", to: "$240", kind: "Used",
          depends: "Depends on storage",
          versions: [["128 GB", "$180"], ["256 GB", "$210"], ["512 GB", "$240"]],
          facts: [{ price: "$180", to: "$240", kind: "used", checked: "Checked December 21", source: "40 listings on Rummagely" }],
          others: [["Tambrel One Mini", "$105", "Used"], ["Quorlet Q4 phone", "$34", "Used"], ["Huxabee H1 phone", "$60", "Used"]],
          begin: 0.4, zoom: 1.2, at: 0.18,
          shape: [[730, 1238], [740, 1230], [880, 1204], [894, 1214], [926, 1325], [921, 1343], [776, 1372], [762, 1361]],
        },
        {
          id: "display", label: "display", name: "Tambrel 27 display", full: "Tambrel 27 display,\nsilver", price: "$260", kind: "Used",
          facts: [{ price: "$260", kind: "used", checked: "Checked December 20", source: "23 listings on Rummagely" }],
          others: [["Tambrel 27 Pro", "$899", "New"], ["Huxabee 27 Slim", "$190", "Used"], ["Quorlet Wide", "$410", "Used"]],
          begin: 0.4, zoom: 0.8, at: 0.15,
          shape: [[75, 6], [45, 45], [60, 130], [438, 1108], [485, 1134], [1688, 592], [1717, 552], [1530, 6]],
        },
      ],
    },
  };

  const text = (y, size, say, more) => ({ tag: "p", x: LEFT, y, size, text: say, ...more });
  const link = (y, size, say, act, more) => text(y, size, say, { tag: "button", bold: true, accent: true, underline: true, act, ...more });

  const pages = {
    hello: () => ({
      face: 82,
      items: [
        text(144, 40, "Tap a thing,\nsee its price", { tag: "h1", bold: true, leading: 45, fit: true }),
        text(224, 16.5, "Point your camera at something to find out what it costs today.", { leading: 21.5 }),
        text(279, 16.5, "For passengers, never for the driver.", { bold: true, fit: true }),
        text(312, 16.5, "When your phone isn’t sure what you tapped, it may send a picture of it to Claude, with anything showing on its screen.", { leading: 21.5 }),
        { tag: "button", bold: true, stub: true, x: W / 2, y: 481, size: 25, text: "Turn on the camera", act: "start", centre: true },
      ],
    }),
    blank: () => ({ items: [text(220, 20, "Nothing on this side yet.", { x: W / 2, centre: true })] }),
    looking: () => ({
      face: 82,
      items: [text(164, 40, "Taking a\ncloser look", { bold: true, leading: 45, fit: true, at: 0.1, long: 0.22 })],
    }),
    // The price comes first. Everything else is written after it.
    price: (thing, from = 0.1) => {
      const range = Boolean(thing.to);
      const end = from + (range ? 0.34 : 0.27);
      const items = [];
      if (range) {
        items.push(
          { tag: "p", say: `${thing.price} to ${thing.to}`, price: thing.price, x: LEFT, y: 103, high: 73, width: 214, at: from, long: 0.17, after: { size: 26, bold: true, text: "to", gap: 12, at: from + 0.17, long: 0.02 } },
          { price: thing.to, x: LEFT, y: 198, high: 73, width: 214, at: from + 0.18, long: 0.16, seed: 11, silent: true },
        );
      } else {
        items.push({ tag: "p", price: thing.price, x: LEFT, y: 106, high: 128, at: from, long: 0.27 });
      }
      if (thing.versions) {
        items.push(text(306, 23, thing.name, { tag: "h2", bold: true, fit: true, at: end + 0.05, long: 0.22 }));
        items.push(text(329, 17, thing.picked !== undefined ? "Used, with this storage" : thing.depends, { at: end + 0.27, long: 0.2 }));
        const at = end + 0.45;
        if (!range) items.push({ line: `M${LEFT + 2} 256 C${LEFT + 80} 253 ${LEFT + 184} 252.5 ${RIGHT} 253`, w: 4.6, at: end + 0.2, long: 0.15, accent: true, seed: 9 });
        items.push({ line: `M${LEFT} 371 L${RIGHT} 370`, w: 1.6, at, long: 0.2, seed: 5 });
        thing.versions.forEach(([label], i) => {
          const x = LEFT + 36 + i * 96;
          const on = thing.picked === i;
          items.push({ line: `M${x} ${on ? 360 : 364} L${x} ${on ? 381 : 377}`, w: on ? 6 : 2, at: on ? 0 : at + 0.05 + i * 0.07, long: 0.04, seed: i, accent: on });
          items.push({ tag: "button", bold: true, accent: true, pressed: on, x, y: 402, size: 17.5, text: label, centre: true, act: `version:${i}`, reach: [90, 56], at: at + 0.08 + i * 0.07, long: 0.07 });
        });
        items.push(link(329, 17.5, "Details", "details", { x: RIGHT - 27, centre: true, at: at + 0.34, long: 0.1 }));
      } else {
        const wide = Math.min(264, (128 * globalThis.PriceyPencil.widthOf(thing.price)) / 100);
        items.push({ line: `M${LEFT + 2} 257 C${LEFT + wide * 0.3} 254 ${LEFT + wide * 0.7} 253.5 ${LEFT + wide} 254`, w: 4.6, at: end + 0.26, long: 0.15, accent: true, seed: 9 });
        items.push(text(301, 25, thing.name, { tag: "h2", bold: true, fit: true, at: end + 0.03, long: 0.24 }));
        items.push(text(329, 18, thing.kind, { at: end + 0.42, long: 0.08 }));
        items.push(link(401, 19, "Details", "details", { at: end + 0.56, long: 0.12 }));
      }
      return { face: 75, items, speak: `${thing.price}${range ? ` to ${thing.to}` : ""}. ${thing.name}. ${thing.versions && thing.picked === undefined ? thing.depends : thing.kind}` };
    },
    details: (thing) => {
      const items = [text(90, 22, thing.full, { tag: "h2", bold: true, leading: 28 })];
      let y = 142;
      for (const fact of thing.facts) {
        const wide = (30 * globalThis.PriceyPencil.widthOf(fact.price)) / 100;
        items.push({ tag: "p", say: `${fact.price}${fact.to ? ` to ${fact.to}` : ""} ${fact.kind}`, price: fact.price, x: LEFT, y, high: 30, after: { size: 19, bold: true, text: fact.to ? "to" : fact.kind, gap: 9 } });
        if (fact.to) items.push({ price: fact.to, silent: true, x: LEFT + wide + 37, y, high: 30, seed: 17, after: { size: 19, bold: true, text: fact.kind, gap: 9 } });
        items.push(text(y + 55, 16.5, fact.checked));
        items.push(link(y + 79, 16.5, fact.source, null, { tag: "a", href: LINK }));
        y += 118;
      }
      (thing.versions || []).forEach(([label, price], i) => {
        items.push(text(284 + i * 27, 18, label), text(284 + i * 27, 18, price, { x: 118, bold: true }));
      });
      items.push(link(401, 19, "Not right?", "wrong"));
      return { items };
    },
    wrong: (thing) => ({
      items: [
        text(98, 25, "Which one is it?", { tag: "h2", bold: true }),
        ...thing.others.map(([name], i) => link(162 + i * 60, 20, name, `other:${i}`, { fit: true })),
        link(376, 20, "None of these", "none"),
      ],
    }),
    thanks: () => ({
      face: 82,
      items: [
        text(150, 38, "Thanks for\ntelling us", { tag: "h2", bold: true, leading: 44, fit: true }),
        text(244, 18, "We’ll check this one. Nothing changes for other people until we have.", { leading: 24 }),
      ],
      speak: "Thanks for telling us",
    }),
  };

  /** What the torn stub says. */
  const slips = {
    start: { size: 25, text: "Turn on the camera", act: "start" },
    hint: { size: 23, text: "Tap something\nto see its price" },
    closer: { size: 23, text: "Move closer, then\ntap the thing" },
    back: { size: 29, text: "Keep looking", act: "back" },
  };

  globalThis.PriceyPages = { W, H, TEAR, HOLE, PHOTOS, pages, slips };
})();
