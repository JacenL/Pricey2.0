// Every colour in the sketch stands here, and nowhere else. A theme changes colour and paper only.
(() => {
  "use strict";

  const THEMES = {
    snow: {
      name: "Snow",
      paper: "#FBFCFE", // the tag
      shade: "#6F8DB5", // paper turned away from the light
      fibre: 0.5, // how much the fibres show
      pencil: "#17294A", // everything written
      accent: "#2257A8", // links, choices, the coloured-in stub
      onAccent: "#FFFFFF",
      print: "#F4F7FB", // the paper the picture is printed on
      wall: "#B9CEE6",
      wallPencil: "#456894",
      mark: "#FFFFFF", // the pencil on the photo
      markShade: "#0A1830",
      veil: "#0A1830", // over the picture once it stops
      twineA: "#FFFFFF",
      twineB: "#3F74C0",
      barrel: "#2C62B5", // the pencil itself
      lead: "#17294A",
      wood: "#E9CFA6",
    },
    coal: {
      name: "Coal",
      paper: "#2A2C31",
      shade: "#050607",
      fibre: 0.9,
      pencil: "#F3F4F6",
      accent: "#C9D3E0",
      onAccent: "#17191D",
      print: "#8D929B",
      wall: "#1A1C20",
      wallPencil: "#7C828C",
      mark: "#FFFFFF",
      markShade: "#050607",
      veil: "#050607",
      twineA: "#E9EAEC",
      twineB: "#747A85",
      barrel: "#4A4E57",
      lead: "#F3F4F6",
      wood: "#B9AE9C",
    },
    kraft: {
      name: "Kraft",
      paper: "#D6B68B",
      shade: "#6B4522",
      fibre: 1.25,
      pencil: "#1B273A",
      accent: "#17385F",
      onAccent: "#FFF6E8",
      print: "#F1E4CF",
      wall: "#6F5540",
      wallPencil: "#D9C3A0",
      mark: "#FFF9EF",
      markShade: "#1A0F07",
      veil: "#1A0F07",
      twineA: "#FFF6E8",
      twineB: "#2B5688",
      barrel: "#2B5688",
      lead: "#1B273A",
      wood: "#F0D9B4",
    },
  };

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  for (const theme of Object.values(THEMES)) {
    for (const key of Object.keys(theme)) if (/^#/.test(theme[key])) theme[key] = rgb(theme[key]);
  }

  /** The colours on the way from one theme to another. k goes from 0 to 1. */
  function blend(a, b, k) {
    if (k >= 1) return b;
    const out = {};
    for (const key of Object.keys(a)) {
      if (Array.isArray(a[key])) out[key] = a[key].map((v, i) => v + (b[key][i] - v) * k);
      else out[key] = typeof a[key] === "number" ? a[key] + (b[key] - a[key]) * k : b[key];
    }
    return out;
  }

  window.Themes = { all: THEMES, blend, first: "snow" };
})();
