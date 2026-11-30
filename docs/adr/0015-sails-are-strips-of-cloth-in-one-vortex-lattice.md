# Sails are strips of cloth between two edges, loaded by one vortex lattice and one section law

**Status: proposed.** Written and built in the sail physics session ([#55](https://github.com/nipatiitti/luovi/issues/55)) and waiting for the owner's acceptance. Until then ADR 0008 keeps its "under review" note.

Every sail of every ship is the same thing: cloth between two edges, cut into strips from foot to head. Each strip carries one horseshoe vortex, all the strips of all the sails are solved together as one lattice once per tick, and one section law turns the flow each strip meets into a force on its four corners. The rig the corners hang on (spars, lines, sliding cars, a bending mast) is solved with the cloth by the small-steps XPBD of ADR 0008. Nothing in the code names a sail type, a tack or a point of sailing: luffing, backing, stalling, heaving to, a square sail caught aback and one sail blanketing another all come out of the same arithmetic on both faces and both edges of the cloth. This supersedes the per-triangle sail polars of the aero chapter and amends ADR 0008, whose solver it keeps.

## The model

**Contract** (`packages/core/src/contracts/rig.ts`). A rig is rig nodes, spars, lines, sails and controls. A node is fixed to the hull, free, at a fraction along a spar, or sliding between two nodes on a control. A spar is rigid between two nodes; it may pivot on a node (a yard on its truss) or bend as a beam above a support (a mast above its hounds). A line pulls along its path and never pushes; its length is fixed (standing rigging, shorter than its span for pretension) or a control (running rigging). A sail names four corner nodes and two edges, each either sliding on a spar or hanging free on its own tape or rope, and gives the cloth's girth at heights from foot to head, with optional roach beyond the second edge. A Bermudan main, a jib, a gaff sail, a spinnaker and a square sail differ only in which nodes their corners are and which edges are free.

**Flow** (`packages/sim-rig/src/lattice.ts`, `step.ts`). One horseshoe per strip, bound on the quarter chord from whichever edge the flow meets first, control point at three quarters, legs trailing along the relative wind, mirrored in the deck plane. The lattice is solved in the flow the strip would meet riding rigidly on the hull (wind less hull motion); the cloth's own motion meets the section law directly each substep. Induced drag, the jib's lift on the main and the main's header on the jib are the lattice. A stalled strip sheds a widening wake (Jensen 1983) that takes wind from strips behind it, which is blanketing.

**Section law** (`packages/sim-rig/src/section.ts`, `step.ts`). Thin-aerofoil lift on the strip's own camber, scaled by the measured share a thin sharp-edged section carries, with the leading-edge suction a sharp edge cannot hold taken out along the chord; a separated-plate normal force (Hoerner); and two lagged states per strip. The attachment number fades lift into the plate law past the stall angle. The fill is how much of its cut camber the cloth holds: below the ideal angle of entry the luff lifts and the belly empties, and with the wind on the other face it fills the other way. The camber itself is the arc of the cloth's girth over the distance between its edges, so pulling the edges apart (outhaul, mast bend, sheet) flattens the sail. Every empirical number is a cited value in `packages/data/src/shared/sailAero.ts`.

**Structure** (`packages/sim-rig/src/model.ts`, `step.ts`). Free nodes, free spar ends and the points of free edges are particles; every other node is a weighted sum of hull points and particles, so a force on a boom's middle, a sheet through a car and a luff on a bent mast are the same arithmetic. Cloth's mass and the air that moves with it are lumped on the edges. Chordwise cloth tension reaches the sail's corners, where sheets and yards feel it. Constraints are projected once per substep with multipliers reset (ADR 0008); a bending spar is a tip particle on a spring whose stiffness is the beam's, which replaces ADR 0008's banded rod solve for the one bending mode a backstay uses.

**Coupling.** The stepper takes the hull's pose, velocity and turning rate for the tick and a wind sampler (the environment query at the strips), and returns the mean force and moment of the rig on the hull about the body origin, with the rig's own inertia already taken out. The rig state is particle positions and velocities plus two numbers per strip, in one buffer.

## What is validated, and how well

Judged by feel and order of magnitude (ADR 0010 status note). The gates run in `pnpm validate` under `rig.*`.

- Flat wing: lift slope 0.98 of thin-aerofoil theory in two dimensions and 0.96 of Helmbold's formula at aspect ratio 6. A 10% cambered section peaks at a lift coefficient of 1.63 at 12 to 14 degrees (Marchaj measured 1.75 at 13) and drags 1.24 square to the wind (Hoerner 1.2).
- H-boat main and jib, hull held still, 8 m/s apparent at 32 degrees: 490 N of drive and 1310 N of side force, steady to a thousandth. Backstay on bends the masthead 0.1 m aft, flattens the upper main and takes 22% off the heeling moment; traveller to leeward takes 25% off. The other tack is the exact mirror. A hull moving through the air and a hull standing in the same relative wind agree to 0.02%, and a rolling rig is damped.
- H-boat coupled to the ADR 0014 reference hull model in a scratch run (not in the repo; the model lives on the archive branch), close-hauled at 45 degrees true, 210 kg of crew on the rail, sheets fixed: heel 2, 17, 24 and 30 degrees at 4, 6, 8 and 10 m/s of true wind, 5.6 knots from 6 m/s up; at 9 m/s the backstay takes heel from 27 to 24 degrees and helm from 6.7 to 4.1, the traveller from 27 to 24 and 6.7 to 5.0, each a little faster; at 11 m/s the boat is unmanageable at full trim and sails at 28 degrees with backstay on and traveller down; at 12 m/s she cannot be held even so. That is ticket #55's pass mark: under about 25 degrees to 8 or 9 m/s, 12 m/s barely holdable.
- Square sail on a yard: drive coefficient 0.88 running, the same force reversed when caught aback, drive of 1250 N braced up with the wind 60 degrees off the bow, aback again when the wind draws to 30 degrees.
- Cost on the session's cloud machine, one thread: 0.74 ms per tick for the H-boat at 8 strips per sail and 16 substeps, about 4% of a 60 Hz tick. The lattice is a dense solve, cubic in the number of strips; a full-rigged ship of 30 sails is not measured yet.

## Considered options

- Per-triangle sail polars on the cloth (aero chapter): no sail interaction, no induced drag, and stall and luffing as table shapes instead of states. The unified physics session's stand-in table could not be flattened, twisted or feathered and heeled the H-boat 37 degrees at 8 m/s.
- Free vortex shedding from the luff on the coarse lattice: killed in the unified session (dead-run drag twice too high).
- Resolved flapping cloth: killed in the unified session for cost. Here slack cloth is a strip with no fill and a flag's drag, and the shaking is the fill and the edges moving, not resolved waves.
- A directly solved tension structure for the rig: not needed. With the air's added mass on the cloth, the leading-edge suction removed and the lattice solved in the hull's steady flow, XPBD at 16 substeps per tick is steady, and the results do not move between 16 and 64 substeps.

## Consequences

- `sim-rig` is this model. `sim-world` re-exports it and does not step a rig yet.
- The ship definition (#56) carries a rig block in this contract, the mirror height (the deck) on the hull's side, and the scenario's existing `clothGrid.rows` and `rigSubsteps`. The ship state carries the rig state buffer. The H-boat and square sail definitions under `packages/tool-validate/src/benchmarks/rigs/` are fixtures until tool-bake writes rigs.
- The aero and rigging chapters and ADR 0008's rod solve are to be brought in line once this is accepted.

## Open

- Jib car aft does not open the leech and reduce heel as the class wiki says; in the coupled run heel grew by a degree and a half.
- An over-eased jib on a reach flogs with force swings of several hundred newtons; whether that reads as "small movement with a big bang now and then" needs the owner's eye in the 3D sim.
- Sail drag upwind looks a little high: lift over drag near 5 for the H-boat's sails and spars at 32 degrees, where a rough estimate from rating-rule sail coefficients is nearer 6. Not checked against a measurement.
- Not modelled: the hounds giving way under forestay load (backstay tension does not yet tighten the forestay), cunningham and draft position, reefing, battens, cloth touching mast and shrouds, the spinnaker pole, and a wind gradient in the benchmarks.
- A square sail braced up with the wind dead ahead thrashes; a full-rigged ship's cost and the yards' interaction across masts are untested.
- The camber share and stall angles rest on three sail-section measurements read by eye (see `sailAero.ts`).
