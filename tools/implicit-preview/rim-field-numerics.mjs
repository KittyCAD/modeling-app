// Compute numerical probes of the real packed rim texture and WGSL field.
import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const input = process.argv[2]
assert(input, 'Usage: rim-field-numerics.mjs RIM-FIELD-JSON')
const snapshot = JSON.parse(await readFile(input, 'utf8'))
const [body] = snapshot.version === 1 ? [snapshot] : snapshot.bodies
const [base, bore, rim] = body.nodes
assert.deepEqual(
  body.nodes.map(({ op }) => op),
  ['base', 'subtract', 'rim']
)
assert.deepEqual(body.bounds, [
  [-40, -25, 0],
  [40, 25, 12],
])
assert.equal(base.length, 12)
assert.equal(bore.curves[0][0], 'circle')
assert.deepEqual(rim.axis, [0, 0, 1])
assert.deepEqual(rim.origin, [-36, -22.5, 12 - rim.radius])
const boreRadius = bore.curves[0][2]
const major = boreRadius + rim.radius
assert.equal(rim.major, major)
const spine = 12 - rim.radius
const toolEnd = bore.origin[2] + bore.length * bore.normal[2]
const toolLow = Math.min(bore.origin[2], toolEnd)
const toolHigh = Math.max(bore.origin[2], toolEnd)
assert(toolLow < 0 && toolHigh > 12, 'Expected a through-cut')

const probes = []
for (const a of [0, Math.PI / 11, 1.3, Math.PI, 5.3]) {
  for (const r of [
    0,
    0.5 * boreRadius,
    boreRadius - 0.007,
    boreRadius + 0.007,
    boreRadius + 0.21 * rim.radius,
    boreRadius + 0.74 * rim.radius,
    major + 0.01,
    major + 0.5,
  ]) {
    for (const z of [
      -0.05,
      0.05,
      6,
      spine - 0.04,
      spine + 0.23 * rim.radius,
      spine + 0.63 * rim.radius,
      11.999,
      12.05,
    ]) {
      probes.push([-36 + r * Math.cos(a), -22.5 + r * Math.sin(a), z, 0])
    }
  }
}
const rays = [
  boreRadius + 0.02 * rim.radius,
  boreRadius + 0.3 * rim.radius,
  boreRadius + 0.9 * rim.radius,
  major + 0.1,
]
const points = [...probes, ...rays.map((r) => [-36 + r, -22.5, 12.1, 1])]

