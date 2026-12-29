import { declaredSettings } from '@src/lib/personalPlugins/settings/schema'
import type { PersonalContributionAdapter } from '@src/lib/personalPlugins/registry/contributions'
import { settingsPagesFacet } from '@src/registry/contracts/settingsPages'
import { isErr } from '@src/lib/trap'
import { contribute } from 'plankton'

export const settingsContributionAdapter: PersonalContributionAdapter = {
  contract: 'settings@1',
  requiredPermissions: [],
  prepare: (_value, { namespace, manifest, owner, contributions }) => {
    const definition = declaredSettings(contributions)
    if (isErr(definition)) return definition
    if (!definition) return new Error('Missing settings declaration.')
    if (owner.kind === 'preview') return []
    return contribute(settingsPagesFacet, () => ({
      id: `${namespace}.settings`,
      title: manifest.name,
      owner,
      fields: definition.fields,
    }))
  },
}
