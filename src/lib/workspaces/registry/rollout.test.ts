import { settingsFacet } from '@src/registry/contracts/settings'
import { signal } from '@preact/signals-core'
import { Registry, contribute } from 'plankton'
import { expect, it, onTestFinished, vi } from 'vitest'
import { userFeaturesExtension } from '@src/registry/extensions/userFeatures'
import * as features from '@src/machines/userFeaturesMachine'
import { waitForProjectShellSettled } from '@src/lib/projectSession/next/feature'
import rollout, { presets } from '@src/lib/workspaces/registry'
import {
  workspaceShellFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'

it('keeps the pane shell until rollout and restores it on revocation even with other presets installed', async () => {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const granted = signal(false)
  const has = vi
    .spyOn(features, 'userFeaturesContextHas')
    .mockImplementation((_, key, fallback) =>
      key === 'zds_project_shell_refactor' ? granted.value : fallback
    )
  onTestFinished(() => has.mockRestore())
  await registry.configure([
    userFeaturesExtension,
    contribute(workspaceDefinitionsFacet, () => presets[0]),
    rollout,
  ])
  const signalForTest = new AbortController().signal
  for (const enabled of [false, true, false]) {
    granted.value = enabled
    await waitForProjectShellSettled(registry, signalForTest)
    expect(
      registry.get(settingsFacet).layout.workspaces.createSetting().title
    ).toBe('Manage Workspaces')
    expect(registry.get(workspaceShellFacet)).toBe(enabled)
    expect(registry.get(workspaceDefinitionsFacet)).toHaveLength(
      enabled ? presets.length + 1 : 1
    )
  }
})
