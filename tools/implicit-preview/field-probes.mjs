import { strict as assert } from 'node:assert'
import { chromium } from '@playwright/test'

// A fourth coordinate of zero selects an ordinary field probe. One
// returns the height of the first hit on the downward axial ray.
export async function measureField(snapshot, points) {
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
    await page.route(address.origin + '/__field-numerics', (route) =>
      route.fulfill({
        body: '<!doctype html><title>Field probes</title>',
        contentType: 'text/html',
      })
    )
    await page.goto(address.origin + '/__field-numerics')
    return await page.evaluate(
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
  } finally {
    await browser.close()
  }
}
