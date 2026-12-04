import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import {
  getOperationTreeNodeKey,
  isOperationTreeBranch,
  type OperationTreeNode,
} from '@src/lib/featureTree/featureTreeOperationTree'
import { isArray } from '@src/lib/utils'

export type BrowserOperationRow = {
  id: string
  parentId: string
  open: boolean
} & (
  | { kind: 'group'; count: number; operationType: Operation['type'] }
  | {
      kind: 'operation'
      operation: Exclude<Operation, { type: 'GroupEnd' }>
      isModuleOwned: boolean
      moduleBranchId?: number
      referenceModuleId?: number
    }
)

export function browserOperationRows(
  tree: readonly OperationTreeNode[],
  root: string,
  liveActiveModuleId?: number | null
): readonly BrowserOperationRow[] {
  const rows: BrowserOperationRow[] = []
  function visit(
    node: OperationTreeNode,
    index: number,
    parentId: string,
    imported: boolean
  ) {
    const id = parentId + '/' + getOperationTreeNodeKey(node, index)
    if (isArray(node)) {
      const items = node.filter((item) => item.type !== 'GroupEnd')
      if (!items.length) return
      const first = items[0]
      const parent =
        first.type === 'GroupBegin' &&
        node.some((item) => item.type === 'GroupEnd')
          ? first
          : undefined
      rows.push(
        parent
          ? {
              id,
              parentId,
              open: false,
              kind: 'operation',
              operation: parent,
              isModuleOwned: imported,
            }
          : {
              id,
              parentId,
              open: false,
              kind: 'group',
              count: items.length,
              operationType: first.type,
            }
      )
      const children = parent ? items.slice(1) : items
      children.forEach((item, childIndex) =>
        visit(item, childIndex, id, imported)
      )
    } else if (isOperationTreeBranch(node)) {
      rows.push({
        id,
        parentId,
        open:
          liveActiveModuleId == null ||
          liveActiveModuleId === node.parent.moduleId,
        kind: 'operation',
        operation: node.parent,
        isModuleOwned: true,
        moduleBranchId: node.parent.moduleId,
      })
      node.children.forEach((child, childIndex) =>
        visit(child, childIndex, id, true)
      )
    } else if (node.type !== 'GroupEnd') {
      rows.push({
        id,
        parentId,
        open: false,
        kind: 'operation',
        operation: node,
        isModuleOwned: imported || node.type === 'ModuleInstance',
        referenceModuleId:
          node.type === 'ModuleInstance' ? node.moduleId : undefined,
      })
    }
  }
  tree.forEach((node, index) => visit(node, index, root, false))
  return rows
}