const address = new URL(process.env.ZDS_URL || 'http://127.0.0.1:15196')
assert(
  address.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
)
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  headless: false,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
})
try {
  const page = await browser.newPage()
  await page.route(address.origin + '/__rim-numerics', (route) =>
    route.fulfill({
      body: '<!doctype html><title>Rim field probes</title>',
      contentType: 'text/html',
    })
  )
  await page.goto(address.origin + '/__rim-numerics')
  const measured = await page.evaluate(
    async ({ snapshot, points }) => {
      const base = '/src/clientSideScene/localRenderer/implicit'
      const { packFieldScene } = await import(base + '/field.ts')
      const { default: shader } = await import(base + '/march.wgsl?raw')
      const { data, width } = packFieldScene(snapshot).bodies[0]
      const adapter = await navigator.gpu.requestAdapter()
      if (!adapter) throw Error('WebGPU is unavailable')
      const device = await adapter.requestDevice()
      try {
        const module = device.createShaderModule({
          code:
            shader.slice(shader.indexOf('\nfn field(')) +
            /* wgsl */ `
@group(0) @binding(0) var rows: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> points: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> answer: array<f32>;

@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) id: vec3u) {
    if id.x >= arrayLength(&points) { return; }
    let p = points[id.x];
    if p.w == 0.0 {
        answer[id.x] = field(rows, p.xyz, vec3f(0.0));
        return;
    }
    var t = 0.0;
    let ray = vec3f(0.0, 0.0, -1.0);
    for (var step = 0; step < 512; step++) {
        let d = field(rows, p.xyz + t * ray, ray);
        if abs(d) < 0.0005 {
            answer[id.x] = p.z - t;
            return;
        }
        t += abs(d);
    }
    answer[id.x] = -10000.0;
}
`,
        })
        const layout = device.createBindGroupLayout({
          entries: [
            {
              binding: 0,
              visibility: GPUShaderStage.COMPUTE,
              texture: { sampleType: 'unfilterable-float' },
            },
            {
              binding: 1,
              visibility: GPUShaderStage.COMPUTE,
              buffer: { type: 'read-only-storage' },
            },
            {
              binding: 2,
              visibility: GPUShaderStage.COMPUTE,
              buffer: { type: 'storage' },
            },
          ],
        })
        const pipeline = await device.createComputePipelineAsync({
          layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
          compute: { module, entryPoint: 'probe' },
        })
        const height = data.length / (4 * width)
        const texture = device.createTexture({
          size: [width, height],
          format: 'rgba32float',
          usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
        })
        device.queue.writeTexture(
          { texture },
          data,
          { bytesPerRow: width * 16 },
          [width, height]
        )
        const pointBuffer = device.createBuffer({
          size: points.length * 16,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        })
        device.queue.writeBuffer(
          pointBuffer,
          0,
          new Float32Array(points.flat())
        )
        const size = points.length * 4
        const output = device.createBuffer({
          size,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
        })
        const mapping = device.createBuffer({
          size,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        })
        const group = device.createBindGroup({
          layout,
          entries: [
            { binding: 0, resource: texture.createView() },
            { binding: 1, resource: { buffer: pointBuffer } },
            { binding: 2, resource: { buffer: output } },
          ],
        })
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, group)
        pass.dispatchWorkgroups(Math.ceil(points.length / 64))
        pass.end()
        encoder.copyBufferToBuffer(output, 0, mapping, 0, size)
        device.queue.submit([encoder.finish()])
        await mapping.mapAsync(GPUMapMode.READ)
        return Array.from(new Float32Array(mapping.getMappedRange()))
      } finally {
        device.destroy()
      }
    },
    { snapshot, points }
  )

  const signedProduct = (x, y) =>
    Math.hypot(Math.max(0, x), Math.max(0, y)) + Math.min(0, Math.max(x, y))
  let maxErrorMm = 0
  for (const [i, [x, y, z]] of probes.entries()) {
    const radial = Math.hypot(x + 36, y + 22.5)
    const box = signedProduct(
      signedProduct(Math.abs(x) - 40, Math.abs(y) - 25),
      Math.abs(z - 6) - 6
    )
    const cylinder = signedProduct(
      radial - boreRadius,
      Math.max(toolLow - z, z - toolHigh)
    )
    const trim =
      Math.hypot(Math.max(major - radial, 0), Math.max(z - spine, 0)) -
      rim.radius
    const oracle = Math.max(box, -cylinder, trim)
    const error = Math.abs(oracle - measured[i])
    maxErrorMm = Math.max(maxErrorMm, error)
    assert(
      error < 0.00005,
      JSON.stringify({ point: probes[i], oracle, shader: measured[i] })
    )
    if (z > 0 && z < 12) {
      const boundary =
        z <= spine
          ? boreRadius
          : major - Math.sqrt(rim.radius ** 2 - (z - spine) ** 2)
      if (Math.abs(radial - boundary) > 0.00005) {
        assert.equal(
          measured[i] < 0,
          radial > boundary,
          'Rounded-rim material sign'
        )
      }
    }
  }
  const rayHits = rays.map((radial, i) => {
    const radialGap = Math.max(major - radial, 0)
    const axial = (radius) => Math.sqrt(radius ** 2 - radialGap ** 2)
    const expected = spine + axial(rim.radius)
    const hit = measured[probes.length + i]
    // The viewport accepts |d| < 0.0005 mm. Convert that field tolerance to
    // an axial tolerance, since nearly tangent rays have a smaller gradient.
    const upper = Math.min(12.0005, spine + axial(rim.radius + 0.0005))
    assert(
      hit >= expected - 0.00005 && hit <= upper + 0.00005,
      JSON.stringify({ radial, expected, hit })
    )
    return { radial, expected, hit }
  })
  console.log(
    JSON.stringify({ probeCount: probes.length, maxErrorMm, rayHits }, null, 2)
  )
} finally {
  await browser.close()
}
