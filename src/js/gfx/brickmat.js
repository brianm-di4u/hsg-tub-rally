// Brick-toy materials: per-pixel glossy plastic in place of the N64 Gouraud look. Same factory names and options
// as n64mat.js (worldMat, litMat, partMat), plus surface patterns drawn in the fragment shader so flat geometry
// reads as bricks without extra triangles:
//   studs   baseplate studs on upward faces (world xz grid), with bevel highlights, base occlusion and a cast shadow
//   tiles   smooth tiles with moulded seams (road plates, sidewalks); size in metres along the surface uv
//   bricks  running-bond brick courses on walls (u along the wall from uv, v = world height)
// and moulded edges (BEVEL) on every box face that carries aEdge (geom.js), on the tiers that can afford them.
// Lighting: hemisphere ambient (sky above, ground bounce below) + sun diffuse + Blinn-Phong specular + a Fresnel
// sky reflection, computed on squared (≈linear) colours and returned to gamma space, so highlights roll off like
// plastic. Optional sun shadow map (shadows.js) on the tiers that can afford it. Fog stays per vertex.
import { sharedUniforms } from './n64mat.js';

const T = () => window.THREE;

// Brick standard for the world and the crews, in metres (research/brick-style.md §1): the common 8 mm system
// (pitch 8, brick 9.6, plate 3.2, stud Ø 4.8 × 1.7) scaled 35×, so a 1.68 m crew figure is 5 bricks tall and a tub
// is 3 × 6 studs.
export const BRICK = { pitch: 0.28, brick: 0.336, plate: 0.112, studR: 0.084, studH: 0.06 };

// Toy-brick colour palette (gamma sRGB), named for this game. Values follow the commonly published solid brick
// colours so the world reads as one toy set.
export const PAL = {
  white: '#F4F4F4', lightGrey: '#A0A5A9', darkGrey: '#6C6E68', black: '#2B2E33',
  red: '#C91A09', darkRed: '#720E0F', orange: '#FE8A18', yellow: '#F2CD37', brightLightYellow: '#F8F184',
  tan: '#E4CD9E', darkTan: '#958A73', reddishBrown: '#82422A', brown: '#583927', nougat: '#D09168',
  green: '#4B9F4A', darkGreen: '#237841', brightGreen: '#58AB41', lime: '#BBE90B', sandGreen: '#A0BCAC', olive: '#9B9A5A',
  blue: '#0055BF', mediumBlue: '#5A93DB', darkBlue: '#0A3463', azure: '#36AEBF', lightAqua: '#ADC3C0', sandBlue: '#6074A1',
  pink: '#E4ADC8', magenta: '#923978', lavender: '#E1D5ED', purple: '#81007B',
  transClear: '#EEEEEE', transLightBlue: '#AEEFEC', transBlue: '#0020A0',
};

