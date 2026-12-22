// Node and triangle offsets match the packed buffers in bvh.ts. A branch's
// first index points to two consecutive child nodes, a leaf's to triangles.
struct Node { lo: vec3f, first: f32, hi: vec3f, count: f32 }
struct Triangle {
  a: vec3f, material: f32,
  ab: vec3f, ac: vec3f,
  n0: vec3f, n1: vec3f, n2: vec3f,
}
struct Finish { base: vec4f, roughness: f32, metalness: f32 }
struct Panel { normal: vec3f, intensity: f32, u: vec3f, v: vec3f }
struct Params {
  width: u32, height: u32, firstRow: u32, rows: u32,
  firstSample: u32, samples: u32, totalSamples: u32, step: u32,
  origin: vec3f, orthographic: f32,
  right: vec3f, panelCount: u32, up: vec3f, look: vec4f,
  floorY: f32, epsilon: f32, near: f32, far: f32,
  background: vec4f,
  ambient: vec3f, feather: f32,
  panels: array<Panel, 11>,
}
@group(0) @binding(0) var<uniform> p: Params;
@group(0) @binding(1) var<storage, read> tree: array<Node>;
@group(0) @binding(2) var<storage, read> triangles: array<Triangle>;
@group(0) @binding(3) var<storage, read> finishes: array<Finish>;
@group(0) @binding(4) var<storage, read_write> radiance: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> guide: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> filtered: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> rgba: array<u32>;

var<private> seed: u32;
fn scramble(x: u32) -> u32 {
  var a = x * 747796405u + 2891336453u;
  a = ((a >> ((a >> 28u) + 4u)) ^ a) * 277803737u;
  return (a >> 22u) ^ a;
}

fn random() -> f32 {
  seed = scramble(seed);
  return f32(seed >> 8u) / 16777216.0;
}

fn peak(x: vec3f) -> f32 { return max(x.x, max(x.y, x.z)); }

// Panel axes encode inverse half sizes. The normal encodes inverse distance,
// so the nearest light has the largest dot product with the incoming ray.
fn environment(dir: vec3f) -> vec3f {
  var light = p.ambient;
  var nearest = 0.0;
  for (var i = 0u; i < p.panelCount; i++) {
    let box = p.panels[i];
    let d = dot(dir, box.normal);
    let xy = abs(vec2f(dot(dir, box.u), dot(dir, box.v)));
    if (d > nearest && xy.x < d && xy.y < d) {
      nearest = d;
      let panel = vec3f(0.96, 1.0, 1.1) * box.intensity;
      if (p.feather > 0.0) {
        let uv = xy / d;
        let radius = length(uv * uv * uv * uv) * 0.92;
        light = mix(light, panel, 1.0 - smoothstep(p.feather, 1.0, radius));
      } else {
        light = panel;
      }
    }
  }
  return light * 0.96;
}

fn keyDirection(uv: vec2f) -> vec3f {
  let key = p.panels[0];
  let center = key.normal / dot(key.normal, key.normal);
  let u = key.u * ((uv.x * 2.0 - 1.0) / dot(key.u, key.u));
  let v = key.v * ((uv.y * 2.0 - 1.0) / dot(key.v, key.v));
  return normalize(center + u + v);
}

// Convert uniform area sampling on the key light to solid angle density.
fn keyPdf(dir: vec3f) -> f32 {
  let key = p.panels[0];
  let d = dot(dir, key.normal);
  if (d <= 0.0 || abs(dot(dir, key.u)) >= d || abs(dot(dir, key.v)) >= d) { return 0.0; }
  return length(key.normal) * length(key.u) * length(key.v) * 0.25 / (d * d * d);
}

struct Hit { t: f32, u: f32, v: f32, index: u32, paneT: f32, pane: u32 }
const MISS = 0xffffffffu;

fn entry(node: Node, origin: vec3f, inv: vec3f, near: f32) -> f32 {
  let a = (node.lo - origin) * inv;
  let b = (node.hi - origin) * inv;
  let t = max(near, peak(min(a, b)));
  return select(1e25, t, t <= -peak(-max(a, b)));
}

