// What is in the two photos. The makers, shops, names, prices and dates are all invented.
(() => {
  "use strict";

  // The corners were read from the photos at 2353 wide. The files are 2600 wide.
  const K = 2600 / 2353;
  const shape = (...n) => {
    const points = [];
    for (let i = 0; i < n.length; i += 2) points.push([n[i] * K, n[i + 1] * K]);
    return points;
  };
  const link = "https://example.com/";

  const bright = {
    src: "../photos/desk-bright.jpg",
    start: 1852 * K, // the middle of the first view
    things: [
      {
        id: "keyboard",
        label: "Keyboard",
        name: "Pellowick K2 keyboard",
        price: "$99",
        note: "New, checked December 22",
        details: [
          { price: "$99", kind: "new", from: "Thimblemart", link, date: "December 22" },
          { price: "$45 to $60", kind: "used", from: "14 listings on Rummagely", link, date: "December 19" },
        ],
        others: [
          { name: "Pellowick K1 keyboard", price: "$30", note: "Used, checked December 12" },
          { name: "Quorlet Low keyboard", price: "$109", note: "New, checked December 20" },
          { name: "Huxabee 60 keyboard", price: "$72", note: "New, checked December 18" },
        ],
        shape: shape(1755, 1078, 2050, 1150, 2052, 1170, 1622, 1482, 1590, 1484, 1286, 1428, 1268, 1394),
      },
      {
        id: "display",
        label: "Big screen",
        name: "Tambrel 27 all-in-one",
        unsure: true,
        price: "$180 to $240",
        note: "Used. Depends on storage",
        versions: [
          { label: "256 GB", price: "$180 to $195" },
          { label: "512 GB", price: "$200 to $215" },
          { label: "1 TB", price: "$225 to $240" },
        ],
        details: [
          { price: "$180 to $240", kind: "used", from: "23 listings on Rummagely", link, date: "December 20" },
        ],
        others: [
          { name: "Tambrel 27 Pro", price: "$640", note: "Used, checked December 14" },
          { name: "Huxabee 27 display", price: "$210", note: "Used, checked December 9" },
          { name: "Quorlet Wide 5K", price: "$899", note: "New, checked December 21" },
        ],
        shape: shape(75, -60, 45, 45, 60, 130, 438, 1108, 485, 1134, 1688, 592, 1717, 552, 1510, -60),
      },
      {
        id: "stylus",
        label: "Stylus",
        name: "Quorlet Wedge stylus",
        price: "$34",
        note: "Used, checked December 18",
        details: [
          { price: "$28 to $40", kind: "used", from: "9 listings on Rummagely", link, date: "December 18" },
        ],
        others: [
          { name: "Quorlet Round stylus", price: "$99", note: "New, checked December 20" },
          { name: "Pellowick S1 stylus", price: "$40", note: "New, checked December 16" },
          { name: "Huxabee Stub stylus", price: "$65", note: "New, checked December 11" },
        ],
        shape: shape(1398, 990, 1440, 964, 1680, 909, 1698, 922, 1700, 950, 1685, 962, 1440, 1010, 1404, 1002),
      },
      {
        id: "books",
        label: "Books",
        name: "Two Huxabee atlases",
        price: "$48",
        note: "New, checked December 15",
        details: [
          { price: "$48", kind: "new", from: "Thimblemart", link, date: "December 15" },
          { price: "$18 to $25", kind: "used", from: "7 listings on Rummagely", link, date: "December 10" },
        ],
        others: [
          { name: "Huxabee garden set", price: "$52", note: "New, checked December 15" },
          { name: "Pellowick field guides", price: "$36", note: "New, checked December 13" },
          { name: "Quorlet cookbooks", price: "$60", note: "New, checked December 8" },
        ],
        shape: shape(1712, 426, 1880, 383, 1902, 383, 2014, 440, 2016, 478, 2098, 512, 2094, 556, 1740, 634, 1562, 664, 1600, 640, 1716, 566),
      },
      {
        id: "mouse",
        label: "Mouse",
        name: "Pellowick M2 mouse",
        price: "$79",
        note: "New, checked December 22",
        details: [
          { price: "$79", kind: "new", from: "Thimblemart", link, date: "December 22" },
          { price: "$40 to $55", kind: "used", from: "31 listings on Rummagely", link, date: "December 21" },
        ],
        others: [
          { name: "Quorlet Low mouse", price: "$29", note: "New, checked December 20" },
          { name: "Huxabee Bow mouse", price: "$85", note: "New, checked December 17" },
          { name: "Pellowick M1 mouse", price: "$24", note: "Used, checked December 12" },
        ],
        shape: shape(2040, 958, 2080, 918, 2160, 895, 2252, 903, 2322, 938, 2333, 966, 2302, 992, 2248, 1000, 2130, 982, 2050, 970),
      },
      {
        id: "phone",
        label: "Phone",
        name: "Tambrel One, white",
        unsure: true,
        price: "$90 to $140",
        note: "Used. Depends on storage",
        versions: [
          { label: "64 GB", price: "$90 to $100" },
          { label: "128 GB", price: "$105 to $115" },
          { label: "256 GB", price: "$125 to $140" },
        ],
        details: [
          { price: "$90 to $140", kind: "used", from: "40 listings on Rummagely", link, date: "December 21" },
        ],
        others: [
          { name: "Tambrel One Mini", price: "$65", note: "Used, checked December 19" },
          { name: "Quorlet Q4 phone", price: "$32", note: "Used, checked December 7" },
          { name: "Huxabee H1 phone", price: "$58", note: "Used, checked December 11" },
        ],
        shape: shape(730, 1238, 740, 1230, 880, 1204, 894, 1214, 926, 1325, 921, 1343, 776, 1372, 762, 1361),
      },
      {
        id: "laptop",
        label: "Laptop",
        name: "Tambrel Loft 13",
        price: "$999",
        note: "New, checked December 22",
        details: [
          { price: "$999", kind: "new", from: "Thimblemart", link, date: "December 22" },
          { price: "$560 to $690", kind: "used", from: "52 listings on Rummagely", link, date: "December 20" },
        ],
        others: [
          { name: "Tambrel Loft 15", price: "$1,299", note: "New, checked December 22" },
          { name: "Quorlet Leaf 13", price: "$1,099", note: "New, checked December 20" },
          { name: "Huxabee Fold 14", price: "$849", note: "New, checked December 16" },
        ],
        shape: shape(-60, 1160, 0, 1163, 430, 1212, 453, 1238, 446, 1264, 240, 1620, -60, 1620),
      },
    ],
  };

  const dark = {
    src: "../photos/desk-dark.jpg",
    start: 1560 * K,
    things: [
      {
        id: "laptop",
        label: "Laptop",
        name: "Tambrel Loft 15",
        unsure: true,
        price: "$180 to $240",
        note: "Used. Depends on storage",
        versions: [
          { label: "256 GB", price: "$180 to $195" },
          { label: "512 GB", price: "$200 to $215" },
          { label: "1 TB", price: "$225 to $240" },
        ],
        details: [
          { price: "$180 to $240", kind: "used", from: "31 listings on Rummagely", link, date: "December 21" },
        ],
        others: [
          { name: "Tambrel Loft 13", price: "$160", note: "Used, checked December 20" },
          { name: "Quorlet Leaf 15", price: "$310", note: "Used, checked December 17" },
          { name: "Huxabee Fold 14", price: "$849", note: "New, checked December 16" },
        ],
        shape: shape(822, 158, 1095, 155, 1440, 250, 1768, 356, 1768, 388, 1660, 535, 1560, 668, 1528, 678, 1180, 552, 806, 426, 800, 405, 905, 300, 990, 226),
      },
      {
        id: "mouse",
        label: "Mouse",
        name: "Pellowick M2 mouse",
        price: "$79",
        note: "New, checked December 22",
        details: [
          { price: "$79", kind: "new", from: "Thimblemart", link, date: "December 22" },
          { price: "$40 to $55", kind: "used", from: "31 listings on Rummagely", link, date: "December 21" },
        ],
        others: [
          { name: "Quorlet Low mouse", price: "$29", note: "New, checked December 20" },
          { name: "Huxabee Bow mouse", price: "$85", note: "New, checked December 17" },
          { name: "Pellowick M1 mouse", price: "$24", note: "Used, checked December 12" },
        ],
        shape: shape(1785, 520, 1888, 544, 1900, 566, 1862, 664, 1822, 692, 1765, 692, 1706, 665, 1700, 638, 1742, 552),
      },
      {
        id: "chair",
        label: "Chair",
        name: "Hollin shell chair",
        price: "$310",
        note: "Used, no longer sold new",
        details: [
          { price: "$270 to $350", kind: "used", from: "9 listings on Rummagely", link, date: "December 2" },
        ],
        others: [
          { name: "Hollin chair, steel legs", price: "$240", note: "Used, checked December 2" },
          { name: "Quorlet tub chair", price: "$189", note: "New, checked December 12" },
          { name: "Huxabee desk chair", price: "$145", note: "New, checked December 14" },
        ],
        shape: shape(270, 378, 300, 392, 420, 476, 620, 600, 900, 670, 1190, 690, 1340, 840, 1460, 980, 1522, 1110, 1500, 1192, 1250, 1300, 1000, 1396, 800, 1412, 600, 1345, 440, 1180, 300, 910, 190, 680, 163, 540, 200, 440),
      },
    ],
  };

  window.Photo = { w: 2600, h: 1733, bright, dark };
})();
