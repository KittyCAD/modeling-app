import { Disclosure } from '@headlessui/react'
import type { Diagnostic } from '@codemirror/lint'
import type {
  Group,
  Operation,
  OpKclValue,
} from '@rust/kcl-lib/bindings/Operation'
import type { ComponentProps, ReactNode } from 'react'
import { memo, useMemo } from 'react'
import type { ContextMenu } from '@src/components/ContextMenu'
import { CustomIcon, type CustomIconName } from '@src/components/CustomIcon'
import { VisibilityToggle } from '@src/components/VisibilityToggle'
import { RowItemWithIconMenuAndToggle } from '@src/components/RowItemWithIconMenuAndToggle'
import { toUtf16 } from '@src/lang/errors'
import {
  ROOT_MODULE_ID,
  type OperationsByModule,
  type Program,
} from '@src/lang/wasm'
import {
  buildOperationTree,
  getOperationTreeNodeKey,
  isOperationTreeBranch,
  type OperationTreeNode,
  type FunctionDefinition,
} from '@src/lib/kcl/featureTree/featureTreeOperationTree'
import {
  getOperationIcon,
  getOperationLabel,
  getOpTypeLabel,
  getOperationCalculatedDisplay,
} from '@src/lib/operations'
import { isArray, stripQuotes } from '@src/lib/utils'

type ModuleInstanceOperation = Extract<Operation, { type: 'ModuleInstance' }>

interface TreeRow {
  item: Operation
  size?: 'default' | 'sm'
  isModuleOwned?: boolean
  referenceModuleId?: number
}
interface TreeRowContext {
  code: string
  renderRow?: (row: TreeRow) => ReactNode
  renderDefinition?: (definition: FunctionDefinition) => ReactNode
  liveActiveModuleId?: number | null
}

export function FeatureTreeRows({
  operations,
  program,
  renderDefinition,
  code,
  renderRow,
  liveActiveModuleId,
}: TreeRowContext & {
  operations: OperationsByModule
  program?: Program | null
}) {
  const tree = useMemo(
    () => buildOperationTree(operations, ROOT_MODULE_ID, program),
    [operations, program]
  )
  if (!tree.length) {
    return null
  }
  return (
    <div data-feature-tree>
      {!renderRow && (
        <p className="mb-2 text-sm">Last executed Feature Tree (read-only)</p>
      )}
      {tree.map((node, index) => (
        <OperationTreeNodeItem
          key={getOperationTreeNodeKey(node, index)}
          node={node}
          renderDefinition={renderDefinition}
          code={code}
          renderRow={renderRow}
          liveActiveModuleId={liveActiveModuleId}
        />
      ))}
    </div>
  )
}

function FeatureTreeRow({ renderRow, code, ...row }: TreeRowContext & TreeRow) {
  if (renderRow) {
    return renderRow(row)
  }
  const { item, size } = row
  return (
    <OperationRow
      item={item}
      referenceModuleId={row.referenceModuleId}
      disabled={row.referenceModuleId == null}
      size={size}
      variableName={item.type === 'VariableDeclaration' ? item.name : undefined}
      valueDetail={getFeatureTreeValueDetail(item, code)}
    />
  )
}

export function OperationRow({
  item,
  referenceModuleId,
  onClick,
  ...props
}: Omit<ComponentProps<typeof OperationItemWrapper>, 'name' | 'icon' | 'type'> &
  Pick<TreeRow, 'item' | 'referenceModuleId'>) {
  return (
    <OperationItemWrapper
      {...props}
      icon={getOperationIcon(item)}
      name={getOperationLabel(item)}
      type={item.type === 'GroupBegin' ? item.group.type : item.type}
      customSuffix={
        item.type === 'ModuleInstance' && item.glob ? (
          <span className="text-3 text-xs">*</span>
        ) : undefined
      }
      onClick={
        referenceModuleId == null
          ? onClick
          : (e) => {
              const container = (e.target as HTMLElement).closest(
                '[data-feature-tree]'
              )
              const branch = container?.querySelector(
                `[data-module-branch="${referenceModuleId}"]`
              ) as HTMLElement | null
              if (branch) {
                branch.scrollIntoView({ block: 'center', behavior: 'instant' })
                // Brief highlight on the module heading row.
                const row = branch.querySelector<HTMLElement>(
                  '[data-testid="feature-tree-operation-item"]'
                )
                if (row) {
                  row.classList.add('bg-primary/25')
                  setTimeout(() => {
                    row.classList.remove('bg-primary/25')
                  }, 1500)
                }
              }
            }
      }
    />
  )
}
interface VisibilityToggleProps {
  visible: boolean
  onVisibilityChange: () => unknown
}

/**
 * A grouping of operation items into a disclosure (or dropdown)
 */
