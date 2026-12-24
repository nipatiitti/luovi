# A ship is lit by the Sun through shadows as wide as its disc, by the sky she sees, by her own surfaces and by her sails

A white cockpit in the shade of a sail is not blue. Lit by the whole sky and nothing else it was, because the sky was the only light a shaded point had. Three things were missing, and each is now found from what the renderer already holds, without a pass over the picture and without a setting that stands in for physics.

**The sky a point sees** (`packages/render-ship/src/skylight.ts`). When a ship is loaded the GPU looks at her fixed surfaces from 128 directions spread evenly over the sphere, draws her depth from each, and asks every vertex whether it is the nearest thing along that direction. A vertex thus knows the share of the sky it sees past her hull, deck and cabin, the share of what it sees that those surfaces fill, and where the middle of them lies. The mesh is refined first so that no edge is longer than 0.1 m. The same is asked of a grid of points 0.1 m apart through the box of her fixed surfaces, each facing up, which is how a rope lying in her cockpit comes by the light of the place it lies in.

**Her own surfaces.** Where they stand between a point and the sky they light it instead, with her fixed surfaces' mean colour. They are taken to be lit as a convex body's faces are on the mean, by a quarter of the Sun's irradiance square on (Cauchy) and half the sky, and to have the Sun only where the middle of them stands in sunlit air by her shadow map: a shaded wall is lit by the sunlit seat it faces, and a well in a sail's shadow by nothing of the Sun's. Her sails light them as they light a face at that middle turned back toward the point, so a seat under the mainsail gives the wall beside it the sail's light.

**Her sails.** Each sail lights her as the flat outline of its four corners, a matt sheet sunlit on one face and glowing on the other with the share of light the cloth lets through, by Lambert's formula for the light of a polygon. It is found at each vertex of her and at each fragment of a rope, from the corners the rig's derived buffer gives each frame.

**Shadow edges** (`packages/render-ship/src/shadow.ts`). The edge of a shadow is as wide as the Sun's disc is seen from it past whatever casts it (Fernando 2005, percentage-closer soft shadows). What stands nearer than the gap at which that width is a texel and a half, most of a deck's fittings, casts an edge of that least width by a plain test over the texels round the point. What stands further off is looked for at the texels round the point and on a ring at the widest edge's rim, turned from pixel to pixel, and tested alone over the width its gap gives. The two are kept apart so that a tiller does not take the sail's soft edge. The shadow map is 4096 texels a side.

**Exposure** (`packages/render-scene/src/exposure.ts`). The exposure is metered each frame off the light, on a white card lit by the Sun and sky, and the host sets a compensation in stops; the tool opens at one stop over the meter. This replaces ADR 0012's fixed exposure, whose deferred auto exposure it is.

Decided by the owner on 2026-12-25, as "shade and edges" and then the fixes the design lead's close pictures asked for, in the session that dressed the H-boat ([#68](https://github.com/nipatiitti/luovi/issues/68)).

## Considered options

- Ambient occlusion over the picture: darkens corners by a tuned strength and knows nothing of what colour the blocker gives back, which is the fault that was to be cured.
- Lighting the blocking surfaces as the point itself is lit: a shaded wall then gets nothing from the sunlit seat opposite. Built first, and seen to leave such walls navy.
- Lighting them as sunlit on the mean everywhere: shade came out nearly as bright as the Sun. Built first of all.
- Lookups turned at every pixel for close casters too: a rope's shadow on the deck was found at one pixel and missed at the next, as dots. Lookups that stand still for far casters: a wire's faint shadow came out as dashes.

## Consequences

- Cost, approximate, from headless GPU timings on the development machine: the skylight adds nothing measurable to a frame; soft edges add about 0.2 to 0.5 ms to a ship's pass when she fills the picture; the larger map adds about 0.15 ms to the shadow pass and takes 64 MB of GPU memory for each ship that has a map, four at most. The bake's time at load is not measured.
- Only her fixed surfaces block the sky and take part: fittings, spars, sails and ropes shade a point from the Sun but not from the sky, and a sail is taken as wholly sunlit with nothing between it and the point.
- The frame of the bake is the body's, so the sky stands over her deck however she heels.
- A ship's shadow on the sea and her reflection in it are not part of this.
