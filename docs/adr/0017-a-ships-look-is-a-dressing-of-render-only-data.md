# A ship's look above her hull shell is a dressing: render-only data, authored from her plans and expanded at load

Everything a ship shows beyond her hull shell, her rig and her sails is her dressing: deck, cabin, cockpit and trim, the hardware that stands on them and on her rig, her standing wires with their terminals, and her ropes led through that hardware to where they are belayed, coiled or left lying. A dressing is data under `packages/data/src/ships/<id>/dressing/`, written from the ship's plans with a source for every figure, parsed by the versioned dressing contract in `core` and turned into triangles by `render-ship` when the ship is loaded. It is never baked and never reaches the simulation: no mass, force or state comes from a part, and `.dependency-cruiser.cjs` (`dressing-is-render-only`) fails the check if anything a simulation package or the bake imports can reach one.

**Contract** (`packages/core/src/contracts/dressing*.ts`, version 1). Parts are made by a closed set of operations (loft, sweep, extrude, revolve, opening) and painted in named finishes, which carry colour, roughness, reflectance and an optional pattern or grain; a region repaints part of a surface. Pads are places on those surfaces and on the rig, and fittings (blocks, cleats, winches, tracks, eyes) stand on pads and offer ports. A wire is standing rigging drawn between rig nodes with its terminals. A rope names a rig line or stands alone and is led through ports, with its purchases, its marks and how its tail ends. A spar's drawn section, an oval with its ends, is in the dressing too, because nothing but the picture reads it. `pnpm dressing:check` (`tool-validate`) parses every dressing against its ship and is part of `pnpm check`.

**Drawing** (`packages/render-ship/src/dressing/`, `routes.ts`, `ropes.ts`). Fixed parts join the hull's mesh once. Fittings, terminals and parts that turn (a tiller, a block that swivels to its load) are meshes in their own frames, placed each frame by a pose. Ropes are solved each frame on the CPU from the rig's derived buffer: a route is pulled taut through its ports, a tackle's parts run between its blocks, and what a control lets out goes to the tail, which lies where the dressing says. They are drawn as ribbons that stand for round rope, with the lay as relief. A solved rope is a picture: line tension, length and load stay the simulation's.

**The sea inside a hull** (`packages/render-ocean/src/dry.ts`). An open cockpit lies below the water's level when she heels, and the simulation's hull is closed, so the sea's surface is not drawn inside a hull's volume: a fragment is dropped where it lies within her half-breadth at that length and height, from a table of her sections the host hands the sea once.

Decided by the owner on 2026-12-24 on [#68](https://github.com/nipatiitti/luovi/issues/68), with the fifteen decisions listed there. For the H-boat: class plan A.2.1 with the winches on the coamings, the framed window, the tiller with its extension, a Harken size 8 winch, the five pen marks of the backstay, rope lengths kept honest, and tackles hidden below deck or inside the boom left undrawn.

## Considered options

- Models from a modelling tool, loaded as meshes: no figure in them can be traced to a plan, a rope cannot be led through a block that is only triangles, and a change to the hull or rig data leaves them standing where they were.
- The dressing as part of the ship definition and the bake: it would version with the contracts the simulation reads and re-bake on a change of paint, for data no model uses.
- Ropes drawn as the rig's lines alone, node to node: a sheet would end in mid-air at its block and no tail, coil or purchase could be shown.

## Consequences

- A ship without a dressing is drawn as before, her hull closed by a flat deck.
- The bake branches on no dressing and CI's nightly re-bake does not see one. A dressing that falls out of step with its ship (a pad on a rig node that was renamed) fails `pnpm dressing:check`.
- The rope solver runs on the CPU every frame for every dressed ship drawn; measured in Node at about 1.6 ms for the H-boat's 21 ropes, not yet profiled in the browser.
- Faithful to the plans came first for the H-boat: her traveller stands 0.53 m up and her backstay crane off the mast's axis (ADR 0015, status note of 2026-12-25), and the benchmarks pass with both.
- Not built: an interior. The companionway is shut and the windows are opaque until one exists.