function OperationItemGroup({
  items,
  code,
  renderRow,
  isModuleOwned = false,
}: TreeRowContext & {
  items: Operation[]
  isModuleOwned?: boolean
}) {
  const contentItems = items.filter((item) => item.type !== 'GroupEnd')
  if (contentItems.length === 0) {
    return null
  }

  const parentItem =
    contentItems[0]?.type === 'GroupBegin' &&
    items.some((i) => i.type === 'GroupEnd')
      ? contentItems[0]
      : undefined
  const childItems = parentItem
    ? contentItems.filter((i) => i !== parentItem)
    : []

  if (parentItem) {
    if (childItems.length === 0) {
      return (
        <FeatureTreeRow
          item={parentItem}
          code={code}
          renderRow={renderRow}
          isModuleOwned={isModuleOwned}
        />
      )
    }

    return (
      <Disclosure>
        <div className="flex items-start gap-1">
          <Disclosure.Button
            aria-label={getOperationLabel(parentItem)}
            data-testid="operation-group-caret"
            className="reset !px-0 !py-1 self-stretch !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25"
          >
            <CustomIcon
              name="caretDown"
              className="w-4 h-4 block -rotate-90 ui-open:rotate-0 ui-open:transform"
              aria-hidden
            />
          </Disclosure.Button>
          <div className="flex-1 min-w-0">
            <FeatureTreeRow
              item={parentItem}
              code={code}
              renderRow={renderRow}
              isModuleOwned={isModuleOwned}
            />
          </div>
        </div>
        <Disclosure.Panel>
          <div className="border-l b-4 ml-6">
            {childItems.map((item, index) => {
              return (
                <FeatureTreeRow
                  key={getOperationTreeNodeKey(item, index)}
                  item={item}
                  code={code}
                  renderRow={renderRow}
                  size="sm"
                  isModuleOwned={isModuleOwned}
                />
              )
            })}
          </div>
        </Disclosure.Panel>
      </Disclosure>
    )
  }

  return (
    <Disclosure>
      <Disclosure.Button className="reset w-full min-w-[0px] !px-1 flex items-center gap-2 text-left text-base !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25">
        <CustomIcon
          name="caretDown"
          className="w-6 h-6 block self-start -rotate-90 ui-open:rotate-0 ui-open:transform"
          aria-hidden
        />
        <span className="text-sm flex-1">
          {contentItems.length} {getOpTypeLabel(contentItems[0].type)}s
        </span>
      </Disclosure.Button>
      <Disclosure.Panel as="ul" className="border-b b-4">
        <div className="border-l b-4 ml-4">
          {contentItems.map((op, index) => {
            return (
              <FeatureTreeRow
                key={getOperationTreeNodeKey(op, index)}
                item={op}
                code={code}
                renderRow={renderRow}
                size="sm"
                isModuleOwned={isModuleOwned}
              />
            )
          })}
        </div>
      </Disclosure.Panel>
    </Disclosure>
  )
}

function OperationBranchGroup({
  parentItem,
  childItems,
  code,
  renderRow,
  liveActiveModuleId,
}: TreeRowContext & {
  parentItem: ModuleInstanceOperation
  childItems: OperationTreeNode[]
  isModuleOwned?: boolean
}) {
  if (childItems.length === 0) {
    return (
      <FeatureTreeRow
        item={parentItem}
        code={code}
        renderRow={renderRow}
        isModuleOwned={true}
      />
    )
  }

  // During live execution, only expand the branch whose module received the
  // latest operation.  Outside live execution every branch defaults open.
  // Changing the key forces a Disclosure remount with the new defaultOpen
  // (headlessui v1 does not support a controlled `open` prop).
  const isLive = liveActiveModuleId != null
  const shouldBeOpen = !isLive || liveActiveModuleId === parentItem.moduleId

  return (
    <Disclosure
      key={`${parentItem.moduleId}-${shouldBeOpen}`}
      defaultOpen={shouldBeOpen}
    >
      <div
        className="flex items-start gap-1"
        data-module-branch={parentItem.moduleId}
      >
        <Disclosure.Button
          aria-label={getOperationLabel(parentItem)}
          data-testid="operation-group-caret"
          className="reset !px-0 !py-1 self-stretch !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25"
        >
          <CustomIcon
            name="caretDown"
            className="w-4 h-4 block -rotate-90 ui-open:rotate-0 ui-open:transform"
            aria-hidden
          />
        </Disclosure.Button>
        <div className="flex-1 min-w-0">
          <FeatureTreeRow
            item={parentItem}
            code={code}
            renderRow={renderRow}
            isModuleOwned={true}
          />
        </div>
      </div>
      <Disclosure.Panel>
        <div className="border-l b-4 ml-6">
          {childItems.map((node, index) => {
            return (
              <OperationTreeNodeItem
                key={getOperationTreeNodeKey(node, index)}
                node={node}
                code={code}
                renderRow={renderRow}
                isModuleOwned={true}
              />
            )
          })}
        </div>
      </Disclosure.Panel>
    </Disclosure>
  )
}

