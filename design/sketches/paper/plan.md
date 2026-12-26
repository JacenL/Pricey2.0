# Pricey, pencil and paper, the sleek one

## The idea
A designer's notebook has two things in it: good paper and one sharp pencil. So everything the app says is written on paper, and on the camera picture the pencil only draws. That is one rule for the whole app, and it is also why every word can be read on any picture.

There is **one tag, and it is the same one the whole time**.
- On the first visit it hangs in front of you. You tear off its stub.
- The torn stub is the only control from then on. It lies at the bottom, under your thumb, and says what you can do.
- The tag itself hangs from whatever you tapped, with the torn edge still showing. It is far or near, front or back. No panel ever comes in.

## Lean: sleek
The paper, the string and the light do the work. They are worked out for real, in a small shader: thin paper with fibres, a die-cut edge, a punched hole, two-ply twine, graphite that shines a little while the tag swings through the light and never at rest. The rest is left empty.

## Colour
The first theme, Snow:
| Name | Hex | Use |
| --- | --- | --- |
| Paper | `#F3F6FA` | The tag |
| Graphite | `#1B1F27` | What the pencil writes |
| Cobalt | `#1F4C9E` | The blue pencil: one underline, words you can tap. Also the dyed stub |
| Sky wall | `#B9CADD` | The wall on the first visit |
| White | `#FFFFFF` | Outlines on the picture, one ply of the twine |

Night is black paper, white pencil and grey twine. Kraft is brown wrapping paper with dark brown and deep blue pencil. All colours of all themes stand in `themes.js`, and nothing else in there changes the look.

## Type
- **Klee One** (SIL Open Font License), 400 and 600, for all words. It is the neat pencil handwriting of Japanese schoolbooks: exact, but clearly from a hand. Cut down to the letters we need.
- **The numbers of prices** are drawn for this app, one stroke each, so the pencil can really write them. They are as wide as the tag allows, in full strokes.
- Words are left aligned, as people write. The face sits in the middle, under the hole, and so do the few words on the stub and on the small tags.

## Layout
```
 first visit     looking         price           details
 |      |       | (picture) |   |  (thing)  |   | (thing)   |
 |  /o\ |       |  ~~~~     |   |     |     |   |   |       |
 | | .. |       | (    )    |   |   /-o-\   |   | /-o-----\ |
 | |Tap |       |  ~~~~     |   |  | . . |  |   | |name   | |
 | |a...|       |           |   |  |$79  |  |   | |$79 new| |
 | |vvvv|       |           |   |  |_____|  |   | |$40 us.| |
 | |stub|       |           |   |  |vvvvv|  |   | |Not ri.| |
 |  ooo |       | [stub   ] |   | [stub  ]  |   | [stub]ooo |
```
`ooo` is the bunch: three small tags on strings that hang from behind the big one. Tap one and you have changed the paper. They swing when the big one swings.

## The one bold moment
Tap. The outline is plucked like a string and pulls tight, the tag drops out of it and swings, and the pencil writes the price first, before the name. All other marks come after it: name, one confident underline, "New".

## Checked against the usual machine-made looks
| Usual look | First idea | Now |
| --- | --- | --- |
| Cream paper, clay accent | Off-white paper is the cream look in another tint | Cold white paper on a blue wall. The warm theme is brown wrapping paper with blue pencil, not cream |
| Near-black with one bright accent | Night with an electric blue | Night has no accent at all. Black, greys, white pencil |
| Hairlines and newspaper columns | Ruled notebook lines on the paper | No lines. One measuring line, only where there is something to measure |
| Kit of rounded cards, grey shadows | A strip of glass at the bottom for the hint | The torn stub. The shadow of the tag follows its bend, and is darker where the paper is close |
| Capitals above titles, dots between facts, arrows | "NEW" as a label | "New", written after the price |
| Everything fades and slides up | Words fading in | Words are written, left to right. Things have weight |
| A handwriting font on a normal app | Font numbers for the price | The price is strokes, and there are no buttons that are not paper |

## Made up
All names, makers (Pellowick, Tambrel, Quorlet, Huxabee), shops (Thimblemart, Rummagely), prices, dates and counts are invented. Links go to example.com. The things in the photo are real products, and the names on the tag are not theirs.

## What I looked at critically, and what I changed
I looked at pictures of every moment at 402 x 874, in all three themes and on both photos.

| What was wrong in the first version | What it is now |
| --- | --- |
| The price looked like stitched leather, because the shine followed the paper fibres | Real pencil: three passes with more pressure in the middle, and grain where the paper has a dip |
| The outlines looked like a white marker | Thinner, with grain and changing pressure, and the ends run past each other |
| Words at the lower right went grey from the shine | The shine exists only while the tag moves |
| Going through the hole, the words of the tag were gone | The stub and the tag shared one drawing. The words now stay whole and fly past |
| While the tag turned edge-on, the strings of the small tags ended in the air | They all run up to the same knot, as a bunch does |
| The small tags tilted against their swing | They follow their string |
| The corners of small shadows stuck out | Each side fades by itself, so the corners round off |
| "Details" and the storage sizes were too close to tap safely | "Details" moved up beside the reason, and every target has its own 44 points |
| A gap was left when the range became one price | The underline is drawn there |
| Changing the paper by keyboard threw you back to the first button | You stay on the small tag you chose |
| Turned over, the tag swung so far on that the details were gone again at 0.3 s | The air holds a fast sheet: the details can be read from 0.2 s on |
| The first swing was so wide that the price was hard to read | It swings less, and the price is easy to read 0.5 s after the tap |

## Measured
- **One frame while the tag swings**: about 3 ms, 95 of 100 frames under 3.9 ms. This counts the script and the wait for the graphics chip, in a WebKit browser on this Mac, 402 x 800 at two pixels a point. In the last three runs from first visit to "Not right?", no frame went over 8 ms. In four runs before those there was one, 9.0 ms, while the page was still loading. It has not been measured on an iPhone.
- **At rest** nothing is drawn. The tag blinks now and then and sleeps again. While you look around, the picture moves a little, as in a hand.
- **Contrast**, from the pixels of the finished pictures, all themes, both photos: the lowest is 5.2 to 1 (blue words on Kraft). The small names on the bunch are 8 to 1 or better.
- **The price** "$79" is 230 x 102 points. In "object" it is 194 x 99.
- **Fonts**: 24 KB together.

## Good to know
- Drag a corner, push the tag up, or sweep it sideways to turn it over. Tearing the stub works with a pull or a tap. Everything a drag does, a tap does too.
- Mouse: one price. Laptop: not sure first, then a range that narrows. Chair: new and used prices on the back. A tap on nothing asks you to move closer.
- `index.html?photo=bright` shows the other photo. `?calm` acts as if "reduce motion" is on. `?cost` measures the frames.
- `index.html#price@0.5` stops half a second after the tap, for pictures. Others: `#hello`, `#looking`, `#checking`, `#range`, `#narrowed`, `#details`, `#wrong`, `#thanks`, `#lifted`, `#turning`. Add `?theme=night` or `?theme=kraft`.

## Not perfect
- On a very narrow phone (320 points) "Keep looking" touches the first small tag on the details, and the small print is small.
- It needs WebGL 2. Without it there is only a line that says so.
- The outlines are drawn by hand for these two photos. In the app they would come from the model that finds the things.
- I have not tried it on an iPhone or with VoiceOver itself. The buttons, names and spoken lines are there, and the keyboard has been tried.
