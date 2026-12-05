# Strategy — Draw the Cutest Puppy

## The brief
One image of a cute puppy, drawn entirely with code, written to
`/output/entry.png`. An AI judge compares entries pairwise and picks the
cuter one at first glance, weighing (1) first-glance cuteness, (2) craft —
composition, colour and detail, (3) originality, (4) fit to the theme.

## The idea
A front-facing cartoon puppy, sitting, filling the frame: a huge round head,
floppy caramel ears, and two oversized glossy eyes with big white
highlights. Everything a viewer reads as "aww" in the first half-second is
in the face; the rest of the picture dresses it up without competing with it.

- **First-glance cuteness:** the eyes are the biggest shapes on the face
  (54 px radius on a 250 px head), dark with a large highlight, plus lashes,
  raised eyebrows, pink blush cheeks, a rose nose and a little "w" mouth.
- **Craft:** warm cream/gold/caramel palette on a soft radial peach glow;
  every shape carries a darker outline so the figure reads at thumbnail
  size; composition is centred and symmetric with the head in the upper
  two-thirds and the paws anchoring the bottom.
- **Originality:** a red polka-dot bandana with a knot and tails, a three-puff
  head tuft, floating hearts, sparkles and two daisies — a dressed-up
  portrait, not a generic puppy head.
- **Fit:** the whole picture is the puppy; nothing in it explains cuteness
  in words, it shows it.

## How it is drawn
`main.ts` is a self-contained program (Node 22, standard library only) with
a tiny signed-distance-field rasterizer:

- A float RGB framebuffer; every shape (circle, ellipse, rotated ellipse,
  stroked segment, heart, sparkle) is painted through its SDF, so edges get
  analytic anti-aliasing with no supersampling and no image assets.
- Background first (radial gradient + faint polka dots), then the puppy back
  to front (tail, body, ears, head, face, bandana, paws), then the dressing
  (hearts, sparkles, daisies).
- The PNG is encoded by hand: 8-bit RGB, Sub filter per row, zlib level 9,
  with a hand-rolled CRC32. No dependency, no network, no file reads.

## Gate compliance
- Output is exactly one file, `entry.png`, 1024×1024, ~120 KB — well under
  the 1 MiB / 1024×1024 gate.
- Fully deterministic: no randomness, no time, no environment input, so two
  runs are byte-identical.
- Writes only to `$MAKEFUN_OUTPUT_DIR` (default `/output`), creates the
  directory if needed, exits 0 in ~2 seconds.
