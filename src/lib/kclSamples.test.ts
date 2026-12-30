import { downloadKclSample, everyKclSample } from '@src/lib/kclSamples'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('KCL samples', () => {
  it('gives each project sample a distinct name in the picker', () => {
    const titles = everyKclSample.map((sample) => sample.title)
    expect(new Set(titles).size).toBe(titles.length)
  })

  it.each([
    ['angle-gauge', 'Angle Gauge'],
    ['socket-head-cap-screw', 'Socket Head Cap Screw'],
  ])(
    'creates %s with the sample entrypoint at its root',
    async (slug, title) => {
      const code = `// ${title}\n`
      const fetchMock = vi.fn(async () => new Response(code))
      vi.stubGlobal('fetch', fetchMock)

      const downloadedSample = await downloadKclSample(`${slug}/main.kcl`)

      expect(fetchMock).toHaveBeenCalledWith(`/kcl-samples/${slug}/main.kcl`)
      expect(downloadedSample.sample.title).toBe(title)
      expect(downloadedSample.requestedProjectName).toBe(slug)
      expect(downloadedSample.initialProject.entrypointFilePath).toBe(
        'main.kcl'
      )
      expect(downloadedSample.initialProject.files).toEqual([
        {
          requestedFileName: 'main.kcl',
          requestedData: new TextEncoder().encode(code),
        },
      ])
    }
  )

  it('supports the relative asset URLs used by desktop', async () => {
    const fetchMock = vi.fn(async () => new Response('// Angle Gauge\n'))
    vi.stubGlobal('fetch', fetchMock)

    await downloadKclSample('angle-gauge/main.kcl', { assetUrlPrefix: '.' })

    expect(fetchMock).toHaveBeenCalledWith('./kcl-samples/angle-gauge/main.kcl')
  })

  it('rejects samples missing from the current catalog', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      downloadKclSample('telemetry-antenna/main.kcl')
    ).rejects.toThrow("Couldn't find KCL sample.")
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