fn trace(origin: vec3f, dir: vec3f, near: f32, far: f32) -> Hit {
  let inv = select(vec3f(-1), vec3f(1), dir >= vec3f(0)) / max(abs(dir), vec3f(1e-16));
  var best = Hit(far, 0, 0, MISS, far, MISS);
  if (entry(tree[0], origin, inv, near) > far) { return best; }
  // Visit the closer child first. The builder limits depth to 39.
  var pending: array<u32, 48>;
  var top = 0u;
  var id = 0u;
  loop {
    let node = tree[id];
    let first = u32(node.first);
    if (node.count == 0.0) {
      let left = entry(tree[first], origin, inv, near);
      let right = entry(tree[first + 1u], origin, inv, near);
      if (min(left, right) < best.t) {
        let child = select(1u, 0u, left < right);
        if (max(left, right) < best.t) {
          pending[top] = first + (1u - child);
          top++;
        }
        id = first + child;
        continue;
      }
    } else {
      for (var i = first; i < first + u32(node.count); i++) {
        let tri = triangles[i];
        let h = cross(dir, tri.ac);
        let det = dot(h, tri.ab);
        if (abs(det) < 1e-23) { continue; }
        let d = origin - tri.a;
        let invDet = 1.0 / det;
        let u = dot(d, h) * invDet;
        if (u < 0.0 || u > 1.0) { continue; }
        let q = cross(d, tri.ab);
        let v = dot(q, dir) * invDet;
        if (v < 0.0 || u + v > 1.0) { continue; }
        let t = dot(q, tri.ac) * invDet;
        if (t <= near || t >= best.t) { continue; }
        let opacity = finishes[u32(tri.material)].base.a;
        if (opacity < 1.0) {
          // A closed pane contributes opacity only on entry, like the raster material.
          if (opacity == 0.0 || det < 0.0) { continue; }
          if (t < best.paneT) { best.paneT = t; best.pane = i; }
          // Sample alpha per triangle without consuming a bounce or advancing
          // the seed. The floor shadow ray and its continuation must agree.
          if (f32(scramble(seed ^ i)) / 4294967296.0 >= opacity) { continue; }
        }
        best = Hit(t, u, v, i, best.paneT, best.pane);
      }
    }
    if (top == 0u) { break; }
    top--;
    id = pending[top];
  }
  return best;
}

fn frame(n: vec3f) -> mat3x3f {
  let axis = select(vec3f(0, 1, 0), vec3f(0, 0, 1), abs(n.y) > 0.99);
  let x = normalize(cross(axis, n));
  return mat3x3f(x, cross(n, x), n);
}

fn disk(uv: vec2f) -> vec2f {
  let phi = 6.2831853 * uv.y;
  return sqrt(uv.x) * vec2f(cos(phi), sin(phi));
}

// Heitz GGX visible normal sampling in the local tangent frame.
fn sampleGGX(v: vec3f, alpha: f32, uv: vec2f) -> vec3f {
  let vh = normalize(vec3f(v.xy * alpha, v.z));
  let x = normalize(select(vec3f(-vh.y, vh.x, 0), vec3f(1, 0, 0), vh.z > 0.999999));
  let y = cross(vh, x);
  let r = disk(uv);
  let t = mix(sqrt(max(0.0, 1.0 - r.x * r.x)), r.y, 0.5 * (1.0 + vh.z));
  let n = r.x * x + t * y + sqrt(max(0.0, 1.0 - r.x * r.x - t * t)) * vh;
  return normalize(vec3f(alpha * n.xy, max(n.z, 0.0)));
}

struct Sample { rgb: vec3f, depth: f32, normal: vec3f, id: f32, alpha: f32 }

