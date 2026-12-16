import { previewCommand } from '@src/lib/openCascade/previewCommand'
import { zookeeperCommandsFacet } from '@src/lib/zookeeper/registry/contract'
import type { LocalModelingBackend } from '@src/lib/kcl/scene/open'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import { computed } from '@preact/signals-core'
import { contribute, factory } from 'plankton'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import { kclExecutionSettingsFactory } from '@src/lib/kcl/scene/executionSettingsRegistry'
import projectSources from '@src/lib/projectSession/registry/sources'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { kclEnginesFacet } from '@src/lib/kcl/registry/engines'
import { isErr } from '@src/lib/trap'

const extension = factory({
  dependencies: {
    wasm: wasmInputs,
    settings: kclExecutionSettingsFactory,
    sources: projectSources,
  },
  create: ({ wasm, settings, sources }) => {
    let kernel: Promise<OpenCascadeInstance> | undefined
    const capability = defineExecutorCapability({
      id: 'kcl.openCascade.volume',
      matches: '.kcl',
      revision: computed(() => [
        sources.revision.value,
        settings.executeRevision.value,
      ]),
      async execute(contents, { src, signal }) {
        const kcl = wasm.wasmPromiseFacet.value
        if (!kcl) return new Error('KCL runtime unavailable')
        const config = settings.configuration.peek()
        const snapshot = await sources.capture({
          document: { src, contents },
          unnamedPath: 'main.kcl',
          signal,
          include: (path) => path.toLowerCase().endsWith('.kcl'),
        })
        if (isErr(snapshot)) return snapshot
        signal.throwIfAborted()
        const [{ executeWithOpenCascade }, { loadOpenCascade }] =
          await Promise.all([
            import('@src/lib/openCascade/execute'),
            import('@src/lib/openCascade/load'),
          ])
        signal.throwIfAborted()
        kernel ??= loadOpenCascade().catch((error) => {
          kernel = undefined
          return Promise.reject(error)
        })
        return executeWithOpenCascade(
          snapshot,
          kcl,
          await kernel,
          config,
          signal
        )
      },
    })
    const snapshot = previewCommand(() => settings.configuration.peek(), true)
    const preview = previewCommand(() => settings.configuration.peek())
    return {
      items: [
        contribute(executorCapabilityFacet, () => capability),
        contribute(zookeeperCommandsFacet, () => preview),
        contribute(zookeeperCommandsFacet, () => snapshot),
      ],
    }
  },
})
const engine = {
  id: 'opencascade',
  label: 'OpenCascade',
  items: [extension],
  backend: async (settings, signal) => {
    const { openBackend } = await import('@src/lib/openCascade/backend')
    return openBackend(settings, signal)
  },
} satisfies {
  id: string
  label: string
  items: (typeof extension)[]
  backend: LocalModelingBackend
}
export default contribute(kclEnginesFacet, () => engine)
