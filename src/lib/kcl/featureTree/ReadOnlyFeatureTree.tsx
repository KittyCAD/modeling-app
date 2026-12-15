import { ROOT_MODULE_ID, type OperationsByModule } from '@src/lang/wasm'
import {
  buildOperationTree,
  getOperationTreeNodeKey,
  isOperationTreeBranch,
  type OperationTreeNode,
} from '@src/lib/kcl/featureTree/featureTreeOperationTree'
import { getOperationLabel } from '@src/lib/operations'
import { isArray } from '@src/lib/utils'

function ReferenceNode({ node }: { node: OperationTreeNode }) {
  if (isArray(node))
    return (
      <li>
        <ul className="ml-3">
          {node
            .filter((item) => item.type !== 'GroupEnd')
            .map((item, index) => (
              <ReferenceNode
                key={getOperationTreeNodeKey(item, index)}
                node={item}
              />
            ))}
        </ul>
      </li>
    )
  if (isOperationTreeBranch(node))
    return (
      <li>
        <details open>
          <summary>{getOperationLabel(node.parent)}</summary>
          <ul className="ml-3">
            {node.children.map((child, index) => (
              <ReferenceNode
                key={getOperationTreeNodeKey(child, index)}
                node={child}
              />
            ))}
          </ul>
        </details>
      </li>
    )
  if (node.type === 'GroupEnd') return null
  return (
    <li>
      {node.type === 'VariableDeclaration'
        ? node.name
        : getOperationLabel(node)}
    </li>
  )
}

export default function ReadOnlyFeatureTree({
  operations,
}: {
  operations: OperationsByModule
}) {
  const tree = buildOperationTree(operations, ROOT_MODULE_ID)
  if (!tree.length) return null
  return (
    <>
      <p className="mb-2 text-sm">Last executed Feature Tree (read-only)</p>
      <ul className="mb-2">
        {tree.map((node, index) => (
          <ReferenceNode
            key={getOperationTreeNodeKey(node, index)}
            node={node}
          />
        ))}
      </ul>
    </>
  )
}