// nearest palette colour (RGB distance) for any '#rrggbb'
const PAL_RGB = Object.values(PAL).map((h) => [h, parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
export function snapPal(h) {
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  let best = h, bd = Infinity;
  for (const [k, R, G, B] of PAL_RGB) { const d = (r - R) ** 2 * 0.3 + (g - G) ** 2 * 0.59 + (b - B) ** 2 * 0.11; if (d < bd) { bd = d; best = k; } }
  return best;
}

const S = { hemiSky: null, hemiGround: null, horizon: null, shadow: null, shadowsDefault: false, lite: false, a2c: false, bevel: false };
// materials created after this receive sun shadows unless they opt out (set once per tier at boot)
export function setShadowDefault(on) { S.shadowsDefault = !!on; }
export const shadowsOn = () => !!S.shadowsDefault;
// Low tier: a restrained gloss lobe and broad sky reflection; patterns carry the look
export function setLite(on) { S.lite = !!on; }
export const isLite = () => !!S.lite;
// with MSAA on (Medium, High), see-through fades resolve through alpha to coverage; without it they dither
export function setAlphaCoverage(on) { S.a2c = !!on; }
export const isAlphaCoverage = () => !!S.a2c;
// Medium and High: box faces round off at their edges (BEVEL)
export function setBevel(on) { S.bevel = !!on; }
export const isBevel = () => !!S.bevel;
export function matFlags() { return { lite: !!S.lite, shadows: !!S.shadowsDefault, bevel: !!S.bevel, a2c: !!S.a2c }; }
export function matVariantKey() { return `l${S.lite ? 1 : 0}s${S.shadowsDefault ? 1 : 0}b${S.bevel ? 1 : 0}a${S.a2c ? 1 : 0}`; }
function shared() {
  const THREE = T(), u = sharedUniforms();
  if (!S.hemiSky) {
    S.hemiSky = { value: new THREE.Color('#BFD9F2') };
    S.hemiGround = { value: new THREE.Color('#7E8F5A') };
    S.horizon = { value: new THREE.Color('#D9ECF5') };
    S.shadow = { uShadowMap: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShadowTexel: { value: 1 / 1024 }, uShadowSoft: { value: 1 } };
    S.focus = { value: new THREE.Vector3(0, -1e4, 0) };
  }
  return { ...u, uHemiSky: S.hemiSky, uHemiGround: S.hemiGround, uHorizon: S.horizon, uFocus: S.focus, ...S.shadow };
}
// sky, ground and horizon colours for ambient light and reflections (set per course from sky and grass colours)
export function setHemi(sky, ground, horizon = sky) { shared(); S.hemiSky.value.set(sky); S.hemiGround.value.set(ground); S.horizon.value.set(horizon); }
export function shadowUniforms() { shared(); return S.shadow; }
// the point the chase camera looks at (the player's tub): trees keep out of the sightline to it (NEAR_FADE)
export function setFocus(x, y, z) { shared(); S.focus.value.set(x, y, z); }

const VERT_COMMON = `
  attribute vec3 color;
  #ifdef LAMP_LIGHT
    attribute float aLamp; varying float vLamp;
  #endif
  #ifdef VERT_GLOSS
    attribute float aGloss; varying float vGloss;
  #endif
  varying vec3 vColor; varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal; varying float vFog;
  #ifdef FOOT_AO
    varying float vFootY;
  #endif
  uniform float uFogNear; uniform float uFogFar; uniform float uTime; uniform vec3 uFocus;
  #ifdef NEAR_FADE
    varying float vNear;
  #endif
  #ifdef BEVEL
    attribute vec4 aEdge; varying vec4 vEdge;
  #endif
  #ifdef WATER_LITE
    varying vec2 vWPos;
  #endif`;
const FOG_V_MAIN = `vFog = clamp((-mv.z - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);`;

const FRAG_COMMON = `
  uniform vec3 uHorizon;
  #ifdef LAMP_LIGHT
    varying float vLamp;
  #endif
  #ifdef VERT_GLOSS
    varying float vGloss;
  #endif
  uniform sampler2D map; uniform float uAlphaTest; uniform vec3 uTint; uniform float uBright; uniform float uAlpha;
  uniform vec3 uLightTint; uniform vec3 uFogColor; uniform vec3 uSun; uniform float uAmb; uniform float uDiff; uniform vec3 uFocus;
  uniform vec3 uHemiSky; uniform vec3 uHemiGround; uniform float uGloss; uniform vec2 uPat; uniform float uPatAmt;
  uniform sampler2D uShadowMap; uniform mat4 uShadowMatrix; uniform float uShadowOn; uniform float uShadowTexel; uniform float uShadowSoft;
  #ifdef NEAR_FADE
    varying float vNear;
  #endif
  varying vec3 vColor; varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormal; varying float vFog;
  #ifdef FOOT_AO
    varying float vFootY;
  #endif
  #ifdef BEVEL
    varying vec4 vEdge;
  #endif
  #ifdef WATER_LITE
    varying vec2 vWPos; uniform vec2 uWExt;
  #endif
  #if defined(WATERY) || defined(WATER_LITE) || defined(CHASE)
    uniform float uTime;
  #endif

  // 4×4 ordered dither threshold: a regular screen, not per-pixel noise
  float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
  float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }

  // moulded seam between tiles of size sz (metres) at surface coordinate m: 0 in the groove, 1 on the tile face;
  // fades out where the seam would be thinner than a pixel
  float seam(vec2 m, vec2 sz, float w, out float edgeLit) {
    vec2 q = fract(m / sz) * sz;
    vec2 e = min(q, sz - q);
    float g = min(e.x, e.y);
    vec2 fw = fwidth(m); float aa = max(fw.x, fw.y) + 1e-4;
    // far away the groove stays about a pixel wide at lower contrast, so courses still read at play distance
    float ww = max(w, aa * 0.7);
    float vis = 1.0 - 0.65 * smoothstep(w, w * 8.0, aa);
    edgeLit = (1.0 - smoothstep(ww, ww * 2.5 + aa, g)) * smoothstep(ww - aa, ww + aa, g) * vis;
    return mix(1.0, smoothstep(ww - aa, ww + aa, g), vis);
  }

  #ifdef USE_SHADOW
  float unpackDepth(vec4 c) { return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
  float shadowCmp(vec2 uv, float z) { return step(z, unpackDepth(texture2D(uShadowMap, uv))); }
  // depth comparison filtered bilinearly between the four nearest texels (smooth edges, no texel stairs)
  float shadowLerp(vec2 uv, float z) {
    float ts = uShadowTexel;
    vec2 g = uv / ts - 0.5, f = fract(g), c = (floor(g) + 0.5) * ts;
    float a = shadowCmp(c, z), b = shadowCmp(c + vec2(ts, 0.0), z);
    float d = shadowCmp(c + vec2(0.0, ts), z), e = shadowCmp(c + vec2(ts), z);
    return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
  }
  float shadowAt(vec3 wp, vec3 n) {
    float ndl = dot(n, uSun);
    vec4 sc = uShadowMatrix * vec4(wp + n * (0.05 + 0.1 * (1.0 - abs(ndl))), 1.0);
    vec3 p = sc.xyz / sc.w * 0.5 + 0.5;
    if (uShadowOn < 0.5 || p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
    // depth bias ~6 cm over the map's 240 m depth range (shadows.js): low parts like a tub's chassis still cast;
    // the normal offset above keeps flat ground free of acne
    #ifdef RIM
      // crews cast from their far model, whose blocks stand a few cm proud of the rounded near parts: a looser bias
      // keeps the near parts from shadowing themselves in hatching
      float zb = 0.0008;
    #else
      float zb = 0.00025 + 0.0006 * (1.0 - abs(ndl));
    #endif
    float z = p.z - zb, o = uShadowTexel * 0.8 * uShadowSoft; // the filter widens for a low sun (shadows.js, shadowSoft)
    float s = 0.25 * (shadowLerp(p.xy + vec2(-o, -o), z) + shadowLerp(p.xy + vec2(o, -o), z) + shadowLerp(p.xy + vec2(-o, o), z) + shadowLerp(p.xy + vec2(o, o), z));
    vec2 edge = min(p.xy, 1.0 - p.xy);
    return mix(1.0, s, smoothstep(0.0, 0.06, min(edge.x, edge.y)));
  }
  #endif

  // physical ABS/glaze/matte plastic on squared colours; returns gamma-space colour
  vec3 plastic(vec3 albedo, vec3 N, vec3 V, float gloss, float ao, float sh, float lip) {
    vec3 a = albedo * albedo;
    // Keep signed incidence before clamping so back-facing normals never catch direct sun specular or edge light
    float ndlRaw = dot(N, uSun);
    float ndl = max(ndlRaw, 0.0);
    float sunVis = smoothstep(0.0, 0.18, ndlRaw);
    vec3 sky = uHemiSky * uHemiSky, ground = uHemiGround * uHemiGround;
    vec3 hemi = mix(ground, sky, N.y * 0.5 + 0.5);
    vec3 tint = uLightTint * uLightTint;
    vec3 sun = vec3(1.0, 0.97, 0.9) * tint;
    vec3 diffuse = hemi * (uAmb * 1.05) * ao + sun * (uDiff * 1.45) * ndl * sh;
    #ifdef LAMP_LIGHT
      diffuse += vec3(1.25, 0.80, 0.42) * (ao * vLamp);
    #endif
    // Singularity-free squared-reciprocal lobe: width & peak separate diffuse stone/cloth, broad ABS, and tight glaze
    vec3 H = uSun + V;
    float nh = max(dot(N, H), 0.0), g = gloss * gloss, g2 = g * g;
    float spread = max(0.0, 1.0 - nh * nh / max(dot(H, H), 1e-4));
    float width = 1.0 + (4.5 + 78.0 * g2) * spread;
    float nv = clamp(dot(N, V), 0.0, 1.0), edge = 1.0 - nv, e2 = edge * edge;
    float ry = 2.0 * nv * N.y - V.y;
    #ifdef LITE
      float peak = min(0.24, 0.008 + 0.42 * g2);
      float fres = g * (0.018 + 0.16 * e2);
      vec3 env = mix(ground, sky, clamp(ry + 0.5, 0.0, 1.0));
    #else
      float peak = 0.012 + 0.82 * g2;
      float fres = g * (0.025 + 0.38 * e2 * (1.0 - nv));
      float band = 0.42 - 0.28 * g;
      vec3 env = mix(ground, sky, smoothstep(-band, band, ry));
      env = mix(env, uHorizon * uHorizon, 0.7 * gloss * (1.0 - smoothstep(0.0, band, abs(ry))));
    #endif
    float key = sh * ao * sunVis;
    vec3 col = a * diffuse * (1.0 - fres) + env * (fres * ao);
    col += sun * (key * (peak / (width * width) + lip * 0.05));
    col = col / (1.0 + col * 0.12);
    return sqrt(col);
  }`;

const FRAG_MAIN = `
  void main() {
    // see-through fades stay in the opaque pass: rivals between the chase camera and the player (FADE), trees within
    // ~9 m of the camera (NEAR_FADE). With MSAA the coverage goes out as alpha (alpha to coverage) and resolves
    // smoothly; without it, an ordered 4×4 dither
    float cover = 1.0;
    #ifdef FADE
      cover = 1.0 - uFade;
    #endif
    #ifdef NEAR_FADE
      cover *= vNear;
    #endif
    #ifndef A2C
      if (cover < 1.0 && bayer4(gl_FragCoord.xy) >= cover) discard;
    #endif
    vec3 N = normalize(vNormal);
    #ifdef DOUBLE_SIDED
      if (!gl_FrontFacing) N = -N;
    #endif
    vec3 Ng = N; // the face's own normal: patterns pick their faces by it
    #ifdef BEVEL
      // moulded edges: a box face rounds off over its last few centimetres (vEdge: position across the face and the
      // face size, metres), its normal tilting outward so edges catch the sun and the sky like a plastic part. The
      // face's axes come from screen derivatives; the bevel fades out where it would be under a pixel wide
      #ifndef GLASS
      if (vEdge.z > 0.0) {
        vec2 e = vEdge.xy, sz = vEdge.zw, dex = dFdx(e), dey = dFdy(e);
        float det = dex.x * dey.y - dex.y * dey.x;
        if (abs(det) > 1e-12) {
          vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
          vec3 tu = normalize((dpx * dey.y - dpy * dex.y) / det), tv = normalize((dpy * dex.x - dpx * dey.x) / det);
          float bw = clamp(0.06 * min(sz.x, sz.y), 0.03, 0.1);
          vec2 fw = fwidth(e);
          float vis = 1.0 - smoothstep(bw * 0.45, bw * 1.1, max(fw.x, fw.y));
          vec2 r = (1.0 - smoothstep(0.0, bw, sz - e)) - (1.0 - smoothstep(0.0, bw, e));
          N = normalize(N + (tu * r.x + tv * r.y) * 1.1 * vis);
        }
      }
      #endif
    #endif
    vec3 V = normalize(cameraPosition - vWorld);
    vec3 albedo = vColor * uTint * uBright;
    float alpha = 1.0;
    #ifdef USE_MAP
      vec4 t = texture2D(map, vUv);
      #ifdef FLAT_TINT
        albedo = t.rgb * uTint * uBright;
      #else
        albedo *= t.rgb;
      #endif
      alpha = t.a;
    #endif
    #ifdef USE_DECAL
      // printed details (faces, uniforms) over the part colour; uv (0, 0) is a transparent texel
      vec4 dc = texture2D(map, vUv);
      albedo = mix(albedo, dc.rgb, dc.a);
    #endif
    #ifdef ALPHA_TEST
      if (alpha < uAlphaTest) discard;
    #endif
    float ao = 1.0, gloss = uGloss, lit = 0.0, sh = 1.0;
    #ifdef VERT_GLOSS
      if (vGloss > 0.001) gloss = vGloss;
    #endif
    #ifdef USE_DECAL
      gloss *= 1.0 - 0.82 * dc.a;
    #endif
    #ifdef FOOT_AO
      // placed models stand on their origin: walls darken over the bottom 1.8 m where they meet the ground
      ao *= mix(0.5, 1.0, smoothstep(0.0, 1.8, vFootY));
    #endif
    #ifdef PAT_STUDS
      // baseplate studs on upward faces: tilt the normal on each stud's bevel ring, darken the plate around its
      // base, and drop a small shadow on the side away from the sun
      // (roofs: only near-flat faces take studs; a pitched roof, even a shallow one, is laid in tile rows below)
      #ifdef ROOF
        const float STUD_Y = 0.995;
      #else
        const float STUD_Y = 0.9;
      #endif
      if (Ng.y > STUD_Y) {
        vec2 cell = vWorld.xz / ${BRICK.pitch.toFixed(3)};
        vec2 fw = fwidth(cell);
        float fade = (1.0 - smoothstep(0.12, 0.32, max(fw.x, fw.y))) * uPatAmt;
        vec2 l = (fract(cell) - 0.5) * ${BRICK.pitch.toFixed(3)};
        float d = length(l), r = ${BRICK.studR.toFixed(3)};
        vec2 dir = d > 1e-4 ? l / d : vec2(0.0);
        float ring = smoothstep(r - 0.022, r - 0.003, d) * (1.0 - smoothstep(r - 0.003, r + 0.003, d));
        float top = 1.0 - smoothstep(r - 0.006, r, d);
        vec2 sd = normalize(uSun.xz + vec2(1e-4));
        float castSh = 1.0 - smoothstep(r - 0.011, r + 0.014, length(l + sd * 0.04));
        float out1 = smoothstep(r, r + 0.008, d);
        N = normalize(N + vec3(dir.x, 0.0, dir.y) * ring * 1.8 * fade);
        ao *= 1.0 - fade * 0.28 * (1.0 - smoothstep(r, r + 0.035, d)) * out1;
        sh *= 1.0 - fade * 0.42 * castSh * out1;
        albedo *= 1.0 + 0.05 * top * fade;
        ao *= mix(1.0, 0.97, 1.0 - fade);
        // each 4×4-stud plate is its own part, a shade lighter or darker, so the baseplate keeps a pattern where the
        // studs themselves are too small to draw
        albedo *= 1.0 + (hash12(floor(cell / 4.0)) - 0.5) * 0.09 * uPatAmt;
        // and the baseplates themselves: a moulded groove every 16 studs, which still reads where the studs don't
        { float pe; float ps = seam(vWorld.xz, vec2(${(16 * BRICK.pitch).toFixed(2)}), 0.03, pe); ao *= mix(1.0, 0.55 + 0.45 * ps, uPatAmt * (1.0 - fade * 0.6)); lit += pe * 0.5 * uPatAmt;
          albedo *= 1.0 + (hash12(floor(vWorld.xz / ${(16 * BRICK.pitch).toFixed(2)}) + 3.1) - 0.5) * 0.1 * uPatAmt * (1.0 - fade); }
      } else if (Ng.y > 0.25) {
        // slopes are terraced plates: a groove and a lit lip every plate of rise, each plate a shade apart
        // (roof tiles are laid a brick high, so the rows still read from across the street)
        #ifdef ROOF
          float py = vWorld.y / ${BRICK.brick.toFixed(3)};
        #else
          float py = vWorld.y / ${BRICK.plate.toFixed(3)};
        #endif
        float f = fract(py), aw = fwidth(py) + 1e-4;
        float fadeT = 1.0 - smoothstep(0.25, 0.6, aw);
        ao *= 1.0 - 0.28 * fadeT * (1.0 - smoothstep(0.0, 0.12 + aw, f)) * uPatAmt;
        lit += fadeT * smoothstep(0.82, 0.9, f) * (1.0 - smoothstep(0.94, 1.0, f)) * 2.0 * uPatAmt;
        albedo *= 1.0 + (hash12(vec2(floor(py), floor(vWorld.x * 0.5 + vWorld.z * 0.5))) - 0.5) * 0.08 * uPatAmt;
      }
    #endif
    #ifdef PAT_GRAIN
      // asphalt: a fine low-contrast grain of 0.3 m flecks that fades out with distance (no seams)
      { vec2 gc = floor(vWorld.xz / 0.3); float gf = 1.0 - smoothstep(0.08, 0.3, max(fwidth(vWorld.x), fwidth(vWorld.z)));
        albedo *= 1.0 + (hash12(gc) - 0.5) * 0.12 * gf * uPatAmt; }
    #endif
    #ifdef PAT_TILES
      { float e; float s = seam(vUv * uPat.x, vec2(uPat.y), 0.018, e); float k = mix(1.0, 0.45 + 0.55 * s, uPatAmt); ao *= k; albedo *= mix(1.0, k, 0.6); lit = e * uPatAmt; }
    #endif
    #ifdef PAT_BRICKS
      if (abs(Ng.y) < 0.6) {
        vec2 m = vec2(vUv.x * uPat.x, vWorld.y);
        float row = floor(m.y / ${BRICK.brick.toFixed(3)});
        m.x += mod(row, 2.0) * uPat.y * 0.5;
        float e; float s = seam(m, vec2(uPat.y, ${BRICK.brick.toFixed(3)}), 0.02, e);
        float id = hash12(vec2(floor(m.x / uPat.y), row));
        albedo *= 1.0 + (id - 0.5) * 0.06 * uPatAmt;
        float k = mix(1.0, 0.5 + 0.5 * s, uPatAmt); ao *= k; albedo *= mix(1.0, k, 0.6); lit = e * uPatAmt;
        // relief: near its edges each brick's normal tilts out (up at its top, down at its foot, along the wall at
        // its ends), so the courses answer the sun instead of being drawn on; fades where a brick is a few pixels
        { vec2 bs = vec2(uPat.y, ${BRICK.brick.toFixed(3)}), q = fract(m / bs) * bs, fm = fwidth(m);
          float rv = 1.0 - smoothstep(0.02, 0.055, max(fm.x, fm.y)), bw = clamp(max(fm.x, fm.y) * 1.5, 0.045, 0.09);
          vec2 rr = (1.0 - smoothstep(0.0, bw, bs - q)) - (1.0 - smoothstep(0.0, bw, q));
          vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), Ng) + 1e-5);
          side *= sign(dot(side, dFdx(vWorld)) * dFdx(m.x) + dot(side, dFdy(vWorld)) * dFdy(m.x) + 1e-9);
          N = normalize(N + (vec3(0.0, 1.0, 0.0) * rr.y + side * rr.x * 0.6) * 0.9 * rv * uPatAmt); }
        // each brick's top edge catches the light like a bevel
        float fy = fract(m.y / ${BRICK.brick.toFixed(3)});
        lit += smoothstep(0.78, 0.9, fy) * (1.0 - smoothstep(0.9, 0.97, fy)) * 1.6 * uPatAmt * (1.0 - smoothstep(0.02, 0.08, max(fwidth(m.y), 0.0)));
      }
    #endif
    #if defined(WATERY) || defined(WATER_LITE)
      // Sub-pixel waves settle to broad reflection; ripples are bounded by projected size, view facing and sun facing
      { vec2 q = vWorld.xz * 5.0;
        vec2 wave = sin(q * vec2(2.1, 2.4) + uTime * vec2(2.3, -1.9) + sin(q.yx * vec2(1.7, 1.3) + vec2(uTime, 0.0)));
        float ra = (1.0 - smoothstep(0.15, 0.5, max(fwidth(q.x), fwidth(q.y))))
          * smoothstep(0.05, 0.35, dot(Ng, V)) * smoothstep(0.0, 0.2, dot(Ng, uSun));
        N = normalize(N + vec3(wave.x, 0.0, wave.y) * (0.095 * ra)); }
    #endif
    #ifdef USE_SHADOW
      sh *= shadowAt(vWorld, Ng);
    #endif
    #ifdef EMISSIVE
      vec3 c = albedo;
      // S4-07: bulbs chase along a neon band: a bright pulse runs along it every 2.4 m
      #ifdef CHASE
        c *= 0.78 + 0.22 * step(0.0, sin((vWorld.x + vWorld.z) * 2.6 - uTime * 5.0));
      #endif
    #else
      vec3 c = plastic(albedo, N, V, gloss, ao, sh, lit);
    #endif
    #ifdef RIM
      // a soft rim from the sky, tinted by the part colour and capped so dark parts and printed coats keep contrast;
      // at dusk and sunset a fill (uFill) lifts the crews off the darker road
      float rim = 1.0 - clamp(dot(N, V), 0.0, 1.0);
      vec3 lift = uHemiSky * (rim * rim * rim * uRim) * (0.3 + 0.7 * albedo);
      #ifdef USE_DECAL
        lift *= 1.0 - 0.7 * dc.a;
      #endif
      #ifdef LITE
        lift = min(lift, vec3(0.13));
      #endif
      c += min(lift, vec3(0.22)) + albedo * uFill;
    #endif
    #ifdef GLASS
      { float fr = 1.0 - clamp(dot(Ng, V), 0.0, 1.0);
        float h = reflect(-V, Ng).y;
        vec3 pane = mix(uHemiGround, uHemiSky, smoothstep(-0.16, 0.12, h));
        pane = mix(pane, uHorizon, 0.7 * (1.0 - smoothstep(0.0, 0.18, abs(h))));
        c = mix(c, pane * ao, 0.14 + 0.29 * fr * fr);
        #ifdef BEVEL
          // set back behind its frame: the lintel shades the top of the pane and the jambs its sides
          if (vEdge.z > 0.0) {
            vec2 e = vEdge.xy, sz = vEdge.zw; float fe = max(fwidth(e.x), fwidth(e.y)) + 1e-4;
            float top = 1.0 - smoothstep(0.0, 0.16 + fe, sz.y - e.y), side = 1.0 - smoothstep(0.0, 0.07 + fe, min(e.x, sz.x - e.x));
            c *= 1.0 - 0.45 * max(top, side * 0.7);
          }
        #endif
      }
    #endif
    #ifdef WATERY
      { float f = 1.0 - clamp(dot(N, V), 0.0, 1.0), f2 = f * f;
        c = mix(c, uHemiSky * (0.72 + 0.28 * sh), (0.10 + 0.14 * sh) * f2);
        alpha *= mix(0.55, 1.0, f2); }
    #endif
    #ifdef WATER_LITE
      // Opaque Low-tier bath water: darker cool basin depth in the center, bounded angle-dependent sky reflection,
      // and a thin pale waterline meniscus along the inner bowl wall (dims cleanly in shadow)
      { float f = 1.0 - clamp(dot(N, V), 0.0, 1.0), f2 = f * f;
        float cc = max(0.0, uWExt.y - uWExt.x);
        vec2 wp = abs(vWPos);
        float wr = uWExt.y > 0.79
          ? clamp(length(vec2(wp.x, max(0.0, wp.y - cc))) / max(0.05, uWExt.x), 0.0, 1.0)
          : clamp(length(vWPos / max(vec2(0.05), uWExt)), 0.0, 1.0);
        vec3 deep = c * mix(vec3(0.46, 0.66, 0.86), vec3(0.84, 0.94, 1.02), wr * wr);
        vec3 sky = uHemiSky * (0.72 + 0.18 * sh) + vec3(0.03, 0.08, 0.14);
        c = mix(deep, sky, (0.06 + 0.46 * f2) * (0.65 + 0.35 * sh));
        float rimLine = smoothstep(0.82, 0.96, wr);
        c = mix(c, vec3(0.84, 0.95, 1.0) * (0.62 + 0.38 * sh), rimLine * 0.46); }
    #endif
    #ifdef FLASH
      // Localized, bounded edge impact accent: never bleaches dark coats or printed uniform bands
      float fRim = 1.0 - clamp(dot(N, V), 0.0, 1.0);
      vec3 fCol = min(uFlash, vec3(0.32));
      #ifdef USE_DECAL
        fCol *= 1.0 - 0.75 * dc.a;
      #endif
      c += fCol * (0.18 + 0.82 * fRim * fRim) * (0.35 + 0.65 * albedo);
    #endif
    #ifdef A2C
      alpha *= cover;
    #endif
    gl_FragColor = vec4(mix(c, uFogColor, vFog), alpha * uAlpha);
  }`;

const PATTERNS = { studs: 'PAT_STUDS', tiles: 'PAT_TILES', bricks: 'PAT_BRICKS', grain: 'PAT_GRAIN' };

function base(opts, vertMain, extraV = '', extraUniforms = {}, extraF = '') {
  const THREE = T();
  const defines = {};
  if (opts.map) defines[opts.decal ? 'USE_DECAL' : 'USE_MAP'] = '';
  if (opts.alphaTest) defines.ALPHA_TEST = '';
  if (opts.flatTint) defines.FLAT_TINT = '';
  if (opts.emissive) defines.EMISSIVE = '';
  if (opts.chase) defines.CHASE = '';
  if (opts.water) defines.WATERY = '';
  if (opts.waterOpaque) defines.WATER_LITE = '';
  if (opts.vertGloss) defines.VERT_GLOSS = '';
  if (opts.roof) defines.ROOF = '';
  if (opts.shadows ?? S.shadowsDefault) defines.USE_SHADOW = '';
  if (S.lite) defines.LITE = '';
  if (opts.side === THREE.DoubleSide) defines.DOUBLE_SIDED = '';
  for (const p of [].concat(opts.pattern || [])) if (PATTERNS[p]) defines[PATTERNS[p]] = '';
  const uniforms = {
    map: { value: opts.map || null }, uAlphaTest: { value: opts.alphaTest || 0 },
    uTint: { value: new THREE.Color(opts.tint || '#ffffff') }, uBright: { value: opts.bright ?? 1 }, uAlpha: { value: opts.alpha ?? 1 },
    uGloss: { value: opts.gloss ?? 0.55 }, uPat: { value: new THREE.Vector2(opts.uvScale ?? 1, opts.tile ?? 1.6) }, uPatAmt: { value: opts.patAmt ?? 1 },
    ...shared(), ...extraUniforms,
  };
  const vertexShader = `${VERT_COMMON}\n${extraV}\nvoid main() {\n${vertMain}\n}`;
  const fragmentShader = `${extraF}\n${FRAG_COMMON}\n${FRAG_MAIN}`;
  const m = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, defines,
    side: opts.side ?? THREE.FrontSide, transparent: !!opts.transparent, depthWrite: opts.depthWrite ?? true });
  m.fog = false;
  m.userData.brick = true;
  return m;
}

