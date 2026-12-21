// The field() implementation is prepended from the production ray marcher.
struct Grid {
    low: vec4f,
    step: vec4f,
    cells: vec4u,
}

@group(0) @binding(0) var<uniform> grid: Grid;
@group(0) @binding(1) var rows: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> values: array<f32>;
@group(0) @binding(3) var<storage, read> triangles: array<i32>;
@group(0) @binding(4) var<storage, read_write> vertices: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> count: atomic<u32>;

const corners = array(
    vec3u(0, 0, 0), vec3u(1, 0, 0), vec3u(1, 1, 0), vec3u(0, 1, 0),
    vec3u(0, 0, 1), vec3u(1, 0, 1), vec3u(1, 1, 1), vec3u(0, 1, 1)
);
const edges = array(
    vec2u(0, 1), vec2u(1, 2), vec2u(2, 3), vec2u(3, 0),
    vec2u(4, 5), vec2u(5, 6), vec2u(6, 7), vec2u(7, 4),
    vec2u(0, 4), vec2u(1, 5), vec2u(2, 6), vec2u(3, 7)
);

fn point(p: vec3u) -> vec3f {
    return grid.low.xyz + vec3f(p + vec3u(0, 0, grid.cells.w)) * grid.step.xyz;
}

fn index(p: vec3u) -> u32 {
    let size = grid.cells.xyz + vec3u(1);
    return p.x + size.x * (p.y + size.y * p.z);
}

@compute @workgroup_size(4, 4, 4)
fn sample(@builtin(global_invocation_id) p: vec3u) {
    if any(p > grid.cells.xyz) { return; }
    values[index(p)] = field(rows, point(p), vec3f(0));
}

@compute @workgroup_size(4, 4, 4)
fn polygonize(@builtin(global_invocation_id) p: vec3u) {
    if any(p >= grid.cells.xyz) { return; }
    var distances: array<f32, 8>;
    var mask = 0u;
    for (var i = 0u; i < 8u; i++) {
        distances[i] = values[index(p + corners[i])];
        if distances[i] < 0 { mask |= 1u << i; }
    }
    if mask == 0u || mask == 255u { return; }
    let start = mask * 16u;
    var n = 0u;
    while n < 15u && triangles[start + n] >= 0 { n++; }
    let offset = atomicAdd(&count, n);
    if offset + n > arrayLength(&vertices) { return; }
    for (var i = 0u; i < n; i++) {
        let ends = edges[u32(triangles[start + i])];
        let a = distances[ends.x];
        let b = distances[ends.y];
        let v = mix(point(p + corners[ends.x]), point(p + corners[ends.y]), a / (a - b));
        vertices[offset + i] = vec4f(v.x, v.z, -v.y, 0) * 0.001;
    }
}
