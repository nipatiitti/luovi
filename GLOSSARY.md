# Luovi

A physics-first sailing engine: a deterministic CPU simulation of ships, sea, wind and rigging, with a WebGPU visual layer that only upsamples what the simulation decided.

## Language

**Ship**:
Any simulated vessel, from a dinghy to a full-rigged ship. The word the contracts use.
_Avoid_: Boat, vessel, yacht (as a generic term)

**Hull**:
The wetted structure of a ship that the hydrodynamic force modules act on. Not the whole ship and not the rigid body.
_Avoid_: Boat, body

**Scenario**:
A start state for the simulation: ships and their definitions, positions and velocities, sea state, wind, bathymetry and time. Carries no expected outcome.
_Avoid_: Test, setup, case

**Benchmark**:
A scenario paired with a numeric target and tolerance, run headless to prove a behaviour claim.
_Avoid_: Test, validation target, validation test

**Performance polar**:
A ship's steady speed as a function of true wind angle and true wind speed.
_Avoid_: Polar (bare), VPP curve

**Gate**:
The comparison of one measured number with a benchmark's target and tolerance that decides pass or fail. A number a benchmark reports without comparing is logged, not gated.
_Avoid_: Assertion, check (bare), threshold

**Sail polar**:
A sail class's pressure coefficient as a function of local angle of attack across the full ±180°, which the first sail plan put on every cloth triangle. Retired by ADR 0015: a sail is strips of cloth in one vortex lattice.
_Avoid_: Polar (bare), Cp curve, aero curve

**Ship definition**:
The static, self-contained description of one ship that the simulation loads, baked from its authored source: the hull's stations and blades with its wave drag table and deck height, the rig as a base and sail sets, mass items, load conditions, tunings, the controls of the hull and its load, and the provenance record, every empirical number cited or flagged as an estimate (ADR 0016).
_Avoid_: Ship model, boat definition, ship spec

**Solid**:
One closed section stack of the hull, such as the canoe solid, the keel solid or the cockpit void, as the first baked form had it. Retired by ADR 0016: a hull is its stations and blades.
_Avoid_: Body, hull body, mesh, part

**Station**:
One transverse section of a hull as its definition holds it: a body x and the half outline from the keel on the centreplane to the top of the side, in the drawing's frame. A hull is its stations, bow first, and its blades.
_Avoid_: Frame, section (for the stored outline), slice (a slice is water)

**Blade**:
A thin body on the centreplane below the canoe body, such as a fin keel, a skeg or a rudder: a lower edge, a greatest half thickness and, on one that turns, a hinge. The helm is a pivot control on a blade.
_Avoid_: Appendage (as a type), foil, lifting surface

**Baked**:
Derived ship data that the bake tool produces from authored sources and that is committed, such as a hull's stations and its wave drag table. The simulation reads nothing else.
_Avoid_: Compiled, lofted, generated

**Authored source**:
The hand-typed record of what a drawing, certificate or tuning guide prints, point by point with provenance, that the bake reads. The simulation never reads it.
_Avoid_: Raw data, input file, model data, offsets (for the whole)

**Provenance record**:
The part of a baked ship definition that says how it was produced: the loft rules, the bake tool version, the hash of the authored input, the source ids and the bake check values.
_Avoid_: Metadata, build info, manifest

**Bake check**:
A comparison the bake makes between a figure it lofted and the printed figure that figure must reproduce, within an authored tolerance. A miss fails the bake; it is not a benchmark.
_Avoid_: Validation, sanity check, test

**Lifting surface**:
A planform the side-force model acted on: a fin, a rudder, or the submerged hull itself for an integral keel. Retired by ADR 0014: the section law acts on the hull's stations and its blades.
_Avoid_: Foil, appendage (as a synonym), wing

**Rig node**:
A named attach point in a ship's rig namespace: a fixed point on the hull or a spar, a point a spar carries rigidly off its axis (a backstay crane), or a sail corner that moves with the cloth. Lines run between rig nodes.
_Avoid_: Attach point, anchor, vertex

**Dressing**:
The look of a ship above her hull shell, which only a renderer reads: deck, cabin, cockpit and trim as parts painted in finishes, the fittings that stand on them and on her rig, her wires and her ropes. Authored from her plans, expanded to triangles at load, never baked and never in the simulation (ADR 0017).
_Avoid_: Decoration, model, props