fn path(uv: vec2f, xi: vec3f) -> Sample {
  let offset = p.right * uv.x + p.up * uv.y;
  let ortho = p.orthographic > 0.0;
  var origin = p.origin + select(vec3f(0), offset, ortho);
  var dir = normalize(p.look.xyz + select(offset, vec3f(0), ortho));
  let z = dot(dir, p.look.xyz);
  var result = Sample(vec3f(0), 0, vec3f(0, 1, 0), -1, 1);
  var weight = vec3f(1);

  for (var bounce = 0u; bounce < 4u; bounce++) {
    let primary = bounce == 0u;
    let near = select(0.25 * p.epsilon, p.near / z, primary);
    let far = select(1e12, p.far / z, primary);
    let hit = trace(origin, dir, near, far);
    let floorT = (p.floorY - origin.y) / min(-1e-8, dir.y);
    // Keep the floor in reflected light, but omit it from transparent cutouts.
    let floorHit = (!primary || p.background.a > 0.0) && dir.y < 0.0 && floorT > near && floorT < hit.t;
    let t = select(hit.t, floorT, floorHit);
    // Give the denoiser a stable surface even when this sample sees through it.
    if (primary && hit.pane != MISS && hit.paneT <= t) {
      let pane = triangles[hit.pane];
      result.normal = normalize(cross(pane.ab, pane.ac));
      result.depth = hit.paneT * z;
      result.id = pane.material + 1.0;
    }
    if (hit.index == MISS && !floorHit) {
      if (primary) { result.rgb = p.background.rgb; result.alpha = p.background.a; }
      else { result.rgb += weight * environment(dir); }
      break;
    }
    if (bounce == 3u) { break; }

    var normal = vec3f(0, 1, 0);
    var geometric = normal;
    var base = vec3f(0.4);
    var metal = 0.0;
    var rough = 1.0;
    var reflectivity = 0.04;
    var id = 0.0;
    if (!floorHit) {
      let tri = triangles[hit.index];
      let mat = finishes[u32(tri.material)];
      id = tri.material + 1.0;
      geometric = normalize(cross(tri.ab, tri.ac));
      if (dot(geometric, dir) > 0.0) { geometric = -geometric; }
      normal = normalize(tri.n0 * (1.0 - hit.u - hit.v) + tri.n1 * hit.u + tri.n2 * hit.v);
      if (dot(normal, geometric) < 0.0) { normal = -normal; }
      if (dot(normal, dir) >= 0.0) { normal = geometric; }
      base = mat.base.rgb;
      rough = max(0.035, mat.roughness);
      metal = mat.metalness;
      // Keep the dielectric reflection visible at low alpha.
      reflectivity = min(0.5, 0.04 / mat.base.a);
    }
    if (primary && result.id < 0.0) {
      result.normal = normal;
      result.depth = t * z;
      result.id = id;
    }
    origin += t * dir;
    origin += geometric * p.epsilon;
    let basis = frame(normal);
    let v = transpose(basis) * (-dir);
    var sample = xi;
    if (!primary) { sample = vec3f(random(), random(), random()); }
    let diffuse = basis * vec3f(disk(sample.xy), sqrt(1.0 - sample.x));

    // Scale the shadow and indirect light with the backdrop so a dark floor stays dark.
    if (primary && floorHit) {
      let key = xi.z < 0.34;
      dir = select(diffuse, keyDirection(xi.xy), key);
      let blocker = trace(origin, dir, p.epsilon, p.epsilon * 120000.0);
      if (blocker.index == MISS) { result.rgb = p.background.rgb; break; }
      result.rgb = p.background.rgb * select(0.04, 0.47, key) / 1.32;
      weight = p.background.rgb * (0.4 / 1.32);
      continue;
    }

    let f0 = mix(vec3f(reflectivity), base, metal);
    let fresnel = f0 + (1.0 - f0) * pow(1.0 - saturate(v.z), 5.0);
    let energy = peak(fresnel) + peak(base) * (1.0 - metal) + 0.00001;
    let chance = select(clamp(peak(fresnel) / energy, 0.10, 1.0), 0.0, floorHit);
    if (sample.z < chance) {
      let alpha = rough * rough;
      let h = sampleGGX(v, alpha, sample.xy);
      let outDir = reflect(-v, h);
      if (outDir.z <= 0.0) { break; }
      let masking = 2.0 * outDir.z / (outDir.z + sqrt(alpha * alpha + (1.0 - alpha * alpha) * outDir.z * outDir.z));
      let f = f0 + (1.0 - f0) * pow(1.0 - saturate(dot(h, v)), 5.0);
      weight *= f * masking / chance;
      dir = basis * outDir;
    } else {
      // Mix cosine-weighted directions with direct samples of the key light.
      let k = clamp(dot(normal, normalize(p.panels[0].normal)) * 0.77, 0.0, 0.55);
      dir = select(diffuse, keyDirection(sample.xy), (sample.z - chance) / (1.0 - chance) < k);
      let cosine = max(0.0, dot(normal, dir));
      if (cosine <= 0.0) { break; }
      weight *= cosine / ((1.0 - k) * cosine + 3.14159265 * k * keyPdf(dir));
      let exitF = select(0.04 + 0.96 * pow(1.0 - saturate(cosine), 5.0), 0.0, floorHit);
      weight *= base * (1.0 - metal) * (1.0 - fresnel) * (1.0 - exitF) / (1.0 - chance);
    }
    if (dot(dir, geometric) < 0.0) { break; }
    if (bounce >= 2u) {
      let survival = clamp(peak(weight), 0.12, 0.95);
      if (random() >= survival) { break; }
      weight /= survival;
    }
  }
  return result;
}