const OperationTreeNodeItem = memo(function OperationTreeNodeItem({
  node,
  ...props
}: TreeRowContext & {
  node: OperationTreeNode
  isModuleOwned?: boolean
}) {
  if (isArray(node)) {
    return <OperationItemGroup items={node} {...props} />
  }

  if (isOperationTreeBranch(node)) {
    return (
      <OperationBranchGroup
        parentItem={node.parent}
        childItems={node.children}
        {...props}
      />
    )
  }

  if (node.type === 'FunctionDefinition') {
    return props.renderDefinition ? (
      props.renderDefinition(node)
    ) : (
      <OperationItemWrapper
        name={node.name}
        icon="function"
        type="FunctionDefinition"
        disabled
      />
    )
  }

  // A plain ModuleInstance node (not a branch) is a deduplicated reference.
  // Clicking it should scroll to the expanded branch for that module.
  const referenceModuleId =
    node.type === 'ModuleInstance' ? node.moduleId : undefined

  return (
    <FeatureTreeRow
      item={node}
      {...props}
      referenceModuleId={referenceModuleId}
    />
  )
})

export type OpValueProps = {
  name: string
  type?: Operation['type'] | Group['type'] | FunctionDefinition['type']
  variableName?: string
  valueDetail?: {
    calculated: OpKclValue
    display: string
  }
  /** A named view is described by the name it declares, not by its variable. */
  isNamedView?: boolean
}

/**
 * More generic version of OperationListItem,
 * to be used for default planes after we fix them and
 * add them to the artifact graph / feature tree
 */
export const OperationItemWrapper = memo(
  ({
    icon,
    name,
    type,
    variableName,
    visibilityToggle,
    valueDetail,
    isNamedView,
    menuItems,
    errors,
    customSuffix,
    className,
    Tooltip,
    size = 'default',
    ...props
  }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
    icon: CustomIconName
    visibilityToggle?: VisibilityToggleProps
    customSuffix?: React.JSX.Element
    menuItems?: ComponentProps<typeof ContextMenu>['items']
    errors?: Diagnostic[]
    onContextMenu?: (e: MouseEvent) => void
    Tooltip?: ReactNode
    isSelected?: boolean
    size?: 'default' | 'sm'
  } & OpValueProps) => {
    return (
      <RowItemWithIconMenuAndToggle
        {...props}
        icon={icon}
        size={size}
        LabelSecondary={
          <>
            {valueDetail ? (
              <>
                {variableName ? (
                  <span className="text-sm">{variableName}</span>
                ) : null}
                <code
                  data-testid="value-detail"
                  className="block min-w-[0px] flex-auto overflow-hidden whitespace-nowrap overflow-ellipsis text-2 text-xs"
                >
                  {getOperationCalculatedDisplay(valueDetail.calculated)}
                </code>
              </>
            ) : null}
            {type === 'FunctionDefinition' || type === 'FunctionCall' ? (
              <span className="truncate text-xs text-2">
                {type === 'FunctionCall'
                  ? 'Function call'
                  : 'Function definition'}
                {type === 'FunctionCall' && variableName ? (
                  <> &middot; {name}()</>
                ) : null}
              </span>
            ) : null}
            {customSuffix ?? null}
          </>
        }
        Warning={
          errors && errors.length > 0 ? (
            <em className="text-destroy-80 text-xs">has error</em>
          ) : null
        }
        Tooltip={Tooltip}
        Toggle={
          visibilityToggle ? <VisibilityToggle {...visibilityToggle} /> : null
        }
        menuItems={menuItems}
      >
        {variableName && valueDetail ? name : (variableName ?? name)}
      </RowItemWithIconMenuAndToggle>
    )
  }
)

/**
 * Helper function to get value detail for operations (variable declarations,
 * datums, and named views)
 * @param operation - The operation to extract value detail from
 * @param code - The source code string to extract values from
 * @returns Value detail object with display string and calculated value, or undefined if no value
 */
export function getFeatureTreeValueDetail(
  operation: Operation,
  code: string
):
  | {
      calculated: OpKclValue
      display: string
    }
  | undefined {
  if (operation.type === 'VariableDeclaration') {
    return {
      display: code.slice(
        ...operation.sourceRange.map((r) => toUtf16(r, code))
      ),
      calculated: operation.value,
    }
  }

  // Show datum name for GDT Datum operations
  if (operation.type === 'StdLibCall' && operation.name === 'gdt::datum') {
    const nameArg = operation.labeledArgs?.name
    if (nameArg?.sourceRange) {
      const nameRaw = code.slice(
        ...nameArg.sourceRange.map((r) => toUtf16(r, code))
      )
      const datumName = stripQuotes(nameRaw)
      if (datumName) {
        const stringValue: OpKclValue = {
          type: 'String',
          value: datumName,
        }
        return {
          display: datumName,
          calculated: stringValue,
        }
      }
    }
  }

  // Show the view name from the unlabeled first argument
  if (operation.type === 'StdLibCall' && operation.name === 'view::named') {
    const nameArg = operation.unlabeledArg
    if (nameArg?.value.type === 'String') {
      return {
        display: code.slice(
          ...nameArg.sourceRange.map((r) => toUtf16(r, code))
        ),
        calculated: nameArg.value,
      }
    }
  }

  return undefined
}