// Instanced brick props (trees, crowds; bricktrees.js) colour some vertices per instance: a vertex coloured pure
// white takes the instance colour (canopy, shirt), pure magenta takes the instance's iSkin. With `cheer`, vertices
// with aPart 1/2 (arms) swing up around the shoulder in time, each instance on its own phase.
const INST_V = `
  #ifdef INST_SLOTS
    attribute vec3 iSkin;
  #endif
  #ifdef CHEER
    attribute float aPart; attribute float iPhase; attribute float iBoost;
  #endif`;
const INST_MAIN = `
    vec3 pos = position, nrm = normal;
    #ifdef CHEER
      if (aPart > 0.5) {
        float side = aPart > 1.5 ? -1.0 : 1.0;
        float up = mix(0.25 * sin(uTime * 2.0 + iPhase * 9.0), 2.5 * (0.55 + 0.45 * sin(uTime * 7.0 + iPhase * 6.2831)), iPhase > 0.5 ? 1.0 : iBoost);
        vec3 piv = vec3(0.24 * side, 1.02, 0.0);
        float c = cos(up), s = sin(up);
        vec3 q = pos - piv;
        pos = piv + vec3(q.x, q.y * c + q.z * s, -q.y * s + q.z * c);
        nrm = vec3(nrm.x, nrm.y * c + nrm.z * s, -nrm.y * s + nrm.z * c);
      }
    #endif
    vColor = color;
    #if defined(NEAR_FADE) && defined(USE_INSTANCING)
      // whole trees step aside (all but at once, so no half-faded tree lingers) when their canopy is within ~8 m of the camera or
      // in the sightline from the camera to the player's tub, so no half-faded slab hangs in front of the view
      { vec3 io = (modelMatrix * instanceMatrix * vec4(0.0, 3.0, 0.0, 1.0)).xyz;
        vec3 a = cameraPosition, ab = uFocus + vec3(0.0, 1.0, 0.0) - a;
        float t = clamp(dot(io - a, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
        float corridor = mix(1.0, smoothstep(0.8, 1.1, length((io - (a + ab * t)).xz) - length(instanceMatrix[0].xyz) * 2.0 - t * length(ab.xz) * 0.22), step(0.02, t) * (1.0 - step(0.97, t)));
        float reach = length(instanceMatrix[0].xyz) * 2.7; // canopy radius at this tree's scale
        vNear = smoothstep(7.8, 8.1, length((io - a).xz) - reach) * corridor; }
    #endif
    #ifdef FOOT_AO
      vFootY = pos.y;
    #endif
    #if defined(INST_SLOTS) && defined(USE_INSTANCING_COLOR)
      if (color.r > 0.99 && color.g > 0.99 && color.b > 0.99) vColor = instanceColor;
      else if (color.r > 0.99 && color.g < 0.01 && color.b > 0.99) vColor = iSkin;
    #endif`;

