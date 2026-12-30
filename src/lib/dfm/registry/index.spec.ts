import { signal } from '@preact/signals-core'
import inspector from '@src/lib/dfm/registry'
import editorsExtension from '@src/lib/editors/registry'
import { editorsService } from '@src/lib/editors/registry/contract'
import { presentation, requireSuccess } from '@src/lib/editors/testViews'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import {
  type UserFeaturesRegistryService,
  userFeaturesService,
} from '@src/registry/contracts/userFeatures'
import { provide, Registry } from 'plankton'
import { expect, it, onTestFinished } from 'vitest'

it('adds and removes the file Area with dfm_review access', async () => {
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
  expect(available()).not.toContain(id)
  enabled.value = true
  await waitForProjectShellSettled(registry)
  requireSuccess(editors.selectArea(group.id, id))
  expect(editors.areaState(group).value.binding.type).toBe('ready')
  enabled.value = false
  await waitForProjectShellSettled(registry)
  expect(available()).not.toContain(id)
  enabled.value = true
  await waitForProjectShellSettled(registry)
  expect(available()).toContain(id)
})