@compute @workgroup_size(8, 8)
fn integrate(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.width || gid.y >= p.rows) { return; }
  let idx = gid.y * p.width + gid.x;
  let pixel = gid.xy + vec2u(0, p.firstRow);
  // Seed from the full image so overlapping strip margins get identical rays.
  let start = scramble(pixel.y * p.width + pixel.x);
  seed = start;
  let rotation = vec3f(random(), random(), random());
  let subpixel = vec2f(random(), random());
  var sum = vec4f(0);
  var features = vec4f(0);
  if (p.firstSample > 0u) {
    sum = radiance[idx];
    features = guide[idx];
  }
  for (var i = p.firstSample; i < p.firstSample + p.samples; i++) {
    seed = scramble(start + i * 0xa511e9b3u);
    let jitter = fract(subpixel + f32(i) * vec2f(0.75487767, 0.56984029));
    let uv = (vec2f(pixel) + jitter) / vec2f(f32(p.width), f32(p.height));
    let xi = fract(rotation + vec3f(0.81917251, 0.6710436, 0.54970048) * f32(i));
    let sample = path(uv * vec2f(2, -2) + vec2f(-1, 1), xi);
    sum += vec4f(sample.rgb, sample.alpha) / f32(p.totalSamples);
    if (i == 0u) {
      // The final pixel buffer is free to hold guide depth until encode.
      rgba[idx] = bitcast<u32>(sample.depth);
      features = vec4f(sample.normal, sample.id);
    } else if (sample.id != features.w || dot(features.xyz, sample.normal) < 0.98) {
      features.w = -2.0;
    }
  }
  radiance[idx] = sum;
  guide[idx] = features;
}

// Joint a-trous filter in linear light. Retain raw supersampling for any pixel
// that spans multiple surfaces, materials or the silhouette.
@compute @workgroup_size(8, 8)
fn denoise(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.width || gid.y >= p.rows) { return; }
  let idx = gid.y * p.width + gid.x;
  let g = guide[idx];
  let c = radiance[idx];
  if (g.w < 0.0) { filtered[idx] = c; return; }
  let stride = i32(p.step);
  let sigma = 0.055 + 0.18 * min(1.0, peak(c.rgb));
  let scale = select(0.065, 0.44, stride > 1);
  let center = bitcast<f32>(rgba[idx]);
  let depth = select(center, 1.0, p.orthographic > 0.0);
  let footprint = max(p.epsilon, 2.0 * length(p.right) * depth / f32(p.width));
  var sum = vec4f(0);
  var total = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let q = vec2i(gid.xy) + vec2i(x, y) * stride;
      if (any(q < vec2i(0)) || any(q >= vec2i(i32(p.width), i32(p.rows)))) { continue; }
      let other = u32(q.y) * p.width + u32(q.x);
      let f = guide[other];
      if (f.w != g.w) { continue; }
      let b = radiance[other];
      let delta = c.rgb - b.rgb;
      // Keep silhouettes behind translucent surfaces sharp.
      let alphaDelta = c.a - b.a;
      let dist = (bitcast<f32>(rgba[other]) - center) / (footprint * f32(stride) * 6.0);
      let edge = saturate(dot(g.xyz, f.xyz));
      let w = exp(-0.42 * f32(x*x + y*y) - (1.0 - edge) * 85.0 - dist*dist - 75.0 * alphaDelta * alphaDelta
                  - dot(delta, delta) * scale / (sigma * sigma));
      sum += b * w;
      total += w;
    }
  }
  filtered[idx] = sum / max(0.0001, total);
}

// Match the local renderer's neutral tone mapping and sRGB output.
fn neutral(rgb: vec3f) -> vec3f {
  let x = -peak(-rgb);
  var c = rgb - select(0.04, x - 6.25 * x * x, x < 0.08);
  let m = peak(c);
  if (m < 0.76) { return c; }
  let h = 1.0 - 0.0576 / (m - 0.52);
  c *= h / m;
  return mix(c, vec3f(h), 1.0 - 1.0 / (1.0 + 0.15 * (m - h)));
}

@compute @workgroup_size(8, 8)
fn encode(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= p.width || gid.y >= p.rows) { return; }
  let idx = gid.y * p.width + gid.x;
  // Filter premultiplied samples, then tone map and save straight RGB.
  let pixel = radiance[idx];
  let c = max(neutral(pixel.rgb / max(pixel.a, 1e-6)), vec3f(0));
  let srgb = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c < vec3f(0.0031308));
  rgba[idx] = pack4x8unorm(vec4f(srgb, pixel.a));
}
