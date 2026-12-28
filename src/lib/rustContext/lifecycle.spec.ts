import { encode } from '@msgpack/msgpack'
import type { ApiFile } from '@rust/kcl-lib/bindings/FrontendApi'
import { assertParse } from '@src/lang/wasm'
import { Connection } from '@src/lib/engineConnection/connection'
import {
  buildTheWorldAndConnectToEngine,
  buildTheWorldAndNoEngineConnection,
} from '@src/unitTestUtils'
import { parse as parseUuid } from 'uuid'
import { describe, expect, it, vi } from 'vitest'

it('keeps cached model variables after a rejected draft', async () => {
  const { rustContext, instance, engineCommandManager } =
    await buildTheWorldAndNoEngineConnection()
  const program = (height: string) =>
    assertParse(
      `@settings(kclVersion = 3.0)
fn helper(size) { return size }
fn post(height) { return height * 2 }
pillar = post(height = ${height})`,
      instance
    )
  const readPillar = async () => {
    const result = await rustContext.executeMock(
      assertParse('@settings(kclVersion = 3.0)\ncurrent = pillar', instance),
      {}
    )
    return result.variables.current
  }
  try {
    await rustContext.executeMock(program('10mm'), {}, undefined, false)
    expect(await readPillar()).toMatchObject({ value: 20 })
    const error = await rustContext.validateProgram(
      program('helper(size = 20mm, typo = 1)')
    )
    expect(error?.message).toContain('`typo` is not an argument')
    expect(await readPillar()).toMatchObject({ value: 20 })
  } finally {
    engineCommandManager.tearDown({
      route: 'user-requested',
      initiatedBy: 'client',
    })
  }
})

it.each(['success', 'denial'])(
  'preserves SolidWorks %s through the modeling socket and Wasm',
  async (outcome) => {
    const world = await buildTheWorldAndNoEngineConnection()
    const { engineCommandManager, rustContext } = world
    const supportMessage =
      "SolidWorks export isn't enabled for this account or organization. Contact Zoo Support to request access."
    const part = {
      name: 'part.sldprt',
      contents: new Uint8Array([0, 128, 255]),
    }
    const handleMessage = engineCommandManager.createMessageHandler()
    const connection = new Connection({
      url: 'ws://localhost/modeling-test',
      token: 'test-token',
      handleOnDataChannelMessage: vi.fn(),
      recordShutdownTrigger: () => false,
      tearDownManager: vi.fn(),
      rejectPendingCommand: vi.fn(),
      handleMessage,
      getCloudProjectId: () => undefined,
    })
    const send = vi.spyOn(connection, 'send').mockImplementation((request) => {
      if (request.type !== 'modeling_cmd_req') {
        expect.fail('Expected a standalone modeling command')
      }
      const request_id = parseUuid(request.cmd_id)
      const response =
        outcome === 'success'
          ? {
              request_id,
              success: true,
              resp: { type: 'export', data: { files: [part] } },
            }
          : {
              request_id,
              success: false,
              errors: [
                { error_code: 'feature_disabled', message: supportMessage },
              ],
            }
      const data = Uint8Array.from(encode(response)).buffer
      handleMessage(new MessageEvent('message', { data }))
    })
    engineCommandManager.connection = connection
    const source = {
      entrypoint: 'main.kcl',
      files: [
        {
          path: 'main.kcl',
          contents: Array.from(
            new TextEncoder().encode(
              '@settings(kclVersion = 3.0)\nmodelLength = 5mm\n'
            )
          ),
        },
      ],
    }

    try {
      const exportResult = rustContext.exportSolidWorks(
        { type: 'sldprt' },
        {},
        source
      )
      if (outcome === 'success') {
        await expect(exportResult).resolves.toEqual([part])
      } else {
        await expect(exportResult).rejects.toThrow(supportMessage)
      }
      expect(send).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          cmd: expect.objectContaining({
            type: 'export3d',
            format: { type: 'sldprt' },
            kcl_source: source,
          }),
        })
      )
    } finally {
      engineCommandManager.tearDown({
        route: 'user-requested',
        initiatedBy: 'client',
      })
      world.kclManager.close()
      rustContext.destroy()
      world.commandBarActor.stop()
      world.settingsActor.stop()
    }
  }
)

const modelCode = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
radiusValue = 10mm
height = 5mm
profile = sketch(on = XY) {
  perimeter = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([perimeter.center, ORIGIN])
  radius(perimeter) == radiusValue
  horizontal([perimeter.center, perimeter.start])
}
body = extrude(region(segments = [profile.perimeter]), length = height)
`

// Real operation callbacks place each file change during native execution,
// without replacing the Wasm transport or inserting a timing delay.
describe('RustContext default plane publication', () => {
  it.each(['add', 'update'])(
    'keeps initial default planes when an unrelated file changes during execution: %s',
    async (mutation) => {
      const world = await buildTheWorldAndConnectToEngine({
        webrtc: false,
        geometryOnly: true,
      })
      const { rustContext, engineCommandManager, instance } = world
      try {
        const main: ApiFile = {
          id: 0,
          path: '/plane-publication/main.kcl',
          text: modelCode,
        }
        const other: ApiFile = {
          id: 1,
          path: '/plane-publication/unrelated.kcl',
          text: 'unrelatedValue = 1\n',
        }
        await rustContext.sendOpenProject(main.path, [main, other])
        expect(rustContext.defaultPlanes).toBeNull()

        let change: Promise<void> | undefined
        const outcome = await rustContext.execute(
          assertParse(modelCode, instance),
          {},
          main.path,
          {
            onOperation() {
              if (change) return
              change =
                mutation === 'add'
                  ? rustContext.sendAddFile({
                      id: 2,
                      path: '/plane-publication/added.kcl',
                      text: 'addedValue = 2\n',
                    })
                  : rustContext.sendUpdateFile(other.id, 'unrelatedValue = 2\n')
            },
          }
        )
        expect(change).toBeDefined()
        await change
        expect(outcome.variables.body?.type).toBe('Solid')
        expect(outcome.defaultPlanes).not.toBeNull()
        expect(rustContext.defaultPlanes).toEqual(outcome.defaultPlanes)
      } finally {
        engineCommandManager.tearDown({
          route: 'user-requested',
          initiatedBy: 'client',
        })
        world.kclManager.close()
        rustContext.destroy()
        world.commandBarActor.stop()
        world.settingsActor.stop()
      }
    },
    30_000
  )
})
