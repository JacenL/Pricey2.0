# Pricey, pencil and paper: the cozy one

## The idea
**Everything hangs on one string.** A length of baker's twine is strung across the bottom of the screen, where a thumb is. The tag dangles from it while you look around. The stub you tear off on the first visit lands on it and becomes the place for hints and for "Keep looking". The tags for the other colours are threaded on it. There is no bar, no panel and no button that is not a piece of paper on that string, and all of it swings.

**One pencil does all the marking.** It circles things, writes the price, underlines it, rings a choice, and rubs out what is no longer true. Nothing fades in or out: it is written or it is rubbed out.

**The tag is a friend because of how it hangs.** Two pencilled eyes and a short mouth. No limbs, no props. It leans, flutters, looks at your finger and watches its own price being written.

## Colours
All in `themes.js`. The first one is what a new visitor sees.

| Theme | Paper | Pencil | Second pencil | Wall |
| --- | --- | --- | --- | --- |
| Snow | `#FBFCFE` | `#17294A` blue-black | `#2257A8` blue | `#B9CEE6` |
| Coal | `#2A2C31` | `#F3F4F6` white | `#C9D3E0` pale grey | `#1A1C20` |
| Kraft | `#D6B68B` | `#1B273A` navy | `#17385F` blue | `#6F5540` |

The wall is what you see on the first visit, and again under a stopped picture.

The photo is warm wood, so blue and white look put there by someone. Kraft is the brown of a real parcel tag, with blue pencil on it, so it is warm without being pink.

## Type
- **The price** is drawn for this app: ten numbers, each made of the strokes a hand would make, so the pencil can really write them. Wide lead, full strokes, plain shapes.
- **Everything else is Klee One** (400 and 600, SIL Open Font License). Its letters were modelled on handwriting with a hard pencil, for Japanese schoolbooks. It looks written and reads like print. Klee is an upright hand, not a comic one, which is what "drawn" got wrong.
- Reading sizes 17 to 19, a name 21, the first line 31. Sentence case. Left aligned, as people write. Only the face sits in the middle, under the hole.

## Layout
```
 first visit        looking            price              details
+-----|------+   +------------+   +------------+   +------------+
| ~~ /o\ ~~  |   | photo      |   |  (thing)   |   |  (thing)   |
|  | ..   |  |   |   (thing)  |   |     |      |   |    /o\     |
|  | Point|  |   | (thing)    |   |    /o\     |   |  |name   | |
|  | at a |  |   |     (thing)|   |  | ..    | |   |  |$99 new| |
|  | thing|  |   |  (thing)   |   |  | name  | |   |  |$45 to | |
|  |------|  |   |            |   |  | $99   | |   |  |Not    | |
|  | stub |  |   |            |   |  |_______| |   |  | right?| |
|~~o~~o~~o~~~|   |~[hint]~~o~~|   |~[keep]~~~~~|   |~[keep]~o~o~o
+------------+   +------------+   +------------+   +------------+
```

## The one bold moment
Tap. The picture stops. The pencil runs round the thing from where your finger was. The tag is pulled off the line, swings up on its own string and hangs under the thing, and the price is being written while it still swings. Then the pencil underlines it, adds the small print and leaves. If the thing was low on the screen, the stopped picture is pulled up to make room. It turns out to be a print with a torn edge, lying on the wall. The tag looks at the number, and then at you.

Second to that: on the first visit there is only a wall with a few outlines drawn on it. Tear the stub off, and the wall is rubbed away with an eraser. The outlines stay, and the real things are inside them.

## Checked against the usual machine-made looks
| Usual look | First idea | Now |
| --- | --- | --- |
| Cream paper, serif, clay accent | Manila tag as the first theme | White and blue first. Kraft is a real brown, with blue pencil |
| Near-black with one bright accent | Coal with one yellow | Greys and white only |
| Rounded cards, soft grey shadows, washes of colour | A row of round colour swatches | Three small paper tags on the string. Cut corners, torn edge |
| Labels in capitals, dots between facts, arrows | "NEW" beside the price | Whole words: "New, checked December 22" |
| Everything fades and slides up | Details that fade in | Written, rubbed out, turned over or slid along the string |
| A handwriting font on a flat page | Klee One on flat colour | Fibres, light and pencil grain are the same material everywhere |

## Made up
All makers (Pellowick, Tambrel, Quorlet, Huxabee, Hollin), shops (Thimblemart, Rummagely), products, prices, dates and counts are invented. Links go to example.com. The things in the photos are real products, and the names on the tag are not theirs.

## What I looked at critically in my own first version, and what I changed
1. **The tag shot past its place.** Half a second after the tap it hung 130 points too high, covered the thing and then swung wildly. It is now led all the way and let go gently. It is in place after about 0.2 s and swings some 5 to 12 degrees, to a side and by an amount that differ each time.
2. **The numbers looked like watery marker.** Bands and dark crossings showed in every stroke. The grain is now so light that the price reads as one dark, plain shape.
3. **Low things ended up behind the tag.** The picture could not move up any further. Now it may leave its lower edge behind, and that became the print on the wall.
4. **The face slid across the name when the tag arrived.** It now gets to its place before the name is written.
5. **New words were written over old ones** on the strip and beside the price. The eraser now goes first.
6. **During the turn the knot hung through the hole.** The string is now reeled in by the hole, not by its own end.
7. **With less motion switched on, the range never came.** The page went to sleep while it was waiting. It now stays awake while something is due.
8. **When the stub was torn off, the string ran right across the words** and the face slid over them. A string that goes down now hangs behind the tag, and the face waits until the words are rubbed out.

## How it was checked
- **Contrast**, measured in pictures of all three themes on both photos. The lowest was 6.3 to 1 in Snow, 7.3 in Coal and 5.8 in Kraft. Every word stands on a tag, never on the photo.
- **One frame** (movement, drawing and waiting for the graphics chip) at 804 by 1748 on the owner's Mac: usually 1.2 ms while the tag swings and about 2 ms or less in 95 of 100 frames. The slowest single frame, out of 750, took 7.8 ms, and 8.1 ms in an earlier run: the first one of a closer look. It has not been measured on a phone.
- **When all is still**, drawing stops, about 5 seconds after the price. A blink wakes it for a moment. While you look around, the picture sways like a held phone, so it keeps drawing.
- **By script, with pretend touches and clicks**: tear by tap and by pull, a pull that is too short, a missed tap, a tap while the tag still flies, turning by tap, drag and flick, moving the picture, the range and its choices, "Not right?", the theme kept in memory, Escape, opening a thing from its button, and all of it with less motion.
- **Sizes** from 360 by 600 to 440 by 956, and opened straight from the folder.

## Still in doubt
- Nobody has held it in a hand yet. How heavy the tag feels under a real thumb, and VoiceOver itself, need a try on a phone.
- On a phone held sideways the tag gets too small to use. The sketch is made for upright.
- The price in "price arrives" is written in about 0.4 s. Someone who taps very often may want it faster.

## Looking at one moment
Add it to the address: `index.html#price@0.5,coal,dark` is the price half a second after the tap, in Coal, on the dark photo. The moments are `first`, `tear`, `look`, `price`, `closer`, `range`, `narrow`, `details`, `fix`, `thanks` and `dress` (a change of colour). `calm` stands for less motion. A moment without a time shows it after 3 seconds. Without a moment, `index.html#dark` is the whole sketch on the dark photo.
