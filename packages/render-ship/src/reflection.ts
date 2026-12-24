/**
 * The sea as a face mirrors it, until the ocean's shading can hand over its own colour: the share of light the
 * water's face reflects seen square on, and the share of the light falling on the sea that comes back up out of it.
 */
export interface SeaMirror {
  readonly reflectance: number
  readonly upwelling: number
}

/**
 * WGSL for what a face reflects: the Sun's own reflection off its facets, and its surroundings mirrored in it. One
 * text for every shader that shades a finish, so a wire's steel is the steel of the fitting beside it. It reads `PI`,
 * `sky_radiance` and `sun_and_sky_irradiance` from the scene's lighting.
 */
export const reflectionWgsl = (sea: SeaMirror): string => /* wgsl */ `
const SEA_REFLECTANCE: f32 = ${sea.reflectance.toFixed(4)};
const SEA_UPWELLING: f32 = ${sea.upwelling.toFixed(4)};

// The microfacet reflection of Walter et al. 2007 with the GGX distribution, in the form of Heitz 2014 with the
// height-correlated masking term. \`width\` is the distribution's, the roughness squared.
fn ggx_distribution(n_h: f32, width: f32) -> f32 {
  let w2 = width * width;
  let d = n_h * n_h * (w2 - 1.0) + 1.0;
  return w2 / (PI * d * d);
}

// The masking and shadowing of the facets, already over the 4 (n.l)(n.v) of the reflection's denominator.
fn ggx_visibility(n_v: f32, n_l: f32, width: f32) -> f32 {
  let w2 = width * width;
  let towards_light = n_v * sqrt(n_l * n_l * (1.0 - w2) + w2);
  let towards_eye = n_l * sqrt(n_v * n_v * (1.0 - w2) + w2);
  return 0.5 / max(towards_light + towards_eye, 1e-6);
}

// Schlick 1994.
fn fresnel(square_on: vec3f, cosine: f32) -> vec3f {
  return square_on + (1.0 - square_on) * pow(1.0 - cosine, 5.0);
}

// The share of its surroundings a rough face reflects toward the eye, the reflection summed over the facets: the fit
// of Karis 2014, "Physically Based Shading on Mobile", whose constants are the fit's own.
fn reflected_share(square_on: vec3f, roughness: f32, n_v: f32) -> vec3f {
  let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
  let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
  let r = roughness * c0 + c1;
  let a004 = min(r.x * r.x, exp2(-9.28 * n_v)) * r.x + r.y;
  let scale_bias = vec2f(-1.04, 1.04) * a004 + r.zw;
  return square_on * scale_bias.x + scale_bias.y;
}

// What a face mirrors from \`direction\`: the sky above the horizon and the sea below it. A rough face mirrors a wide
// patch, which is taken as a blend from the sky's radiance on that one line to its mean over the half of the sky about
// it. The sea is the sky mirrored in flat water by Fresnel's share, and the light that comes back up out of the water.
fn surroundings(world: vec3f, direction: vec3f, roughness: f32) -> vec3f {
  let up = vec3f(direction.xy, abs(direction.z));
  let line = sky_radiance(world, up).radiance;
  let mean = sun_and_sky_irradiance(world, up).sky / PI;
  let sky = mix(line, mean, roughness);
  let overhead = sun_and_sky_irradiance(world, vec3f(0.0, 0.0, 1.0));
  let water = fresnel(vec3f(SEA_REFLECTANCE), up.z) * sky + SEA_UPWELLING * (overhead.sun + overhead.sky) / PI;
  // The horizon is blended over the patch a rough face mirrors, so no line shows across a matt side.
  return mix(water, sky, smoothstep(-1.0, 1.0, direction.z / max(roughness, 1e-3)));
}
`