**Sail set**:
A named part of a ship's rig that bending on a sail adds to the base rig, such as a jib with its sheets and cars or a spinnaker with its pole, guy and sheet. A scenario's ship instance names the sail sets bent on; a set not bent on is not aboard.
_Avoid_: Sail plan, sail configuration, wardrobe

**Control**:
A named endpoint of a ship that an input can set, by a dotted id unique across the ship: a blade's pivot angle, a running line's length, a slide node's fraction or a mass item's place between two positions, each with a range, a rest value and a cited rate. Line and slide controls are declared in the rig part they act in. Controls never describe a sailing state.
_Avoid_: Input (for the endpoint itself), command, actuator

**Mass item**:
One thing aboard with its mass, its centre and its inertia about that centre, cited, such as the keel, the corrector lead or the crew. No mass item repeats a part the rig carries.
_Avoid_: Weight item, mass entry, component

**Load condition**:
A named set of a ship's mass items, such as the weighed boat or the boat sailing with her crew. Its rigid body is those items and the base rig's spars fixed to the hull, less the share of a bending spar that swings with its tip, which the rig carries. A scenario names one.
_Avoid_: Loading, trim (bare), displacement condition

**Tuning**:
A named set of fixed line lengths and rig control rest values for a ship, such as a tuning guide's light-air or heavy-air settings. A scenario names one. A guide's gauge readings, which set shroud tensions, have nothing to act on until the rig carries shrouds.
_Avoid_: Rig setup, preset, trim (bare)

**Golden vector**:
A reference input and output pair from the oracle build of the deterministic math that the port must reproduce bit for bit.
_Avoid_: Test vector, fixture, reference value

**State hash**:
The integer digest of a state buffer after a run, used to prove that two engines produced the same simulation.
_Avoid_: Checksum, fingerprint, snapshot

**Environment query**:
The batched interface the simulation reads water, wind and depth through: points and a tick in, values out. The CPU implementation is authoritative; the GPU one is for looks.
_Avoid_: Sampler, ocean API, world query

**Wave component**:
One travelling cosine of the band: a wave vector, a frequency, an amplitude and a phase.
_Avoid_: Gerstner wave, bin, term

**Band**:
The authoritative part of the sea, every wave longer than the cut, held as wave components. Hulls feel it and the renderer draws it.
_Avoid_: Low band, CPU sea, swell (as a generic term)

**Tail**:
The visual part of the sea, every wave shorter than the cut, drawn by the renderer and felt by nothing.
_Avoid_: FFT sea, detail, high band

**Equilibrium range**:
The part of a wind sea's spectrum above its peak where energy falls as the fourth power of frequency, as measured, instead of the fifth. It sets how much energy the metre-scale waves carry.
_Avoid_: Rear face, saturation range, spectral tail (the tail is the sea above the cut)

**Cut wavenumber**:
The single wavenumber that separates band from tail. One value per scenario, shared by both.
_Avoid_: Split, cutoff, k_s (in prose)

**Sea description**:
The static sea data the simulation hands the renderer: the wave components, the cut wavenumber, the effective choppiness and the tail's initial spectrum.
_Avoid_: Ocean state, spectrum (for the whole), wave data

**Rest hydrostatics**:
The canoe body's upright hydrostatics at a load condition's static equilibrium, computed once at load, that a resistance regression read. Retired by ADR 0014 with the regression; what a load floats at is its rest attitude.
_Avoid_: Regression inputs, static hydrostatics, design hydrostatics

**Rest attitude**:
The sinkage, heel and trim at which a load condition floats at rest in still water with the weight its rig carries on it, solved at load from its mass properties and the hull law's section tables. A scenario's ship starts from it.
_Avoid_: Flotation (bare), design flotation (that is the design load's, solved by the bake), static equilibrium (for the attitude)

**Design flotation**:
The upright flotation of a ship's design load (a load condition, the sail sets whose rig weight floats with it, and the water's density, which the hull block names), the rest attitude of that load solved by the bake with the hull law's own rest solve: the waterline's height at body x 0 and its trim. The wave drag table is computed there and records it, and the provenance's design figures are taken there. The hull law reads its trim as the attitude the stations were drawn to float at; a scenario's ship floats at its own rest attitude instead.
_Avoid_: Design waterline (a drawing's drawn line, which the design load need not float at), rest attitude (that is the hull law's solve at load), static waterline

