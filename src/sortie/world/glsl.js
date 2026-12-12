// Shared GLSL for the world layer (Phase 2.3c-3).

// Value noise on 3D directions (seamless on a sphere), and fractal sums of it.
export const NOISE = `
  float hash3(vec3 p){ p = fract(p * .3183099 + vec3(.1, .17, .13)); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x), mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x), mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm4(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s / .9375; }
  float fbm6(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 6; i++){ s += a * vnoise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= .5; } return s / .984375; }
  float fbm8(vec3 p){ float a = .5, s = 0.; for (int i = 0; i < 8; i++){ s += a * vnoise(p); p = p * 2.01 + vec3(1.7, 9.2, 3.1); a *= .5; } return s / .99609375; }
`;

// Equirectangular lookup with no seam: of the two longitude parameterisations, use the one whose
// screen-space derivative is continuous here (Tarini's method), so mip selection never jumps.
export const SEAMLESS_UV = `
  vec2 seamlessUv(float lon, float lat){
    float u1 = lon / 6.2831853 + .5, u2 = fract(u1 + .5) - .5;
    float u = fwidth(u1) <= fwidth(u2) + 1e-6 ? u1 : u2;
    return vec2(u, lat / 3.1415927 + .5);
  }
`;

// Vertex shader for every celestial object: it is drawn at the far plane (never clipped by the
// camera's 700 u far distance, never depth-tested against the arena), and hands the fragment
// shader the view ray as a camera-relative position.
export const CELESTIAL_VERT = `
  varying vec3 vRel;
  void main(){
    vec4 w = modelMatrix * vec4(position, 1.);
    vRel = w.xyz - cameraPosition;
    vec4 p = projectionMatrix * viewMatrix * w;
    p.z = p.w * .999999;
    gl_Position = p;
  }
`;

// Ray–sphere: returns the near hit distance along rd, or -1. C2 = |c|² − R², computed on the CPU in double precision.
export const RAY_SPHERE = `
  float raySphere(vec3 rd, vec3 c, float C2){
    float b = dot(rd, c), d = b * b - C2;
    if (d < 0.) return -1.;
    float t = b - sqrt(d);
    return t > 0. ? t : -1.;
  }
`;
