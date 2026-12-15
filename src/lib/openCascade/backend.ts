import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type { LocalModelingBackend } from '@src/lib/kcl/scene/open'
import {
  entityReferenceKey,
  getEntityRefId,
} from '@src/lib/kcl/scene/entityReference'
import { measure } from '@src/lib/openCascade/measurements'
import type { OpenCascadeInstance } from 'replicad-opencascadejs'
import { createOcctEngine } from '@src/lib/openCascade/engine'
import { exportGeometry } from '@src/lib/openCascade/execute'
import { loadOpenCascade } from '@src/lib/openCascade/load'

/** Scene commands go through the shared GPU picker. OpenCascade owns the selected geometry IDs. */
class LocalCommands extends ConnectionManager {
  constructor(
    deps: ConstructorParameters<typeof ConnectionManager>[0],
    private readonly oc: OpenCascadeInstance,
    private readonly occt: ReturnType<typeof createOcctEngine>
  ) {
    super(deps)
    // The native session is live when this manager is constructed. Modeling
    // edits check started before re-executing the document in that session.
    this.started = true
  }
  geometry?: Exclude<ReturnType<typeof exportGeometry>, Error>
  selected = new Set<string>()
  override get geometryOnly() {
    return true
  }
  override get isReady() {
    return this.started
  }
  override async sendSceneCommand(
    ...args: Parameters<ConnectionManager['sendSceneCommand']>
  ): ReturnType<ConnectionManager['sendSceneCommand']> {
    const [request] = args
    if (request.type === 'modeling_cmd_req') {
      const { cmd, cmd_id } = request
      const response =
        this.occt.sceneCommand(cmd) ??
        measure(this.oc, this.occt.visibleBodies, cmd)
      if (response instanceof Error) return Promise.reject(response)
      if (response)
        return {
          success: true,
          request_id: cmd_id,
          resp: { type: 'modeling', data: { modeling_response: response } },
        }
      if (cmd.type === 'query_entity_type') {
        const reference = this.geometry?.references.get(cmd.entity_id)
        if (reference)
          return {
            success: true,
            request_id: cmd_id,
            resp: {
              type: 'modeling',
              data: {
                modeling_response: {
                  type: 'query_entity_type',
                  data: { reference },
                },
              },
            },
          }
      }
      if (cmd.type === 'select_get')
        return {
          success: true,
          request_id: cmd_id,
          resp: {
            type: 'modeling',
            data: {
              modeling_response: {
                type: 'select_get',
                data: { entity_ids: [...this.selected] },
              },
            },
          },
        }
      if (
        cmd.type === 'select_clear' ||
        cmd.type === 'select_entity' ||
        cmd.type === 'select_replace'
      )
        this.selected.clear()
      if (cmd.type === 'select_entity') {
        for (const ref of cmd.entities) {
          const id =
            ref.type === 'edge'
              ? this.geometry?.edgeIds.get(entityReferenceKey(ref)!)
              : getEntityRefId(ref)
          if (id) this.selected.add(id)
        }
      }
      if (cmd.type === 'select_add' || cmd.type === 'select_replace')
        for (const id of cmd.entities) this.selected.add(id)
      if (cmd.type === 'select_remove')
        for (const id of cmd.entities) this.selected.delete(id)
    }
    return super.sendSceneCommand(...args)
  }
}

export const openBackend: LocalModelingBackend = async (settings, signal) => {
  const oc = await loadOpenCascade()
  signal.throwIfAborted()
  const engine = createOcctEngine(oc, signal)
  const manager = new LocalCommands(
    { settingsActor: settings.actor },
    oc,
    engine
  )
  return {
    manager,
    supportsFaceArea: true,
    engine,
    dispose: () => {
      manager.started = false
      engine.dispose()
    },
    exportModel: async (format) => {
      if (format.type !== 'gltf' || format.storage !== 'binary')
        return Promise.reject(
          new Error('OpenCascade currently exports binary glTF')
        )
      const geometry = exportGeometry(oc, engine)
      if (geometry instanceof Error) return Promise.reject(geometry)
      manager.geometry = geometry
      manager.selected.clear()
      return [{ name: 'model.glb', contents: geometry.glb }]
    },
  }
}
