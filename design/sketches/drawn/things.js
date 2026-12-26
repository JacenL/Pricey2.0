// What is in the photo. The makers, shops, prices and dates are all invented for the sketch.
(() => {
  "use strict";

  // The corners below were read from the photo at 2353 wide. The file is 2600 wide.
  const K = 2600 / 2353;
  const shape = (...n) => {
    const points = [];
    for (let i = 0; i < n.length; i += 2) points.push([n[i] * K, n[i + 1] * K]);
    return points;
  };

  window.Photo = { src: "../photos/desk-bright.jpg", w: 2600, h: 1733 };

  window.Things = [
    {
      id: "keyboard",
      name: "Pellowick K2 keyboard",
      kind: "New",
      price: "$99",
      details: [
        { price: "$99", kind: "new", from: "Thimblemart", url: "https://example.com", date: "December 22, 2026" },
        { price: "$45 to $60", kind: "used", from: "14 listings on Rummagely", url: "https://example.com", date: "December 19, 2026" },
      ],
      others: [
        { name: "Pellowick K1 keyboard", kind: "Used", price: "$25 to $35" },
        { name: "Quorlet Low keyboard", kind: "New", price: "$100" },
        { name: "Huxabee 60 keyboard", kind: "New", price: "$70" },
      ],
      shape: shape(1755, 1078, 2050, 1150, 2052, 1170, 1622, 1482, 1590, 1484, 1286, 1428, 1268, 1394),
    },
    {
      id: "display",
      name: "Tambrel 27-inch display",
      kind: "Used",
      unsure: true,
      price: "$180 to $240",
      depends: "Depends on the year",
      versions: [
        { label: "2023", name: "Tambrel 27-inch, 2023", price: "$180 to $205" },
        { label: "2025", name: "Tambrel 27-inch, 2025", price: "$215 to $240" },
      ],
      details: [
        { price: "$180 to $240", kind: "used", from: "23 listings on Rummagely", url: "https://example.com", date: "December 20, 2026" },
      ],
      others: [
        { name: "Tambrel 27-inch Pro", kind: "New", price: "$1599" },
        { name: "Huxabee 27 all-in-one", kind: "Used", price: "$250 to $340" },
        { name: "Quorlet Wide 5K", kind: "Used", price: "$380 to $470" },
      ],
      shape: shape(75, -60, 45, 45, 60, 130, 438, 1108, 485, 1134, 1688, 592, 1717, 552, 1510, -60),
    },
    {
      id: "stylus",
      name: "Quorlet Wedge stylus",
      kind: "Used",
      price: "$28 to $40",
      details: [
        { price: "$28 to $40", kind: "used", from: "9 listings on Rummagely", url: "https://example.com", date: "December 18, 2026" },
      ],
      others: [
        { name: "Quorlet Round stylus", kind: "New", price: "$99" },
        { name: "Pellowick S1 stylus", kind: "New", price: "$40" },
        { name: "Huxabee Stub stylus", kind: "New", price: "$70" },
      ],
      shape: shape(1398, 990, 1440, 964, 1680, 909, 1698, 922, 1700, 950, 1685, 962, 1440, 1010, 1404, 1002),
    },
    {
      id: "mouse",
      name: "Pellowick M2 mouse",
      kind: "New",
      price: "$79",
      details: [
        { price: "$79", kind: "new", from: "Thimblemart", url: "https://example.com", date: "December 22, 2026" },
        { price: "$40 to $55", kind: "used", from: "31 listings on Rummagely", url: "https://example.com", date: "December 21, 2026" },
      ],
      others: [
        { name: "Quorlet Low mouse", kind: "New", price: "$30" },
        { name: "Huxabee Bow mouse", kind: "New", price: "$80" },
        { name: "Pellowick M1 mouse", kind: "Used", price: "$20 to $30" },
      ],
      shape: shape(2040, 958, 2080, 918, 2160, 895, 2252, 903, 2322, 938, 2333, 966, 2302, 992, 2248, 1000, 2130, 982, 2050, 970),
    },
    {
      id: "phone",
      name: "Tambrel One, white",
      kind: "Used",
      unsure: true,
      price: "$180 to $240",
      depends: "Depends on storage",
      versions: [
        { label: "128 GB", name: "Tambrel One, 128 GB", price: "$180 to $195" },
        { label: "256 GB", name: "Tambrel One, 256 GB", price: "$200 to $215" },
        { label: "512 GB", name: "Tambrel One, 512 GB", price: "$225 to $240" },
      ],
      details: [
        { price: "$180 to $240", kind: "used", from: "40 listings on Rummagely", url: "https://example.com", date: "December 21, 2026" },
      ],
      others: [
        { name: "Tambrel One Mini", kind: "Used", price: "$90 to $120" },
        { name: "Quorlet Q4 phone", kind: "Used", price: "$25 to $40" },
        { name: "Huxabee H1 phone", kind: "Used", price: "$45 to $70" },
      ],
      shape: shape(730, 1238, 740, 1230, 880, 1204, 894, 1214, 926, 1325, 921, 1343, 776, 1372, 762, 1361),
    },
    {
      id: "laptop",
      name: "Tambrel Loft 13",
      kind: "New",
      price: "$999",
      details: [
        { price: "$999", kind: "new", from: "Thimblemart", url: "https://example.com", date: "December 22, 2026" },
        { price: "$560 to $690", kind: "used", from: "52 listings on Rummagely", url: "https://example.com", date: "December 20, 2026" },
      ],
      others: [
        { name: "Tambrel Loft 15", kind: "New", price: "$1599" },
        { name: "Quorlet Leaf 13", kind: "New", price: "$1099" },
        { name: "Huxabee Fold 14", kind: "New", price: "$899" },
      ],
      shape: shape(-60, 1160, 0, 1163, 430, 1212, 453, 1238, 446, 1264, 240, 1620, -60, 1620),
    },
  ];
})();
