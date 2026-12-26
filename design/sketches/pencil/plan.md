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
- The price in "price arrives" is written in about 0.4 s. Someone who taps very often may want it faster.

## Round 2: more life (T-023)
The owner chose this look and asked for more artistic detail, "more informal and chill". So: the same wall, tag, words and colours, as if somebody relaxed had sat here one more evening with the same pencil. All of it is drawn in code, in `doodles.js`, and written by the same pencil as everything else.

### What was added, and where
| Where | What |
| --- | --- |
| First visit, the wall | Things people point a phone at: a sneaker, a mug, a key, headphones, a potted plant. Which ones, where and which way round differs on every visit. They look for a place beside the outlines |
| First visit, behind the tag | A finished game of noughts and crosses, and a first try at a mug, crossed out and half rubbed out. Whoever pulls the tag aside finds them |
| First visit, the tag | A small car on a road under "For passengers, not for drivers." It rolls when the tag tilts, and when it is tapped |
| Walls, in each theme's own way | Snow: snowflakes, clouds. Coal: stars, a moon, the Plough. Kraft: sprigs, flowers, postmarks. They are rubbed out and drawn anew when the colour changes |
| Colour tags | The ones not in use carry a small drawing: snowflakes, a moon, a parcel. The one in use has the face, as before |
| "Taking a closer look" | While you wait, the pencil draws something, another thing each time |
| Price | When the pencil is done, it leaves one small doodle beside "Details" |
| Under a stopped picture | One thing on the wall below the string, and a few small marks beside the tag |
| Details, the back of the tag | The ring of a mug and two drops |
| "Thank you." | A paper plane with its loop |
| Outlines on the picture | Part of the way the pencil goes over the line once more, lightly |

**It answers.** Tap a drawing on the wall: the key swings, the others hop and wobble. The tag looks at it and is pleased. Its eyes follow the car.

### Held sideways
The tag is cut wider and shorter (380 by 320 instead of 300 by 388) and hangs at full height on the right. The stopped picture is a print on the left, torn on two sides. At 852 by 393 the tag is 1.08 times its drawn size and at 667 by 375 it is 1.03, against 0.94 upright. So the small print is 16 to 18 points, where it was 8 to 9. In details the colour tags hang from the upper edge, because there is no room below. The edges with the camera island are kept free. Turning the phone in the middle of something keeps your place.

Small upright screens gained too: at 320 by 568 the tag takes more of the screen, and touch areas never get smaller than 44 points, however small the paper is.

### Left out on purpose
- **Anything on the live picture.** There is nothing there but the outlines, the string and the tag. When nothing is found it also stays as it was: a circle, a shake of the head, and the hint.
- **A crossed-out price.** It would look like a discount.
- **Arrows.** They would seem to say something.
- **Tape, a paper clip and a loose thread.** The string and the torn edge already hold everything, and one more material would be one too many.
- **Drawings below the string in details.** The colour tags hang there, so the drawing is rubbed out first.
- **Movement of its own.** The drawings only move when touched. With less motion switched on they do not move at all.

### What I looked at critically, and what I changed
1. **Sideways, "Keep looking" lay on the item.** The picture may now be lifted off its lower edge there too.
2. **Things below the string could not be tapped sideways.** Now they can.
3. **Drawings ran across the outlines and each other.** They now look for a free place. On a small wall a line may still touch one.
4. **The mug ring looked like a soap bubble.** It is now only a rim, broken and uneven.
5. **A mug peeked out from behind the colour tags.** See above.
6. **At 320 wide the strip covered the first colour tag.** Both are a little smaller there.
7. **The Plough was a smudge when small.** Small places get a plain star.

### How it was checked
In the owner's Yab browser on this Mac, from a small local server, with pretend touches and clicks. Nobody has tried it on a phone.
- **All flows** at 402 by 874, 320 by 568, 320 by 693, 375 by 667, 667 by 375, 852 by 393 and 568 by 320, including both other colours, a version, "Not right?" and "None of these". Turning sideways and back in four moments. Less motion.
- **Pictures looked at** in Snow, Coal and Kraft, upright and sideways, also with pretend edges for a camera island. Most were on the bright photo, a few on the dark one.
- **Contrast**, measured in pictures of three upright and three sideways pages in all three themes, on the bright photo. The lowest was 5.0 to 1: "Details" on the curled corner, sideways in Kraft.
- **One frame** at 804 by 1748: 0.7 to 1.0 ms in the middle, 1.5 ms or less in 95 of 100. The slowest was 6.5 ms, the one in which a new wall is laid out. The drawings are laid out once and then only moved. It sleeps when all is still.

### Memory
A page with four copies grew to 2.3 GB and the owner's browser stopped it. What `memory.js` counts from inside the page, one copy at a time:

