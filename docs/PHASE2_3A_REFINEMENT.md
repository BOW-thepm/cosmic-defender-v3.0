# Phase 2.3a refinement round: Titan, Zeus, Viper, Wraith

All work is local on `feature/cosmic-defender-upgrade`. Nothing was pushed or deployed, and `main` was not touched.

The only source file changed is `src/render/meshes/ships.js`, and only the Titan, Zeus, Viper and Wraith builders in it. Nothing else changed:
- Seraph, Phantom and Nova.
- The kit helpers, liveries and ship data.
- Enemies and bosses, weapons and handling.
- Environments and gameplay code.

"Before" means the approved Phase 2.3a ships (`d246e31`). "After" means this round (`bd1b1f5`).

## What changed

**Titan (heavy assault).** The hammerhead outline and the four cannons stay. The gun deck is now tied into the body:
- A sloped glacis plate rises from the bow over the deck to the dorsal armour.
- Shoulder buttresses run from the deck's trailing edge back onto the flared body.
- Each cannon sits in an armoured mantlet with a sleeve and a muzzle brake, so the barrels come out of the structure rather than sitting on top of it.
- Armour is layered:
  - a dark skirt under the deck and a lighter plate on top of it;
  - a top layer on the dorsal plate;
  - stepped flank armour;
  - a plate over the engine block.

**Zeus (carrier and command).** The long, narrow carrier silhouette is unchanged. The changes:
- **Island:** now tiered, with:
  - a base block;
  - a glazed band;
  - an upper deck;
  - an overhanging bridge wing that projects over the flight deck;
  - a mast with a crossbar and a canted radar;
  - a second mast with a beacon.
- **Flight deck:** a dashed runway line, threshold bars at both ends, two elevator panels and edge lights.
- **Bow:** a launch bay.
- **Stern:** an engine block that joins the three nozzles to the hull and the outriggers.

**Viper (interceptor).** The fast, raked fighter shape stays. The changes:
- **Nose:** a chined needle with a pitot.
- **Wing:** a cranked double delta, steep inboard and shallower outboard, with a notched trailing edge. This also opens the notch between nose and wing, so it reads less like Phantom's solid delta.
- **Nacelles:** square intakes at the mouths.
- **Tail:** small tailplanes behind the wing, either side of the nozzles. The tall raked fin is kept.

**Wraith (stealth).** The whole airframe was redrawn:
- **Body:** a low, faceted chined body (a diamond in cross-section) blended into a narrow centre plate.
- **Wings:** sharply forward-swept outer panels with a sawtooth trailing edge and anhedral (they droop), plus blades hanging down and outward from the tips.
- **Removed:** the tail fins and the belly blade.
- **Engines:** the main engine is buried at the back of a dorsal intake hump, and the two small engines sit beside the body in the trailing-edge notches.
- **Canopy:** flush and faceted.
- **Lights:** violet lines on the leading edges and chines.

From the side, Wraith is now a thin sliver with blades hanging below. Viper has a tall fin above. From the front, Wraith is an inverted gull, while Viper is flat with its tips turned up.

## Before and after captures (real game renders)

All images are in `docs/phase2_3a/refinement/`. Each one was captured from the running game at the two commits, using the same seeds, inputs and turntable frames.

| File | What it shows |
|---|---|
| `1-four-ships-six-angles.jpg` | Each ship from six angles: three-quarter front, three-quarter rear, top, side, front, and the Classic gameplay pose, before row over after row |
| `2a-titan-turntable.jpg`, `2b-zeus-turntable.jpg` | Hangar turntable at 1°, 60°, 120°, 180°, 240°, 300° |
| `2c-viper-wraith-hangar.jpg` | Hangar side-on from both sides, plus the gallery angle |
| `3a-classic-desktop.jpg`, `3b-classic-desktop-zoom.jpg`, `3c-classic-phone.jpg` | Classic gameplay camera, desktop and phone |
| `4-menu-desktop.jpg` | Main menu showcase (reduced-motion pose) |
| `5a-silhouettes-before.jpg`, `5b-silhouettes-after.jpg` | The silhouette masks the vessels test compares (seven ships × six views) |

## Geometry measurements

"Posed" values are the model under the Classic pose sweep: pitch −.32…−.24, bank ±.36.

**Limits:**
- |x| ≤ 1.71
- |y| ≤ 1.24
- z between −1.56 and 1.44
- shield shell ≤ 1.02
- 1,200 triangles

