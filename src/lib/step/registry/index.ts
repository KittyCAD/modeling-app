import { stepSnapshot, version } from '@src/lib/step/snapshot'
import { contribute, factory } from 'plankton'
import {
  editorReadOnlyPoliciesFacet,
  observations as editorInputs,
} from '@src/lib/editors/registry/contract'
import {
  defineExecutorCapability,
  executorCapabilityFacet,
} from '@src/lib/executors/registry/contract'
import { sceneFactory } from '@src/lib/kcl/registry/scene'
import { getRelativePathIfContained } from '@src/lib/paths'
import {
  sceneSourcesFacet,
  type SceneSource,
} from '@src/lib/viewer/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { isStepFileExtension } from '@src/lib/fileExtensions'

const matches = ({ src }: { src: string }) =>
  isStepFileExtension(fsZds.extname(src).slice(1))

export default factory({
  key: 'step.preview',
  dependencies: { openScene: sceneFactory, editors: editorInputs },
  create: ({ openScene, editors }) => {
    const capability = defineExecutorCapability({
      id: 'step.preview',
      matches,
      revision: ({ editor }) =>
        editors.editorsService.current.value?.openingFor(editor)?.project.value
          .contents,
      async execute(_contents, { editor, src, signal }) {
        const owner = () =>
          editors.editorsService.current.peek()?.openingFor(editor)
        const opening = owner()
        const tree = opening?.project.peek().contents
        const path = tree && getRelativePathIfContained(tree.path, src)
        if (!opening || !tree || !path)
          return new Error('Open a project STEP file to preview it.')
        const cancelled = () =>
          signal.aborted ||
          opening.signal.aborted ||
          owner() !== opening ||
          editor.src.peek() !== src ||
          opening.project.peek().contents !== tree
        if (cancelled()) return new Error('STEP preview was cancelled.')
        try {
          const bytes = await opening.files.readBytes(path)
          if (cancelled()) return new Error('STEP preview was cancelled.')
          return { sources: stepSnapshot(bytes, 'mesh') }
        } catch (cause) {
          return new Error('Unable to read the STEP file.', { cause })
        }
      },
    })
    const sceneSource: SceneSource = {
      id: 'step',
      matches,
      open: (host) => openScene(host, capability, version),
    }
    return {
      items: [
        contribute(executorCapabilityFacet, () => capability),
        contribute(sceneSourcesFacet, () => sceneSource),
        contribute(editorReadOnlyPoliciesFacet, () => ({
          id: 'step.preview',
          matches,
          readOnly: () => true,
        })),
      ],
    }
  },
})
