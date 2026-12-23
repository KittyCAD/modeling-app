import {
  engineSceneRuntimeExtensionsSlot,
  engineSceneStreamClassNamesFacet,
  engineSceneStreamLayersFacet,
  mergeEngineSceneClassNames,
} from '@src/registry/contracts/engineScene'
import {
  ZOODLE_BRUSH_SIZE_DEFAULT_PX,
  ZOODLE_BRUSH_SIZE_MAX_PX,
  ZOODLE_BRUSH_SIZE_MIN_PX,
  zoodleService,
} from '@src/registry/contracts/zoodle'
import { factory as defineFactory, Registry } from 'plankton'
import { describe, expect, it, vi } from 'vitest'
import engineSceneExtension from '@src/registry/extensions/engineScene'
import { activateZoodleRuntimeExtension } from '@src/lib/zoodle/registry/runtime'

describe('zoodle runtime extension', () => {
  it('insets the engine stream while Zoodle is active', async () => {
    const registry = new Registry()
    await registry.configure([
      engineSceneExtension,
      defineFactory({
        ...engineSceneRuntimeExtensionsSlot,
        create: () => ({
          items: [],
        }),
      }),
    ])
    await activateZoodleRuntimeExtension(registry, {
      imageDataUrl: 'data:image/png;base64,aGVsbG8=',
      onCancel: vi.fn(),
      onAttach: vi.fn(),
      captureImageRef: null,
    })

    expect(registry.get(engineSceneStreamLayersFacet)).toHaveLength(1)
    expect(
      mergeEngineSceneClassNames(registry.get(engineSceneStreamClassNamesFacet))
    ).toBe(
      'absolute inset-4 z-20 rounded-lg before:content-[""] before:absolute before:-inset-4 before:bg-ml-green'
    )
  })
  it('only releases the layer installed by that session', async () => {
    const registry = new Registry()
    await registry.configure([
      engineSceneExtension,
      defineFactory({
        ...engineSceneRuntimeExtensionsSlot,
        create: () => ({ items: [] }),
      }),
    ])
    try {
      const session = {
        imageDataUrl: 'data:image/png;base64,aGVsbG8=',
        onCancel: vi.fn(),
        onAttach: vi.fn(),
        captureImageRef: null,
      }
      const releaseA = await activateZoodleRuntimeExtension(registry, session)
      const releaseB = await activateZoodleRuntimeExtension(registry, session)
      await releaseA()
      expect(registry.get(engineSceneStreamLayersFacet)).toHaveLength(1)
      await releaseB()
      expect(registry.get(engineSceneStreamLayersFacet)).toHaveLength(0)
    } finally {
      await registry.dispose()
    }
  })
  it('provides a session-scoped Zoodle tool service', async () => {
    const registry = new Registry()
    await registry.configure([
      engineSceneExtension,
      defineFactory({
        ...engineSceneRuntimeExtensionsSlot,
        create: () => ({
          items: [],
        }),
      }),
    ])
    await activateZoodleRuntimeExtension(registry, {
      imageDataUrl: 'data:image/png;base64,aGVsbG8=',
      onCancel: vi.fn(),
      onAttach: vi.fn(),
      captureImageRef: null,
    })
    const zoodle = registry.required(zoodleService)
    expect(zoodle.activeToolKey.value).toBe('drawOrange')
    expect(zoodle.brushSize.value).toBe(ZOODLE_BRUSH_SIZE_DEFAULT_PX)
    expect(zoodle.toolDefinitions.drawOrange).toMatchObject({
      type: 'draw',
      color: '#ff8800',
    })
    expect(zoodle.toolDefinitions.drawZooBlue).toMatchObject({
      type: 'draw',
      color: 'currentColor',
      colorClassName: 'text-primary',
    })
    expect(zoodle.toolDefinitions.drawDefault).toMatchObject({
      type: 'draw',
      color: 'currentColor',
      colorClassName: 'text-default',
    })
    expect(zoodle.toolDefinitions.erase).toMatchObject({
      type: 'erase',
      lineWidthMultiplier: 4,
    })

    zoodle.equipTool('erase')

    expect(zoodle.activeToolKey.value).toBe('erase')

    zoodle.setBrushSize(ZOODLE_BRUSH_SIZE_MAX_PX + 1)
    expect(zoodle.brushSize.value).toBe(ZOODLE_BRUSH_SIZE_MAX_PX)

    zoodle.setBrushSize(ZOODLE_BRUSH_SIZE_MIN_PX - 1)
    expect(zoodle.brushSize.value).toBe(ZOODLE_BRUSH_SIZE_MIN_PX)
  })
})
