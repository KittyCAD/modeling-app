import env from '@src/env'
import * as endpoint from '@src/lib/engineConnection/endpoint'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { captureDetachedKclThumbnail } from '@src/lib/kcl/scene/open'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { Themes } from '@src/lib/theme'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { expect, it, vi } from 'vitest'

// One-time comparison for review. Only the old control requests a GPU.
const cylinder = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  perimeter = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([perimeter.center, ORIGIN])
  radius(perimeter) == 10mm
  horizontal([perimeter.center, perimeter.start])
}
body = extrude(region(segments = [profile.perimeter]), length = 22mm)
`
const block = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  a = line(start = [0mm, 0mm], end = [36mm, 0mm])
  b = line(start = [36mm, 0mm], end = [36mm, 15mm])
  c = line(start = [36mm, 15mm], end = [0mm, 15mm])
  d = line(start = [0mm, 15mm], end = [0mm, 0mm])
}
body = extrude(region(segments = [profile.a, profile.b, profile.c, profile.d]), length = 7mm)
  |> appearance(color = "#E56727")
`
const disc =
  cylinder.replace('22mm', '5mm') + '  |> appearance(color = "#2792CC")\n'
it.each(Object.entries({ cylinder, block, disc }))(
  'compares detached thumbnails on both pools for %s',
  async (name, code) => {
    await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
    const wasm = loadAndInitialiseWasmInstance(
      'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
    )
    const settings = createTestSettings()
    settings.current.peek().app.theme.user =
      name === 'disc' ? Themes.Dark : Themes.Light
    settings.current.peek().modeling.cameraProjection.user =
      name === 'disc' ? 'orthographic' : 'perspective'
    const src = '/main.kcl'
    async function capture() {
      const bytes = await captureDetachedKclThumbnail({
        settings,
        token: env().VITE_ZOO_API_TOKEN ?? '',
        wasm,
        signal: AbortSignal.timeout(30000),
        kclVersion: '3.0',
        src,
        files: new Map([[src, new TextEncoder().encode(code)]]),
      })
      if (!bytes) throw new Error('Thumbnail is missing')
      const image = PNG.sync.read(Buffer.from(bytes))
      expect([image.width, image.height]).toEqual([1280, 720])
      return image
    }
    const cpu = await capture()
    const proto = ConnectionManager.prototype
    const original = endpoint.engineWebSocketURL
    // Restore the pre-change request and omit the new CPU startup command.
    const route = vi
      .spyOn(endpoint, 'engineWebSocketURL')
      .mockImplementationOnce((parameters) => {
        expect(parameters.geometry_only).toBe(true)
        return original({ ...parameters, geometry_only: undefined })
      })
    const send = vi
      .spyOn(proto, 'sendSceneCommand')
      .mockImplementationOnce(async (request) => {
        expect(request).toMatchObject({ cmd: { type: 'toggle_graphics' } })
        return {
          success: true,
          resp: {
            type: 'modeling',
            data: { modeling_response: { type: 'toggle_graphics', data: {} } },
          },
        }
      })
    const gpu = await capture().finally(() => {
      route.mockRestore()
      send.mockRestore()
    })
    const different = pixelmatch(gpu.data, cpu.data, null, 1280, 720, {
      threshold: 0.1,
      includeAA: true,
    })
    const bounds = (image: PNG) => {
      const { data, width, height } = image
      let left = width,
        top = height,
        right = 0,
        bottom = 0,
        count = 0
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4
          if (
            Math.max(...[0, 1, 2].map((c) => Math.abs(data[i + c] - data[c]))) <
            30
          )
            continue
          count++
          left = Math.min(left, x)
          top = Math.min(top, y)
          right = Math.max(right, x)
          bottom = Math.max(bottom, y)
        }
      }
      return { left, top, right, bottom, count }
    }
    let absoluteError = 0
    for (let i = 0; i < gpu.data.length; ++i) {
      absoluteError += Math.abs(gpu.data[i] - cpu.data[i])
    }
    const metrics = {
      name,
      different,
      meanError: absoluteError / gpu.data.length,
      cpu: bounds(cpu),
      gpu: bounds(gpu),
    }
    console.log('Thumbnail comparison', JSON.stringify(metrics))
    expect(metrics.cpu.count).toBeGreaterThan(10000)
    expect(metrics.gpu.count).toBeGreaterThan(10000)
    expect(different / (1280 * 720)).toBeLessThan(0.01)
  },
  80000
)
