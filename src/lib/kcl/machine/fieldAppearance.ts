import { computed, signal } from '@preact/signals-core'
import { isolateHistory } from '@codemirror/commands'
import { addAppearance } from '@src/lang/modifyAst/transforms'
import {
  findImportNodeAndAlias,
  getVariableExprsFromSelection,
  resolveToCodeRef,
} from '@src/lang/queryAst'
import { recast, ROOT_MODULE_ID } from '@src/lang/wasm'
import {
  getCodeRefsByArtifactId,
  getPatternArtifactForCopyId,
} from '@src/lang/std/artifactGraph'
import type { Command } from '@src/lib/commandTypes'
import type { ContextualCommandsService } from '@src/lib/commands/contextual'
import fsZds from '@src/lib/fs-zds'
import { createModelingCommandFocus } from '@src/lib/kcl/machine/commandFocus'
import type {
  ModelingBehaviorContext,
  ModelingBehaviorPresentation,
} from '@src/lib/kcl/modeling/behavior'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import { isErr, reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { MODE_MODELING_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import type { Selections } from '@src/machines/modelingSharedTypes'

function readFieldSelection(
  context: ModelingBehaviorContext,
  hasModelingOwner: () => boolean
) {
  const { editor } = context
  const scene = context.scene.value
  const renderer = scene?.sceneInfra?.localRenderer
  if (
    !scene ||
    !renderer ||
    !scene.isConnected() ||
    hasModelingOwner() ||
    context.preview?.value ||
    context.isSceneParked?.() ||
    editor.signal.aborted ||
    editor.readOnly.value ||
    context.sourceRunning.value ||
    scene.runtime.executing.value ||
    scene.runtime.failed.value
  )
    return

  const field = scene.runtime.implicitField?.value
  const model = scene.selection.model.value
  const picked = scene.selection.selected.value
  if (
    !model ||
    scene.selection.dialogOpen.value ||
    picked.length !== 1 ||
    picked[0].model !== model ||
    picked[0].reference.type !== 'solid3d' ||
    field?.kind !== 'ready' ||
    !field.field ||
    renderer.implicitBodySelectionToken !== field.token ||
    renderer.implicitSelectionToken
  )
    return

  const source = editor.src.value
  const snapshot = scene.runtime.sources.value
  const ast = scene.runtime.ast.value
  const doc = editor.state.doc
  const text = editor.contents.value
  if (
    !source ||
    !snapshot ||
    !ast ||
    fsZds.join(source) !== fsZds.join(snapshot.src)
  )
    return
  const executed = snapshot.files.get(fsZds.join(snapshot.src))
  if (!executed || new TextDecoder().decode(executed) !== text) return

  return {
    scene,
    renderer,
    field,
    model,
    pick: picked[0],
    reference: picked[0].reference,
    snapshot,
    state: scene.runtime.state.value,
    ast,
    source,
    doc,
    text,
  }
}

type FieldSelection = NonNullable<ReturnType<typeof readFieldSelection>>

function appearanceTarget(input: FieldSelection, wasm: ModuleType) {
  const { field, reference, ast, state } = input
  const { artifactGraph: graph, operations } = state
  const { solid3d_id: id } = reference
  const artifact = graph.get(id)
  if (
    (artifact?.type !== 'sweep' && artifact?.type !== 'compositeSolid') ||
    artifact.consumed ||
    getPatternArtifactForCopyId(id, graph)
  )
    return

  const selected = { entityRef: reference }
  const codeRef = resolveToCodeRef(selected, graph)?.codeRef
  if (!codeRef || codeRef.range[2] !== ROOT_MODULE_ID) return
  const [from, to] = codeRef.range
  const declaration = ast.body.find(
    (item) => item.start <= from && to <= item.end && from < to
  )
  let name: string | undefined
  if (declaration?.type === 'ImportStatement') {
    const alias = findImportNodeAndAlias(ast, codeRef.pathToNode, wasm)
    if (alias?.node !== declaration) return
    const imports = (operations.map[ROOT_MODULE_ID] ?? []).filter(
      (op) =>
        op.type === 'ModuleInstance' &&
        !op.glob &&
        op.name === alias.alias &&
        op.sourceRange.every((part, i) => part === codeRef.range[i])
    )
    if (imports.length !== 1) return
    name = alias.alias
  } else if (declaration?.type === 'VariableDeclaration') {
    const init = declaration.declaration.init
    const tail = init.type === 'PipeExpression' ? init.body.at(-1) : init
    if (tail?.type !== 'CallExpressionKw' || from < tail.start || to > tail.end)
      return
    name = declaration.declaration.id.name
  }
  if (!name || !declaration || !field.field) return

  // Count live outputs of this exact top-level statement rather than
  // painting an imported assembly through a selected member's alias.
  let owners = 0
  for (const body of field.field.bodies) {
    const path = graph.get(body.body)
    const sweep =
      path?.type === 'path' && path.sweepId && graph.get(path.sweepId)
    const owner =
      sweep && sweep.type === 'sweep' && sweep.pathId === body.body
        ? sweep.id
        : body.body
    if (owner === id) {
      owners++
      continue
    }
    const refs = getCodeRefsByArtifactId(owner, graph)
    const pattern = getPatternArtifactForCopyId(owner, graph)
    if (
      [...(refs ?? []), ...(pattern ? [pattern.codeRef] : [])].some(
        ({ range: [start, end, moduleId] }) =>
          moduleId === ROOT_MODULE_ID &&
          start < end &&
          declaration.start <= start &&
          end <= declaration.end
      )
    )
      return
  }
  if (owners !== 1) return

  const objects: Selections = {
    graphSelections: [selected],
    otherSelections: [],
  }
  const result = getVariableExprsFromSelection(
    objects,
    graph,
    ast,
    wasm,
    undefined,
    {
      lastChildLookup: true,
    }
  )
  if (isErr(result) || result.pathIfPipe || result.exprs.length !== 1) return
  const [expression] = result.exprs
  if (
    expression.type !== 'Name' ||
    expression.name.name !== name ||
    expression.path.length ||
    expression.abs_path
  )
    return
  return { objects, name }
}

export function createFieldAppearance(
  context: ModelingBehaviorContext,
  hasModelingOwner: () => boolean,
  contextual: ContextualCommandsService,
  paletteOpen: () => boolean
) {
  let disposed = false
  const wasm = signal<ModuleType | undefined>(undefined)
  void context.wasm
    .then((module) => {
      if (!disposed) wasm.value = module
    })
    .catch(reportRejection)

  const current = () => {
    const input = readFieldSelection(context, hasModelingOwner)
    const module = wasm.value
    if (disposed || !input || !module) return
    const target = appearanceTarget(input, module)
    return target && { input, target, module }
  }
  const command: Command = {
    name: 'Appearance',
    groupId: 'kcl.fieldAppearance',
    description: 'Set the color of the selected body.',
    scopes: [MODE_MODELING_COMMAND_SCOPE],
    needsReview: true,
    forceCommandBar: true,
    args: {
      color: { inputType: 'color', required: true, displayName: 'Color' },
    },
    onSubmit: () =>
      new Error('Open Appearance from the current body selection.'),
    prepare() {
      const prepared = current()
      if (!prepared) return
      const { input, target, module } = prepared
      let closed = false
      return {
        ...command,
        prepare: undefined,
        reviewMessage: 'Set the color of ' + target.name + '.',
        onCancel: () => {
          closed = true
        },
        async onSubmit(data) {
          const next = readFieldSelection(context, hasModelingOwner)
          if (
            disposed ||
            closed ||
            !next ||
            input.scene !== next.scene ||
            input.renderer !== next.renderer ||
            input.field !== next.field ||
            input.model !== next.model ||
            input.pick !== next.pick ||
            input.snapshot !== next.snapshot ||
            input.state !== next.state ||
            input.ast !== next.ast ||
            input.source !== next.source ||
            input.doc !== next.doc
          )
            return new Error(
              'The selected body or its source changed. Select it again.'
            )
          closed = true
          const color = data?.color
          if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color))
            return new Error('Choose a six-digit hex color.')
          const edit = addAppearance({
            ast: input.ast,
            artifactGraph: input.state.artifactGraph,
            objects: target.objects,
            color,
            wasmInstance: module,
          })
          if (isErr(edit)) return edit
          const text = recast(edit.modifiedAst, module)
          if (isErr(text)) return text
          const changes = buildMinimalDocumentChange(input.text, text)
          if (!changes) return
          context.editor.dispatch({
            changes,
            annotations: isolateHistory.of('full'),
          })
          await context.render()
        },
      }
    },
  }

  const handle = contextual.register({
    view: context.view,
    commands: computed(() => (current() ? [command] : [])),
    scopes: computed(() => [MODE_MODELING_COMMAND_SCOPE]),
  })
  const presentation: ModelingBehaviorPresentation = {
    Component: () => null,
    pickingEnabled: computed(
      () => context.scene.value?.selection.pickingEnabled.value ?? false
    ),
    attachCommands: createModelingCommandFocus(handle, paletteOpen),
    offerCommandsInPalette: handle.offerInPalette,
  }
  return {
    presentation: computed(() => {
      const scene = context.scene.value
      const field = scene?.runtime.implicitField?.value
      // Follow the scene selection lifetime so token installation invalidates
      // this view, even though the renderer's token getters are not signals.
      if (
        !hasModelingOwner() &&
        scene?.selection.model.value &&
        field?.kind === 'ready' &&
        scene.sceneInfra?.localRenderer?.implicitBodySelectionToken ===
          field.token
      )
        return presentation
    }),
    dispose: () => {
      disposed = true
      handle.dispose()
    },
  }
}
