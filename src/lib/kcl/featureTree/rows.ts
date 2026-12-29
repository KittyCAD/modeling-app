import type { FunctionDefinition } from '@src/lib/kcl/featureTree/functionDefinitions'
import type { FeatureTreeRow } from '@rust/kcl-lib/bindings/FeatureTreeRow'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type {
  ArtifactVisibilityReader,
  FeatureTreeReader,
  OperationsByModule,
} from '@src/lang/wasm'
import type { DisplayOperation } from '@src/lib/operations'

export function featureTreeOperationCount(operations: OperationsByModule) {
  return operations.featureTree?.getOperationCount() ?? 0
}

export interface TreeRow {
  reader: ArtifactVisibilityReader
  item: DisplayOperation
  getOperation: () => Operation | null
  size?: 'default' | 'sm'
  isModuleOwned?: boolean
  referenceModuleId?: number
}

export interface RowNode {
  key: string
  definition?: FunctionDefinition
  row?: TreeRow
  moduleId?: number
  childCount: number
  getChildren?: () => RowNode[]
  parameterRuns?: (
    definitions: Uint32Array
  ) => { start: number; rows: RowNode[] }[]
}

export function featureTreeRoots(
  reader: FeatureTreeReader | undefined
): RowNode[] {
  return reader ? queryRows(reader, reader.getRoots()) : []
}

function getOperationKey(operation: DisplayOperation): string {
  return `${operation.type}-${
    'name' in operation ? operation.name : 'anonymous'
  }-${'sourceRange' in operation ? operation.sourceRange.join('-') : 'start'}`
}

function queryRows(
  reader: FeatureTreeReader,
  rows: FeatureTreeRow[]
): RowNode[] {
  return rows.map(({ node, metadata }, index) => {
    const childCount = 'childCount' in node ? node.childCount : 0
    const branch = {
      childCount,
      getChildren: childCount
        ? () => queryRows(reader, reader.getChildren(node.id))
        : undefined,
    }
    if (!metadata) {
      const key = `parameters-${index}`
      return {
        key,
        ...branch,
        parameterRuns: (definitions: Uint32Array) =>
          reader
            .getParameterRuns(node.id, definitions)
            .map(({ start, offset, count, grouped }) => {
              const getChildren = () =>
                queryRows(reader, reader.getChildren(node.id, offset, count))
              return {
                start,
                rows: grouped
                  ? [
                      {
                        key: `${key}-${offset}`,
                        childCount: count,
                        getChildren,
                      },
                    ]
                  : getChildren(),
              }
            }),
      }
    }

    const item: DisplayOperation =
      metadata.type === 'FunctionCall' || metadata.type === 'SketchBlock'
        ? {
            type: 'GroupBegin',
            group: metadata,
            nodePath: metadata.nodePath,
            sourceRange: metadata.sourceRange,
          }
        : metadata
    const moduleId = item.type === 'ModuleInstance' ? item.moduleId : undefined
    return {
      ...branch,
      key: `${node.type}-${getOperationKey(item)}-${index}`,
      moduleId: node.type === 'ModuleInstance' ? moduleId : undefined,
      row: {
        reader,
        item,
        getOperation: () => reader.getOperation(node.id),
        referenceModuleId:
          node.type === 'ModuleReference' ? moduleId : undefined,
      },
    }
  })
}