// static world (track chunks, buildings, props): positions already in world space
export function worldMat(opts = {}) {
  const m = base(opts, `
    ${INST_MAIN}
    #ifdef LAMP_LIGHT
      vLamp = aLamp;
    #endif
    #ifdef VERT_GLOSS
      vGloss = aGloss;
    #endif
    vUv = uv;
    #ifdef BEVEL
      vEdge = aEdge;
    #endif
    #ifdef USE_INSTANCING
      vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
      vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * nrm);
    #else
      vec4 wp = modelMatrix * vec4(pos, 1.0);
      vNormal = normalize(mat3(modelMatrix) * nrm);
    #endif
    #if defined(NEAR_FADE) && !defined(USE_INSTANCING)
      // merged street furniture (lamp posts, benches): fades out within ~4 m of the camera, by vertex
      vNear = smoothstep(2.6, 4.2, distance(cameraPosition.xz, wp.xz));
    #endif
    vWorld = wp.xyz;
    vec4 mv = viewMatrix * wp;
    ${FOG_V_MAIN}
    gl_Position = projectionMatrix * mv;`, INST_V);
  if (opts.instSlots) m.defines.INST_SLOTS = '';
  if (opts.cheer) m.defines.CHEER = '';
  if (opts.nearFade) { m.defines.NEAR_FADE = ''; a2c(m, opts); }
  if (opts.footAO) m.defines.FOOT_AO = '';
  if (opts.glass) m.defines.GLASS = '';
  if (S.bevel && opts.bevel !== false && !opts.emissive) { m.defines.BEVEL = ''; m.defaultAttributeValues = { ...m.defaultAttributeValues, aEdge: [0, 0, 0, 0] }; }
  if (opts.vertGloss) m.defaultAttributeValues = { ...m.defaultAttributeValues, aGloss: [0] };
  return m;
}

