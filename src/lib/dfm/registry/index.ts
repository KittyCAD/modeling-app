import { computed } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { createElement, useMemo } from 'react'
import { contribute, factory } from 'plankton'
import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import { workspaceAreasFacet } from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { withProjectShellFeature } from '@src/lib/projectSession/next/feature'
import { runtimeService } from '@src/registry/contracts/runtime'
import { observeService } from '@src/registry/inputs'
import { DfmArea } from '@src/lib/dfm/DfmArea'
import { bindDfmSource } from '@src/lib/dfm/source'

export const dfmAreaExtension = factory({
  dependencies: {
    views: observeService(modelingViewContextsService),
    runtime: observeService(runtimeService),
    auth: authInputs,
  },
  create: ({ views, runtime, auth }) => {
    const area = defineEditorArea(({ instance }) => {
      let key = 0
      const view = computed(() => views.current.value?.value.get(instance))
      const connected = computed(() => {
        const scene = view.value?.session.resource.value
        // Read the connection's state without rebuilding the review for ping updates.
        void scene?.engineHealth.value.immediateState
        return scene?.isConnected() ?? false
      })
      const token = () => auth.authService.current.value?.token.value
      const baseUrl = () => runtime.current.value?.current.value.apiBaseUrl
      return computed(() => {
        const id = ++key
        const owner = view.value
        const scene = owner?.session.resource.value
        const execution = owner?.viewExecution.state.value
        const model = scene?.selection.model.value
        const credentials = token()
        const url = baseUrl()
        if (!owner || !scene)
          return {
            key: id,
            unavailable: 'Open a Modeling Area for this file to run a review.',
          }
        if (!connected.value)
          return {
            key: id,
            unavailable: 'Wait for the Modeling Area to connect.',
          }
        if (
          !execution?.result ||
          execution.running ||
          execution.stale ||
          execution.error ||
          !model
        )
          return {
            key: id,
            unavailable: 'Render the latest model to run a review.',
          }
        if (!credentials)
          return {
            key: id,
            unavailable: 'Sign in to run a manufacturing review.',
          }

        const isCurrent = () =>
          owner === view.peek() &&
          owner.session.resource.peek() === scene &&
          owner.viewExecution.state.peek() === execution &&
          scene.selection.model.peek() === model &&
          credentials === token() &&
          url === baseUrl() &&
          scene.isConnected()
        return {
          key: id,
          createSource: bindDfmSource(scene, credentials, url, isCurrent),
        }
      })
    })({
      id: 'dfm.review',
      label: 'DfM',
      icon: 'ruler',
      matches: ({ languageId }) => languageId === 'kcl',
      Component: function DfmReviewArea({ active, context }) {
        useSignals()
        const { key, createSource, unavailable } = context.value
        const source = useMemo(() => createSource?.(), [createSource])
        if (!active) return null
        return createElement(DfmArea, { key, source, unavailable })
      },
    })
    return { items: [contribute(workspaceAreasFacet, () => area)] }
  },
})

export default withProjectShellFeature(dfmAreaExtension, 'dfm.areas')
