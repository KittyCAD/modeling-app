import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import { use, useEffect, useRef, useState } from 'react'

import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { SourceRange } from '@src/lang/wasm'
import { artifactToEntityRef, getNodeFromPath } from '@src/lang/queryAst'
import { getNodePathFromSourceRange } from '@src/lang/queryAstNodePathUtils'
import { defaultSourceRange } from '@src/lang/sourceRange'
import { codeRefFromRange } from '@src/lang/std/artifactGraph'
import { topLevelRange } from '@src/lang/util'
import { codeToIdSelections } from '@src/lib/selections'
import { trap } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'

type ExplorerActions = {
  highlight: ModelingSource['setHighlightRange']
  select: (range: SourceRange) => void
}

export function AstExplorer({
  model,
  range,
  send,
  allowSceneActions = true,
}: {
  model: Pick<InteractionInputs, 'wasmInstancePromise'> &
    Pick<ModelingResults, 'ast' | 'artifactGraph' | 'artifactIndex'> & {
      source: Pick<ModelingSource, 'setHighlightRange'>
    }
  range: SourceRange
  send: (event: ModelingMachineEvent) => void
  allowSceneActions?: boolean
}) {
  const wasmInstance = use(model.wasmInstancePromise)
  const actions: ExplorerActions = {
    highlight: (ranges) => {
      if (allowSceneActions) model.source.setHighlightRange(ranges)
    },
    select: (range) => {
      if (!allowSceneActions) return
      const codeRef = codeRefFromRange(range, model.ast)
      const id = codeToIdSelections(
        [{ codeRef }],
        model.artifactGraph,
        model.artifactIndex
      )[0]?.id
      const artifact = id && model.artifactGraph.get(id)
      if (!artifact) return
      const entityRef = artifactToEntityRef(
        artifact.type,
        artifact.id,
        artifact.type === 'segment' ? artifact.pathId : undefined
      )
      send({
        type: 'Set selection',
        data: {
          selectionType: 'singleCodeCursor',
          selection: { entityRef, codeRef },
        },
      })
    },
  }
  const pathToNode = getNodePathFromSourceRange(
    // TODO maybe need to have callback to make sure it stays in sync
    model.ast,
    range
  )
  const [filterKeys, setFilterKeys] = useState<string[]>(['start', 'end'])

  const _node = getNodeFromPath(model.ast, pathToNode, wasmInstance)
  if (trap(_node)) return
  const node = _node

  return (
    <details id="ast-explorer" className="relative">
      <summary>AST Explorer</summary>
      <div className="">
        filter out keys:<div className="w-2 inline-block"></div>
        {['start', 'end', 'type'].map((key) => {
          return (
            <label key={key} className="inline-flex items-center">
              <input
                type="checkbox"
                className="form-checkbox"
                checked={filterKeys.includes(key)}
                onChange={(_e) => {
                  if (filterKeys.includes(key)) {
                    setFilterKeys(filterKeys.filter((k) => k !== key))
                  } else {
                    setFilterKeys([...filterKeys, key])
                  }
                }}
              />
              <span className="mr-2">{key}</span>
            </label>
          )
        })}
      </div>
      <div
        className="h-full relative"
        onMouseLeave={(_e) => {
          actions.highlight([defaultSourceRange()])
        }}
      >
        <pre className="text-xs">
          <DisplayObj
            obj={model.ast}
            filterKeys={filterKeys}
            node={node}
            actions={actions}
          />
        </pre>
      </div>
    </details>
  )
}

function DisplayBody({
  body,
  filterKeys,
  node,
  actions,
}: {
  body: { start: number; end: number; [key: string]: any }[]
  filterKeys: string[]
  node: any
  actions: ExplorerActions
}) {
  return (
    <>
      {body.map((b, index) => {
        return (
          <div className="my-2" key={index}>
            <DisplayObj
              obj={b}
              filterKeys={filterKeys}
              node={node}
              actions={actions}
            />
          </div>
        )
      })}
    </>
  )
}

function DisplayObj({
  obj,
  filterKeys,
  node,
  actions,
}: {
  obj: { start: number; end: number; [key: string]: any }
  filterKeys: string[]
  node: any
  actions: ExplorerActions
}) {
  const ref = useRef<HTMLPreElement>(null)
  const [hasCursor, setHasCursor] = useState(false)
  const [isCollapsed, setIsCollapsed] = useState(false)
  useEffect(() => {
    if (
      node?.start === obj?.start &&
      node?.end === obj?.end &&
      node.type === obj?.type
    ) {
      ref?.current?.scrollIntoView?.({ behavior: 'instant', block: 'center' })
      setHasCursor(true)
    } else {
      setHasCursor(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [node.start, node.end, node.type])

  return (
    <pre
      ref={ref}
      className={`ml-2 border-l border-violet-600 pl-1 ${
        hasCursor ? 'bg-violet-100/80 dark:bg-violet-100/25' : ''
      }`}
      onMouseEnter={(e) => {
        actions.highlight([topLevelRange(obj?.start || 0, obj.end)])
        e.stopPropagation()
      }}
      onMouseMove={(e) => {
        e.stopPropagation()
        actions.highlight([topLevelRange(obj?.start || 0, obj.end)])
      }}
      onClick={(e) => {
        actions.select(topLevelRange(obj?.start || 0, obj.end || 0))
        e.stopPropagation()
      }}
    >
      {isCollapsed ? (
        <button
          className="m-0 p-0 border-0"
          onClick={() => setIsCollapsed(false)}
        >
          {'>'}type: {obj.type}
        </button>
      ) : (
        <span className="flex">
          {/* <button className="m-0 p-0 border-0 mb-auto" onClick={() => setIsCollapsed(true)}>{'⬇️'}</button> */}
          <ul className="inline-block">
            {Object.entries(obj).map(([key, value]) => {
              if (filterKeys.includes(key)) {
                return null
              } else if (isArray(value)) {
                return (
                  <li key={key}>
                    {`${key}: [`}
                    <DisplayBody
                      body={value as any}
                      filterKeys={filterKeys}
                      node={node}
                      actions={actions}
                    />
                    {']'}
                  </li>
                )
              } else if (
                typeof value === 'object' &&
                value !== null &&
                value?.end
              ) {
                return (
                  <li key={key}>
                    {key}:
                    <DisplayObj
                      obj={value}
                      filterKeys={filterKeys}
                      node={node}
                      actions={actions}
                    />
                  </li>
                )
              } else if (
                typeof value === 'string' ||
                typeof value === 'number'
              ) {
                return (
                  <li key={key}>
                    {key}: {value}
                  </li>
                )
              }
              return null
            })}
          </ul>
        </span>
      )}
    </pre>
  )
}