// opaque materials that fade: alpha to coverage when the canvas has MSAA
function a2c(m, opts) { if (S.a2c && !opts.transparent) { m.alphaToCoverage = true; m.defines.A2C = ''; } }

// placed models (landmarks, thrown items): same shading; kept separate for parity with n64mat.js
export const litMat = worldMat;

export const MAX_PARTS = 24;
export const MAX_ARMS = 8;
// Shared analytic rigid arm articulation around each attendant's shoulder pivot (aArm = [shX, shY, shZ, slot1..8]).
// Reused verbatim by partMat and shadows.partDepthMat so color and depth poses match identically within MAX_PARTS = 24.
export const ARM_VS_DECL = `attribute vec4 aArm;\nuniform vec3 uArm[${MAX_ARMS}];`;
export const armVsBody = (withNormal) => `
    vec3 lp = position;${withNormal ? '\n    vec3 ln = normal;' : ''}
    if (aArm.w > 0.5) {
      vec3 ar = uArm[int(clamp(aArm.w - 0.5, 0.0, ${(MAX_ARMS - 1).toFixed(1)}))];
      vec3 q = lp - aArm.xyz;
      float cx = cos(ar.x), sx = sin(ar.x), cy = cos(ar.y), sy = sin(ar.y), cz = cos(ar.z), sz = sin(ar.z);
      q = vec3(q.x, q.y * cx - q.z * sx, q.y * sx + q.z * cx);
      q = vec3(q.x * cy + q.z * sy, q.y, -q.x * sy + q.z * cy);
      q = vec3(q.x * cz - q.y * sz, q.x * sz + q.y * cz, q.z);
      lp = aArm.xyz + q;${withNormal ? `
      ln = vec3(ln.x, ln.y * cx - ln.z * sx, ln.y * sx + ln.z * cx);
      ln = vec3(ln.x * cy + ln.z * sy, ln.y, -ln.x * sy + ln.z * cy);
      ln = vec3(ln.x * cz - ln.y * sz, ln.x * sz + ln.y * cz, ln.z);` : ''}
    }`;
