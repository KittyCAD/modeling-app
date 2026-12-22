import type { FunctionDefinition } from '@src/lib/kcl/featureTree/functionDefinitions'
import type { FeatureTreeRow } from '@rust/kcl-lib/bindings/FeatureTreeRow'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import {
  ROOT_MODULE_ID,
  type FeatureTreeReader,
  type OperationsByModule,
} from '@src/lang/wasm'
import {
  buildOperationTree,
  getOperationKey,
  getOperationTreeNodeKey,
  isOperationTreeBranch,
  type OperationTreeNode,
} from '@src/lib/kcl/featureTree/featureTreeOperationTree'
import type { DisplayOperation } from '@src/lib/operations'
import { isArray } from '@src/lib/utils'

export interface TreeRow {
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
}

export function featureTreeRoots(operations: OperationsByModule): RowNode[] {
  const reader = operations.featureTree
  return reader
    ? queryRows(reader, reader.getRoots())
    : buildOperationTree(operations, ROOT_MODULE_ID).map(legacyNode)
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
    if (!metadata) return { key: `parameters-${index}`, ...branch }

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
        item,
        getOperation: () => reader.getOperation(node.id),
        referenceModuleId:
          node.type === 'ModuleReference' ? moduleId : undefined,
      },
    }
  })
}

function legacyRow(item: Operation): TreeRow {
  return { item, getOperation: () => item }
}

function legacyNode(node: OperationTreeNode, index: number): RowNode {
  const key = getOperationTreeNodeKey(node, index)
  if (isArray(node)) {
    const items = node.filter((item) => item.type !== 'GroupEnd')
    const parent =
      items[0]?.type === 'GroupBegin' && items.length < node.length
        ? items.shift()
        : undefined
    return {
      key,
      row: parent && legacyRow(parent),
      childCount: items.length,
      getChildren: () =>
        items.map((item, i) => ({
          key: getOperationTreeNodeKey(item, i),
          row: legacyRow(item),
          childCount: 0,
        })),
    }
  }
  if (isOperationTreeBranch(node)) {
    return {
      key,
      row: legacyRow(node.parent),
      moduleId: node.parent.moduleId,
      childCount: node.children.length,
      getChildren: () => node.children.map(legacyNode),
    }
  }
  return {
    key,
    childCount: 0,
    row: {
      ...legacyRow(node),
      referenceModuleId:
        node.type === 'ModuleInstance' ? node.moduleId : undefined,
    },
  }
}