| 402 by 874, three pixels per point. In MB | Before T-023 | T-023 as first delivered | Now |
| --- | --- | --- | --- |
| Textures, buffers, canvases and the screen: looking | 50.7 | 51.3 | 47.3 |
| After 1 round of changes, upright | 54.9 | 55.5 | 47.2 |
| After 5 rounds, upright | 71.6 | 68.7 | 47.2 |
| After 1 round, sideways | 48.8 | 60.4 | 49.3 |
| After 5 rounds, sideways | 67.8 | 85.5 | 49.3 |
| Textures made but never deleted, per round | 4 | 4, sideways 6 | 0 |
| The photo as one layer at its laid-out size (worked out) | 162.2 | 162.2 | 18.0 |

A round is a tap, the details, another colour, a turn and back, and "Keep looking". The screen itself is 37.9 of every number: two pictures, and one for depth and stencil. Over 30 seconds of waiting, in seven moments, upright and sideways, nothing was made and nothing grew.

**What was wrong**
1. **The photo was far larger than it was shown.** It was laid out 2600 points wide and then made smaller. A browser that paints such a layer at its laid-out size needs 162 MB for it on a phone and 72 MB on this Mac, and the closer look has a second one. The four copies made only about 60 MB of textures, buffers and canvases together and then stood still, so this was taken for the likely cause of the 2.3 GB. The lead then found that the script takes a large part: see below.
2. **Pages written ahead of a tap were forgotten, not deleted.** This was there before T-023. Sideways more things are in view, so it was worse.
3. **Every page of words left a canvas behind** until the browser collected it.
4. Smaller: a circle for every missed tap was kept, and each resize made the screen anew even when nothing had changed.

**Now** the photo is laid out so that one pixel of the file is one pixel of the screen, and the second one only exists during the closer look. Whatever is made for a page, a wall or a drawing is deleted with it, canvases are emptied as soon as they are used, and a page that closes gives everything back at once.

### The script's own memory
The lead saw about 300 MB more in `performance.memory` for every load, in the look before T-023 as well. The script holds only 2 to 3 MB of that. The rest was rubbish: small things made and thrown away at once, which stay until the browser cleans up. In a browser with much open that can take long, and four pages at once add up.

What the script makes, in MB, counted by the profiler of the same engine (V8, in Node, on a stand-in page) and checked against its clean-up log:

| Until the first second is over | Before T-023 | After round 2 | Now |
| --- | --- | --- | --- |
| The plain address, 402 by 874 | 77 | 118 | 37 |
| The plain address, 874 by 402 | 79 | 123 | 37 |
| `details@3,kraft`, 402 by 874 | 154 | 205 | 51 |
| `look@1.5,snow`, 402 by 874 | 110 | 156 | 41 |
| `first@5,snow`, 667 by 375 | 107 | 154 | 32 |
| `details,kraft`, 667 by 375 | 159 | 189 | 55 |

In the browser at three pixels per point, weighed after a clean-up: the script held 1.7 MB after the start and 2.3 after five rounds, and now 2.1 and 2.3, sideways 2.0 and 3.3. The first full picture came after 75 to 92 ms (five starts) and now after 66 to 101, in the middle 79 and 70. `details@3` went from 123 to 96.

An address with `@` makes most, because it works out up to ten seconds of movement in one go. The 300 MB could not be seen in the browser tab used here: there the browser cleaned up at once, and a load added 3 to 25 MB before and after.

**What made it**
1. The paper grain called five small functions for each of its 262,144 pixels. It is now laid layer by layer, and comes out the same to the last number.
2. Finding a clear place for each drawing on the wall went through every point of every outline 25 times and made a list each time. Now outlines that are far away are skipped, and points are only counted.
3. Every line became several lists of points, one after another. Now all lines are laid out on one bench of plain numbers that is kept.
4. The string, the line and the tags move in 240 steps a second, and each step made lists and pairs. Now it makes almost none.

The drawing is the same: all the numbers sent to the graphics chip were compared with those of round 2 in eight cases, upright and sideways. The only one that differs is the circle that cuts the magnifier out of the dark, which is now sent as a circle and a size.

To check again, add `memory` to the address: `index.html#memory`, or `index.html#price@3,coal,memory`.

## Looking at one moment
Add it to the address: `index.html#price@0.5,coal,dark` is the price half a second after the tap, in Coal, on the dark photo. The moments are `first`, `tear`, `look`, `price`, `closer`, `range`, `narrow`, `details`, `fix`, `thanks` and `dress` (a change of colour). `calm` stands for less motion. A moment without a time shows it after 3 seconds. Without a moment, `index.html#dark` is the whole sketch on the dark photo.
