import { contribute, factory } from 'plankton'
import { createElement, lazy } from 'react'
import { createFactoryForm, type FactoryForm } from '@src/lib/factory/jobs'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import {
  workspaceAreasFacet,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'

const FactoryArea = lazy(() => import('@src/lib/factory/FactoryArea'))

export const factoryArea = factory({
  create: () => {
    const forms = new Map<string, FactoryForm>()
    const lifetime = new AbortController()
    const formFor = (key: string) => {
      const existing = forms.get(key)
      if (existing) return existing
      const form = createFactoryForm()
      forms.set(key, form)
      return form
    }
    const area: AreaContribution = {
      id: 'factory.jobs',
      scope: 'project',
      label: 'Manufacturing',
      icon: 'model',
      Component: (props) =>
        createElement(FactoryArea, {
          ...props,
          formFor,
          lifetime: lifetime.signal,
        }),
    }
    return {
      items: [contribute(workspaceAreasFacet, () => area)],
      dispose: () => lifetime.abort(),
    }
  },
})

export default withProjectShellFeature(factoryArea, 'factory.areas')