**Stall weight**:
A lifting surface's share of its attached-flow lift, one below its stall onset angle and zero past its stall end angle, on the local inflow angle. Retired by ADR 0014: a blade's attachment is the section law's own state.
_Avoid_: Blend weight, VLM weight, lift fraction

**Appendage polar**:
A lifting surface's normal-force coefficient over the full 0 to 90 degrees of local inflow angle, indexed by effective aspect ratio, carrying the separated range that attached-flow lift cannot. Retired by ADR 0014: the section law gives a blade its separated range.
_Avoid_: Plate law, bluff-plate coefficient, stall polar

**Carry-over**:
The continuation of a fin's lattice through the canoe body up to the waterline, so the hull carried the fin's root circulation. Retired by ADR 0014 with the lattice.
_Avoid_: Hull lattice (for a fin keel), extended keel, hull lift

**Heel bin**:
One heel angle at which a ship's lattice was built and solved at load; a tick blended the two neighbouring bins. Retired by ADR 0014 with the lattice.
_Avoid_: Heel step, heel sample, roll bin

**Basis solution**:
The strip forces of a lattice for one unit kinematic input, precomputed at load, so a tick's force was a weighted sum of basis solutions instead of a solve. Retired by ADR 0014 with the lattice.
_Avoid_: Mode, influence vector, unit response

**Coarse cloth**:
The authoritative sail mesh the simulation integrates, a handful of nodes per sail, whose corners are rig nodes. Everything a sail does to the ship comes from it.
_Avoid_: Sail mesh, cloth sim, physics cloth

**Strip**:
One piece of a sail's cloth from edge to edge between two heights, the unit the sail flow and the section law work on. A sail is a stack of strips from foot to head (ADR 0015).
_Avoid_: Panel, element, triangle

**Attachment number**:
A strip's state from 1, flow attached, to 0, let go, lagging behind the value its incidence asks for. It fades the strip's lift into the plate law.
_Avoid_: Stall flag, separation factor

**Fill**:
A strip's state from -1 to 1: the share of its cut camber the cloth holds, negative with the wind on the other face. Zero is cloth that lifts and shakes.
_Avoid_: Luff state, inflation, backed flag

**Fine cloth**:
The visual sail surface the renderer upsamples from the coarse cloth. It touches nothing in the simulation.
_Avoid_: Render cloth, detail cloth, high-res sail

**Running line**:
A line whose length a control sets, such as a sheet, brace, halyard or guy, running from a rig node through its blocks to its belay. One line is one constraint over its whole path, slack allowed, never pushing.
_Avoid_: Rope, sheet (as a generic term), rope chain

**Standing rigging**:
A pretensioned line between two rig nodes that a tuning sets and no control moves, such as a shroud, stay or runner. It holds a spar and never pushes.
_Avoid_: Wire, stay (as a generic term), fixed rigging

**Spar**:
A mast, yard, boom, gaff or pole that rig nodes sit on. Rigid unless its bending is a sailing effect, as a yacht mast's is.
_Avoid_: Stick, beam, rod

**Substep**:
One of the equal solver steps a tick is divided into for the rig; the count is a scenario setting.
_Avoid_: Iteration, inner step, sub-tick

**Pressure relief**:
The free-surface correction that removed the side force a rigid-wall image over-predicts near the waterline, applied per strip by depth and chord. Retired by ADR 0014 with the lattice.
_Avoid_: Free-surface factor, image correction, waterline loss

**State buffer**:
The flat array of doubles that is a simulation's complete integrator state at one tick: a header, then every ship's controls (target and current), the hull law's state and the rig's state (ADR 0016). Resuming from it and the effective scenario continues the simulation identically.
_Avoid_: State vector, world state, sim state

**Derived buffer**:
The flat array the simulation fills each tick with what it computed from state and never feeds back, such as the hull's readout, the rig's loads, line tensions, rig node positions, strip corners, spar lines and strip sections. Renderers and benchmarks read it; nothing resumes from it.
_Avoid_: Telemetry, debug buffer, outputs

**Input**:
A control target or an environment edit stamped with the tick it was applied at. The recorded sequence of inputs replayed over a scenario reproduces a simulation.
_Avoid_: Command, event, action, message

**Snapshot**:
The effective scenario, the tick and the state buffer together: everything needed to resume a simulation mid-run.
_Avoid_: Save, checkpoint, dump

**Effective scenario**:
The scenario as it stands after every environment edit applied so far. A fresh run starts from the authored scenario; a resumed run starts from the effective one.
_Avoid_: Live scenario, current settings, world parameters

