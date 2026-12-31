import { signal } from '@preact/signals-core'
import type { KclGeometryService } from '@src/lib/kcl/execution/inspectGeometry'
import { watchWorkshopModel } from '@src/lib/playground/registry/workshopModel'
import { watchWorkshopSources } from '@src/lib/playground/registry/workshopSources'
import { workshopGeometry } from '@src/lib/playground/workshopGeometry'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import { expect, it, onTestFinished, vi } from 'vitest'

vi.mock('@src/lib/playground/workshopGeometry', () => ({
  workshopGeometry: vi.fn(),
}))
vi.mock('@src/lib/playground/registry/workshopSources', () => ({
  watchWorkshopSources: vi.fn(),
}))

function setup() {
  const token = signal('first')
  const wasm = Promise.resolve({
    relevant_file_extensions: () => ['kcl'],
  } as ModuleType)
  const capture = vi.fn(async () => ({
    src: 'd/main.kcl',
    files: new Map([['d/main.kcl', new Uint8Array([1])]]),
  }))
  const dispose = vi.fn()
  const watch = vi
    .mocked(watchWorkshopSources)
    .mockReset()
    .mockReturnValue({ capture, dispose })
  const geometry = {
    positions: new Float32Array(9),
    normals: new Float32Array(9),
    colors: new Float32Array(9),
  }
  const parse = vi
    .mocked(workshopGeometry)
    .mockReset()
    .mockResolvedValue(geometry)
  const exportGlb = vi
    .fn<NonNullable<KclGeometryService['exportGlb']>>()
    .mockResolvedValue(new Uint8Array([1]))
  const report = vi.fn()
  const current = vi.fn(() => true)
  const stop = watchWorkshopModel(
    {
      geometry: signal({ inspect: vi.fn(), exportGlb }),
      editors: signal(undefined),
      save: signal(undefined),
      wasm: signal(wasm),
      signedIn: () => !!token.value,
    },
    {
      root: 'd',
      src: 'd/main.kcl',
      files: {} as FileOperationsRegistryService,
    },
    current,
    report
  )
  onTestFinished(stop)
  const change = () => watch.mock.calls.at(-1)?.[1]()
  return {
    token,
    change,
    report,
    exportGlb,
    stop,
    dispose,
    parse,
    geometry,
    current,
  }
}

it('only publishes the newest engine response and drops work on exit', async () => {
  const { change, report, exportGlb, stop, dispose, parse, geometry } = setup()
  const older = Promise.withResolvers<Uint8Array>()
  exportGlb.mockReturnValueOnce(older.promise)
  await vi.waitFor(() => expect(exportGlb).toHaveBeenCalledOnce())
  change()
  expect(exportGlb.mock.calls[0][1].aborted).toBe(true)
  await vi.waitFor(() =>
    expect(report).toHaveBeenLastCalledWith({ state: 'ready', geometry })
  )
  older.resolve(new Uint8Array([2]))
  await older.promise
  expect(parse).toHaveBeenCalledOnce()
  stop()
  expect(dispose).toHaveBeenCalledOnce()
  expect(exportGlb.mock.calls[1][1].aborted).toBe(true)
  expect(report.mock.calls.map(([r]) => r.state)).toEqual([
    'loading',
    'loading',
    'ready',
  ])
})

it('recovers on the next edit and retires captures when credentials change', async () => {
  const { change, report, exportGlb, token, dispose, current } = setup()
  exportGlb.mockRejectedValueOnce(new Error('Bad sketch'))
  await vi.waitFor(() => expect(report.mock.lastCall?.[0].state).toBe('error'))
  change()
  await vi.waitFor(() => expect(report.mock.lastCall?.[0].state).toBe('ready'))
  token.value = 'next'
  expect(dispose).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(exportGlb).toHaveBeenCalledTimes(3))
  current.mockReturnValue(false)
  change()
  expect(exportGlb).toHaveBeenCalledTimes(3)
})
