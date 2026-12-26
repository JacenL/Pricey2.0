// Every colour of every theme. A theme changes colours and paper, and nothing else.
(() => {
  "use strict";

  globalThis.PriceyThemes = [
    {
      id: "snow",
      name: "Snow",
      paper: "#F3F6FA", // the sheet
      shade: "#8FA5C4", // the sheet where the light does not reach it
      fibre: "#8EA3BF", // the few dark fibres in it
      core: "#FFFFFF", // the cut edge, and the torn one
      pencil: "#1B1F27",
      accent: "#1F4C9E", // the second pencil: words to tap, one underline
      stub: "#1F4C9E", // the dyed part you tear off
      stubPencil: "#FFFFFF",
      twine: ["#FFFFFF", "#2F62BC"],
      wall: "#B9CADD",
      wallShade: "#7F98B6",
    },
    {
      id: "night",
      name: "Night",
      paper: "#2A2D32",
      shade: "#08090B",
      fibre: "#6C7078",
      core: "#7C8089",
      pencil: "#F4F5F7",
      accent: "#B9C3D1",
      stub: "#E3E6EB",
      stubPencil: "#17191D",
      twine: ["#F1F2F4", "#7D828B"],
      wall: "#5B616B",
      wallShade: "#23262B",
    },
    {
      id: "kraft",
      name: "Kraft",
      paper: "#D4B187",
      shade: "#7A5836",
      fibre: "#8A6238",
      core: "#F0DBBD",
      pencil: "#2B1D14",
      accent: "#173F6B",
      stub: "#33241A",
      stubPencil: "#FBF1E1",
      twine: ["#FFF8EA", "#7B5231"],
      wall: "#A9B7AE",
      wallShade: "#66776F",
    },
  ];

  // The camera picture is not part of a theme: this is its own dark, below its edge.
  globalThis.PriceyShade = "#131417";
})();