// karts: each vertex follows one of up to MAX_PARTS rigid part matrices (aPart) plus optional rigid shoulder arm pose (aArm)
export function partMat(opts = {}) {
  const THREE = T();
  const mats = [], arms = [];
  for (let i = 0; i < MAX_PARTS; i++) mats.push(new THREE.Matrix4());
  for (let i = 0; i < MAX_ARMS; i++) arms.push(new THREE.Vector3());
  const m = base({ gloss: 0.62, ...opts }, `
    mat4 pm = uParts[int(aPart + 0.5)];
    ${armVsBody(true)}
    vec4 wp = modelMatrix * pm * vec4(lp, 1.0);
    vColor = color; vUv = uv;
    #ifdef VERT_GLOSS
      vGloss = aGloss;
    #endif
    #ifdef WATER_LITE
      vWPos = position.xz;
    #endif
    vWorld = wp.xyz; vNormal = normalize(mat3(modelMatrix) * mat3(pm) * ln);
    vec4 mv = viewMatrix * wp;
    ${FOG_V_MAIN}
    gl_Position = projectionMatrix * mv;`, `
    attribute float aPart;
    uniform mat4 uParts[${MAX_PARTS}];
    ${ARM_VS_DECL}`, {
    uParts: { value: mats }, uArm: { value: arms }, uFlash: { value: new THREE.Vector3() }, uFade: { value: 0 },
    uRim: { value: opts.rim ?? 0.35 }, uFill: { value: 0 },
    ...(opts.waterOpaque ? { uWExt: { value: new THREE.Vector2(0.388, 0.828) } } : {}),
  },
  `#define FLASH\n#define FADE\n#define RIM\nuniform vec3 uFlash; uniform float uFade; uniform float uRim; uniform float uFill;`);
  m.defaultAttributeValues = { ...m.defaultAttributeValues, aArm: [0, 0, 0, 0] };
  if (opts.vertGloss) m.defaultAttributeValues = { ...m.defaultAttributeValues, aGloss: [0] };
  a2c(m, opts);
  return m;
}
