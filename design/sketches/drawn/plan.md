# Pricey, drawn

## The idea
One grease pencil, one paper tag, one photo. Nothing else is ever on the screen.

A grease pencil is what shopkeepers use to write a price on glass, and what photo editors use to circle the frame they want. That is this app: circle a thing in a picture, write what it costs. So every mark is made with that pencil: the outlines, the tag's face, the numbers, the buttons.

There are no screens or panels either. There is a tag, and it is near or far:

- **Very close**: the first visit. Its paper fills the screen and it talks to you.
- **Far**: looking. It backs off and peeks over the bottom edge, pencil behind its ear.
- **At arm's length**: the price. It jumps to the thing, tied on with string, and writes the number.
- **Close, turned over**: the details are on its back, as on a real tag.

## The tag
A small shopkeeper who loves this job and is quick at it. It watches the things in view, one after another. When you tap, it leaps, writes, looks up at you to see if you liked the number, and tucks the pencil away. When it is not sure it holds up a lens, and one eye goes huge. It never apologises and never jokes about the price.

## Colours
| Name | Value | Used for |
| --- | --- | --- |
| Ticket pink | `#F6B9C8` | The tag's paper. Cloakroom and raffle ticket pink |
| Rubbed pink | `#E58BA4` | Cheeks, the shaded edge of the paper |
| Bottle green | `#12332D` | The pencil on paper, and patches behind words on the photo |
| Wax white | `#FFFFFF` | The pencil on the photo, and string |
| Shop floor | `#0D211D` | Behind everything, when there is no photo |

Pink and bottle green because the photo is all warm wood and gold: the tag must look like something put there, not part of the desk. The pencil on paper and the pencil on the photo are the same strokes, in another colour.

## Type
- **Numbers of the price**: drawn by hand for this app, one pencil stroke each, so the tag can really write them.
- **Everything else**: Shantell Sans (SIL Open Font License), made from the handwriting of the artist Shantell Martin. It is lettering, but it stays easy to read when small. One family. Cut down to the letters we need.
- Sizes: 17 to 19 for reading, 25 for a name, 30 for the first screen. The price is 90 high, a range 46. Sentence case, left aligned, as people write. Only the price is centred on its tag.

## Layout
```
 very close        far               arm's length      turned over
 ___/ o \___       +------------+    +------------+    +------------+
/           \      | photo      |    | photo,     |    | photo      |
|  ( .  . )  |     |  ~~~~~     |    | frozen     |    |  __/o\__   |
|   Point me |     | (thing)    |    |   __/o\__  |    | /        \ |
|   at       |     |     ~~~~   |    |  | .. pic| |    | | name    ||
|   things   |     |    (thing) |    |  |  $99  | |    | | new used||
|            |     |            |    |  |_______| |    | | sources ||
| [scribble] |     | hint   /oo\|    | ~~(thing)~~|    | |Not right?|
+------------+     +------------+    +------------+    +------------+
```
Everything you tap to go on is in the lower half. The tag hangs below a thing that is high in the picture and stands above one that is low, so it never hides what you tapped.

## The one bold moment
Tap. The picture stops and dims, except for the thing. The outline pulls tight. The tag shoots up from the edge, and the pencil writes the number while the tag is still swinging on its string. The whole number is there 0.38 seconds after the tap. The swing, the underline and the look on its face come after, and never cover it.

## Checked against the usual machine-made looks
| Usual look | First idea | Now |
| --- | --- | --- |
| Cream paper, clay accent | Brown manila tag, red pencil | Ticket pink and bottle green |
| Near-black with one bright accent | White lines and one yellow | The photo is the ground. No accent colour |
| Kit of rounded cards, soft grey shadows | A sheet that slides up for details | The tag itself turns over. Its shadow is pencil hatching |
| Labels in capitals, dots between facts, arrows on buttons | "NEW" and "USED" labels | Whole sentences: "$99 new" |
| Everything fades and slides up | Details fading in line by line | One object that moves. Words are already on it |
| A handwriting font over a normal app | Shantell Sans on flat buttons | Buttons, numbers and lines are drawn strokes too |

## Made up
Everything on the tag is invented: the makers (Pellowick, Tambrel, Quorlet, Huxabee), the shops (Thimblemart, Rummagely), the products, prices, dates and counts. Nothing was looked up, and all links go to example.com. This repo is public, so no invented price stands next to a real shop or brand. The things in the photo are real products, and the names on the tag are not theirs.

## The photo
`desk-bright.jpg`: it has more things to tap, and it is the harder one for reading white lines. You can drag it, as if you moved the phone, to find the ones outside the frame.

## What I changed after looking at the first version
| What I saw | What I did |
| --- | --- |
| The outlines cut the corners off the display and the keyboard | The line now follows the sides and only rounds the corners |
| Ovals around options looked like the usual rounded buttons, four in a stack | A list is ticked, as on paper. Only short words are circled, with one loose turn of the pencil |
| The face was a cute sticker that could be in any app | It got eyebrows, a tongue that sticks out while it writes, and one huge eye behind the lens |
| With lowered eyebrows it looked angry when it wrote | One eyebrow up, one flat: concentrating |
| Buttons had a fuzzy, stamped edge | A few long strokes back and forth, as you would colour in a strip |
| Eyes and numbers had corners when large | Finer steps along every stroke |
| The dimmed photo turned grey and foggy | It gets darker and keeps its own colours |
| The string had a kink when the tag stood above a thing | It is pulled straight there, and hangs loose only when the tag hangs |
| On a computer with a low window, the bottom was cut off | The page is never higher than the window, and is laid out as on a shorter phone |
| Invented prices stood next to real brands and shops | The makers and shops are invented too |
| The touch area of the first button was above the button | Moved, and every button is now checked against the place where it is drawn |

## Not sure about
- The hint at the bottom covers a corner of the keyboard's outline.
- The tag stands above things that are low in the picture. A real tag would hang. It keeps the thing in view, so I chose that.
- How smoothly it runs on a real iPhone. The lead opened it in a browser on a Mac, where it ran at 120 frames a second.
