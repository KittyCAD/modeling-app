import '@src/lib/projectSession/next/testFeature'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { Registry, plugins, slot, factory } from 'plankton'
import { expect, it, vi } from 'vitest'
import { matchesEditor } from '@src/lib/editors/matching'
import {
  editorViewsFacet,
  editorReadOnlyPoliciesFacet,
} from '@src/lib/editors/registry/contract'
import { dfmPlugin, dfmZoo } from '@src/lib/kcl/dfm/registry'
import { createKclExecution } from '@src/lib/kcl/execution/executor'
import {
  configurationToSettingsPayload,
  settingsPayloadToConfiguration,
} from '@src/lib/settings/settingsUtils'
import { settingsFacet } from '@src/registry/contracts/settings'
import { signal } from '@preact/signals-core'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: () => true }))
vi.mock('@src/lib/kcl/scene/open', () => ({
  openKclGeometryExecution: vi.fn(),
}))
vi.mock('@src/lib/kcl/execution/nativeInputs', () => ({
  readKclVersion: vi.fn(),
}))
vi.mock('@src/lib/kcl/dfm/DfmView', () => ({ DfmView: () => null }))

it('withdraws KCL inspection with Zoo and keeps binary content read-only across plugin toggles', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const registry = new Registry()
  const unused = () => {
    throw new Error('Discovery must not execute a model')
  }
  const extension = dfmPlugin(
    factory({
      create: () => ({
        exports: {
          ...createKclExecution(unused),
          getSettings: unused,
          getExecutors: unused,
          getWasm: unused,
          getToken: unused,
          nativeSettings: {
            executeRevision: signal(''),
          } as SceneExecutionSettings,
        },
      }),
    })
  )
  const engine = slot([dfmZoo])
  const views = (src: string, languageId: string) =>
    registry
      .get(editorViewsFacet)
      .filter((view) =>
        matchesEditor(view.matches, { src, contents: '', languageId })
      )
      .map((view) => view.id)
  try {
    await registry.configure([engine, extension])
    const { dfmAutoRender } = registry.get(settingsFacet).modeling
    expect(dfmAutoRender.createSetting().currentSignal.value).toBe(false)
    const configuration = settingsPayloadToConfiguration(
      { modeling: { dfmAutoRender: true } },
      registry.get(settingsFacet)
    )
    expect(configuration.settings?.modeling).toMatchObject({
      dfm_auto_render: true,
    })
    expect(
      configurationToSettingsPayload(configuration, registry.get(settingsFacet))
        .modeling?.dfmAutoRender
    ).toBe(true)
    const controller = registry.required(registry.get(plugins)[0].service)
    expect(views('model.3dm', 'rhino')).toEqual([])
    await controller.enable()
    expect(views('model.3dm', 'rhino')).toEqual(['rhino.dfm'])
    expect(views('part.kcl', 'kcl')).toEqual(['kcl.dfm'])
    await registry.replace(engine, [])
    expect(views('part.kcl', 'kcl')).toEqual([])
    expect(views('model.3dm', 'rhino')).toEqual(['rhino.dfm'])
    await controller.disable()
    expect(views('model.3dm', 'rhino')).toEqual([])
    const [policy] = registry.get(editorReadOnlyPoliciesFacet)
    expect(
      policy.readOnly.value &&
        matchesEditor(policy.matches, { src: 'part.3dm', contents: '' })
    ).toBe(true)
  } finally {
    await registry.dispose()
  }
})