| Ship | Triangles | Posed \|x\| | Posed \|y\| | Posed z | Shield | Hangar fill |
|---|---|---|---|---|---|---|
| Viper | 624 → 804 | 1.684 → 1.684 | 1.129 → 1.129 | −1.321…1.225 → −1.478…1.302 | .997 → .997 | .865 → .865 |
| Wraith | 508 → 584 | 1.679 → 1.682 | .877 → 1.151 | −1.367…1.439 → −1.401…1.206 | .749 → .932 | .727 → .758 |
| Titan | 804 → 1,172 | 1.57 → 1.57 | .869 → .916 | −1.486…1.324 → −1.505…1.324 | .935 → .995 | .785 → .789 |
| Zeus | 512 → 792 | 1.287 → 1.287 | .982 → 1.001 | −1.526…1.423 → −1.526…1.423 | .894 → .870 | .701 → .701 |

All four ships still use four draw objects (hull, glass, glow, flares) and the same engine counts (2, 3, 4 and 3).

## Silhouette separation

The score is the overlap (IoU) between two ships' masks: lower means the ships are more distinct. Each cell shows pre-2.3a → 2.3a → refinement.

| Pair | Top | Side | Front | Front ¾ | Rear ¾ | Game |
|---|---|---|---|---|---|---|
| Viper–Wraith | .47 → .47 → **.39** | .73 → .56 → **.33** | .63 → .47 → **.38** | .50 → .58 → **.37** | .49 → .48 → **.41** | .58 → .56 → **.55** |
| Titan–Zeus | .66 → .49 → **.50** | .80 → .68 → **.66** | .70 → .45 → **.44** | .71 → .59 → **.59** | .73 → .60 → **.58** | .73 → .50 → **.49** |

Every pair of the seven ships stays at or below .75 in all six views. The largest overlap is Viper–Phantom front at .714, which this round did not cause (it was .698).

Phantom–Wraith is now .51 in the gameplay view (it was .45) and .52 side-on (it was .50), and lower in the other four views. That is still well apart, and the test's "markedly more alike" rule (+.10 and over .70) is not triggered.

## Test results

The regression was run on the final local code, one Vite dev server at a time.

| Suite | Result |
|---|---|
| Unit (`npm test`) | pass |
| Classic determinism (T38) | 12/12 missions identical to the pre-2.2 baseline |
| QA (`npm run qa`, includes HUD and responsive viewports) | 65/65 |
| Restore | 7/7 |
| Offline | 6/6 |
| Edges and corners (T28a–d, viewport and HUD clearance) | 28/28, 28/28, 56/56, 56/56 |
| Visual (T37) | 5/5 |
| Vessels (V1–V7, including hangar, menu and thumbnail framing and enemy geometry) | 13/13 |
| Sortie (including the S10 reduced-motion check) | 34/34 |
| Phone | 46/46 (the T35b timing flake from the last round did not recur) |

## Known limitations

- **Titan–Zeus top-view overlap is .499 against the .50 target.** It passes, but with no margin. The overlap comes from the shoulder buttresses, which overlap Zeus's hull width. The buttresses were shortened once for this, and the Zeus stern plates that overlapped Titan's rear were removed. Shrinking them further would undo the deck-to-body integration that was asked for.
- **Titan is at 1,172 triangles, close to the 1,200 ceiling.** The sleeves are boxes rather than cylinders to stay under it. Any later Titan detail needs to remove something first.
- **Wraith's tip blades look like landing legs in a pure side view in the hangar.** They read correctly from the gameplay camera and in three-quarter views. Its posed height grew from .877 to 1.151, which is within the 1.24 limit, and its shield-shell value from .749 to .932.
- **Viper's pitot brings its posed nose to −1.478, within the −1.56 limit.** It is very thin, so at gameplay distance it is mostly invisible.
- **Zeus's island detail (glazed band, crossbar, radar) is small at gameplay distance.** It reads in the hangar and menu. Its overall height is unchanged because the mast stays inside the shield shell.
- **On screen, Wraith's projected box moved by up to 41 px in some Classic corners, mostly because it is now lower and flatter.** The corner check (V2) still finds no ship reaching further towards the screen edges or onto more HUD than before 2.3a. The largest growth towards the screen centre is 27 px, which is harmless.
- **The Viper–Wraith gameplay-camera overlap barely moved (.56 → .55).** The other five views improved a lot. From above and behind at gameplay distance, both ships are dark, swept and two-engined. They are told apart mainly by Wraith's forward sweep and violet lights rather than by outline.
