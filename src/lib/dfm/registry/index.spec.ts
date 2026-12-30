import { signal } from '@preact/signals-core'
import inspector from '@src/lib/dfm/registry'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import { workspaceChoices } from '@src/lib/workspaces/matching'
import { presets } from '@src/lib/workspaces/registry'
import { workspaceDefinitionsFacet } from '@src/lib/workspaces/registry/contract'
import {
  type UserFeaturesRegistryService,
  userFeaturesService,
} from '@src/registry/contracts/userFeatures'
import { provide, Registry } from 'plankton'
import { expect, it, onTestFinished } from 'vitest'

it('gates the DfM workspace and inspector together without replacing Design', async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const enabled = signal(false)
  const features = {
    has: (flag, fallback) => (flag === 'dfm_review' ? enabled.value : fallback),
  } satisfies Pick<UserFeaturesRegistryService, 'has'>
  await registry.configure([
    editorsExtension,
    inspector,
    provide(userFeaturesService, features as UserFeaturesRegistryService),
  ])
  const editors = registry.required(editorsService)
  const editor = requireSuccess(editors.openEditor('/main.kcl', ''))
  const group = presentation(editors, editor)
  const available = () =>
    editors.areaState(group).value.available.map((area) => area.id)
  const id = 'dfm.inspector'
  const choices = (file: string, preferred?: string) =>
    workspaceChoices(
      [...presets, ...registry.get(workspaceDefinitionsFacet)],
      {
        tab: {
          scope: 'project',
          project: { kind: 'local', path: '/parts' },
          file,
        },
        available: file.endsWith('.kcl') ? [{ id: 'kcl.modeling' }] : [],
      },
      preferred
    )
  const dfm = () => choices('main.kcl', 'dfm').workspace
  expect(dfm()?.label).toBe('Design')
  expect(available()).not.toContain(id)
  enabled.value = true
  await waitForProjectShellSettled(registry)
  expect(choices('main.kcl').workspace?.label).toBe('Design')
  expect(choices('notes.md', 'dfm').workspace?.label).toBe('Design')
  expect(dfm()).toMatchObject({
    label: 'DfM',
    layout: {
      kind: 'split',
      direction: 'horizontal',
      children: [
        { areaId: 'editors.code', collapsed: false },
        { areaId: 'kcl.modeling', collapsed: false },
        { areaId: id, collapsed: false },
        { areaId: 'ttc', collapsed: true },
      ],
    },
  })
  requireSuccess(editors.selectArea(group.id, id))
  expect(editors.areaState(group).value.binding.type).toBe('ready')
  enabled.value = false
  await waitForProjectShellSettled(registry)
  expect(dfm()?.label).toBe('Design')
  expect(available()).not.toContain(id)
  enabled.value = true
  await waitForProjectShellSettled(registry)
  expect(available()).toContain(id)
  expect(dfm()?.label).toBe('DfM')
})