**Particle**:
A rig node that moves relative to the hull and is not a cloth node, such as a spar end, a bending spar's tip or a block in a running line. Fixed hull nodes are definition data, never state.
_Avoid_: Point mass, vertex, free node

**Driver**:
The part of a benchmark that produces inputs during a run, such as a rudder controller holding a wind angle or a search over sheet lengths. It lives in tooling and is deterministic, so a run with a driver replays the same on every engine.
_Avoid_: Autopilot, controller (for the whole), optimiser

**Load report**:
What the simulation computed about a ship once at load and exposes for reading: the definition hash, the load condition's mass properties, the weight the rig carries for her sail sets, the hull law's rest attitude and its waterline, and the provenance's bake checks and the figures the bake computed. Benchmarks and tools read it; nothing feeds back from it.
_Avoid_: Debug output, load log, diagnostics

**Recording**:
An authored scenario and its input stream in one file. Replaying a recording reproduces the run it came from.
_Avoid_: Replay file, log, session

**Reference sea**:
One of the four named Baltic sea states, archipelago, sailing day, gulf and storm, each tied to a measured case, that ocean benchmarks and cost figures are stated on.
_Avoid_: Test sea, sea preset, sample sea

**Steady-state window**:
The span of ticks over which a benchmark averages a measurement after the run has settled. A window whose halves disagree is unsettled and its gate fails.
_Avoid_: Averaging period, sample window, measurement interval

**Host**:
The code that owns the simulation Worker, the shared slots and the input channel on behalf of a tool or game. It paces the simulation and never computes a force.
_Avoid_: Runtime, engine loop, bridge, glue

**Slot**:
One tick's state buffer and derived buffer side by side in the shared array. The simulation writes one slot while the renderer reads the other.
_Avoid_: Frame, page, back buffer

**Cascade**:
One FFT tile of the tail that holds the wavenumbers of one annulus, from a sixth of its tile length down to a sixth of the next cascade's. Cascades partition the tail; nothing is counted twice.
_Avoid_: Band (for a cascade), layer, octave, FFT level

**Ring**:
One level of the camera-centred clipmap mesh the sea is drawn on, at twice the spacing of the ring inside it, snapped to its own world grid.
_Avoid_: LOD level, tier, shell

**Render setting**:
A parameter of a renderer that changes the picture and nothing the simulation computes, such as a cascade tile or a ring count. It never enters a scenario or a state hash.
_Avoid_: Quality setting, graphics option, config

**Crest band**:
A band of wavelengths under two octaves wide whose steepness and slope the renderer keeps as fields, from which it reads the local wave's steepness and where a point stands on its wave. Each tail cascade holds two, and the band counts as one.
_Avoid_: Breaking band, octave band, foam layer

**Breaker**:
One breaking wave as an event with a life: it starts where a crest passes the onset steepness, rides that crest, spreads along it, and ends after a fixed share of the wave's period.
_Avoid_: Roller, whitecap event, breaking wave particle

**Front**:
The foam of a breaker that is breaking now, from just behind the crest down its forward face, standing above the unbroken surface.
_Avoid_: Roller, active whitecap, stage A foam, crest foam

**Onset steepness**:
The local steepness of the linear wave field from which a crest starts to break; one value for every sea and every crest band.
_Avoid_: Breaking limit, foam threshold, magic number

**Breaker field**:
The camera-centred buffers in which breakers run on the water: per texel the breaker riding the crest over it now, and the bubble plume and foam earlier fronts and hull contact left there, decaying at the rate of the breaker that made them. Several levels, each coarser and wider than the last, carry it into the distance.
_Avoid_: Foam buffer, foam map, whitecap texture, turbulence buffer

**Breaking threshold**:
The value of the surface Jacobian below which a point counted as a whitecap before breakers replaced the Jacobian foam. The sea description still carries it, and nothing draws from it.
_Avoid_: Foam threshold, epsilon, magic number

**Breaking cutoff**:
The phase speeds across which breakers stop entraining air: a breaker slower than the first leaves no foam, one faster than the second a full whitecap's.
_Avoid_: Foam cutoff, whitecap filter

**Whitecap coverage**:
The fraction of a pixel's footprint that is whitecap: fronts and foam where the breaker field holds them, and the expected cover of the crest bands it does not hold there.
_Avoid_: Far-field coverage, whitecap fraction, foam percentage
