import {
  withFunctionDefinitions,
  type FunctionDefinition,
} from '@src/lib/kcl/featureTree/functionDefinitions'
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
import type { OperationsByModule, Program } from '@src/lang/wasm'
import {
  featureTreeRoots,
  type RowNode,
  type TreeRow,
} from '@src/lib/kcl/featureTree/rows'
import {
  type DisplayOperation,
  getOperationIcon,
  getOperationLabel,
  getOperationCalculatedDisplay,
} from '@src/lib/operations'
import { stripQuotes } from '@src/lib/utils'

interface TreeRowContext {
  code: string
  renderRow?: (row: TreeRow) => ReactNode
  renderDefinition?: (definition: FunctionDefinition) => ReactNode
  liveActiveModuleId?: number | null
}

export function FeatureTreeRows({
  operations,
  program,
  beforeRows,
  ...context
}: TreeRowContext & {
  operations: OperationsByModule
  program?: Program | null
  beforeRows?: (hasRows: boolean) => ReactNode
}) {
  const roots = useMemo(() => featureTreeRoots(operations), [operations])
  const tree = useMemo(
    () => withFunctionDefinitions(roots, program),
    [roots, program]
  )
  return (
    <>
      {beforeRows?.(tree.length > 0)}
      {tree.length > 0 && (
        <div data-feature-tree>
          {!context.renderRow && (
            <p className="mb-2 text-sm">
              Last executed Feature Tree (read-only)
            </p>
          )}
          {tree.map((node) => (
            <OperationTreeNodeItem key={node.key} node={node} {...context} />
          ))}
        </div>
      )}
    </>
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

function ParameterGroup({
  count,
  children,
}: {
  count: number
  children: ReactNode
}) {
  return (
    <Disclosure>
      <Disclosure.Button className="reset w-full min-w-[0px] !px-1 flex items-center gap-2 text-left text-base !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25">
        <CustomIcon
          name="caretDown"
          className="w-6 h-6 block self-start -rotate-90 ui-open:rotate-0 ui-open:transform"
          aria-hidden
        />
        <span className="text-sm flex-1">{count} Parameters</span>
      </Disclosure.Button>
      <Disclosure.Panel as="ul" className="border-b b-4">
        <div className="border-l b-4 ml-4">{children}</div>
      </Disclosure.Panel>
    </Disclosure>
  )
}

interface NodeContext extends TreeRowContext {
  isModuleOwned?: boolean
  size?: TreeRow['size']
}

// Disclosure.Panel mounts this component only while the branch is open.
function OpenChildren({
  getChildren,
  ...context
}: NodeContext & { getChildren: () => RowNode[] }) {
  const nodes = useMemo(() => getChildren(), [getChildren])
  return nodes.map((node) => (
    <OperationTreeNodeItem key={node.key} node={node} {...context} />
  ))
}

function OperationTreeNodeItem({
  node,
  liveActiveModuleId,
  ...context
}: NodeContext & { node: RowNode }) {
  if (node.definition) {
    return context.renderDefinition ? (
      context.renderDefinition(node.definition)
    ) : (
      <OperationItemWrapper
        name={node.definition.name}
        icon="function"
        type="FunctionDefinition"
        disabled
      />
    )
  }
  const { row, moduleId, childCount, getChildren } = node
  const isModuleOwned = moduleId != null || context.isModuleOwned
  const heading = row && (
    <FeatureTreeRow {...context} {...row} isModuleOwned={isModuleOwned} />
  )
  if (!childCount || !getChildren) return heading ?? null
  const children = (
    <OpenChildren
      {...context}
      isModuleOwned={isModuleOwned}
      size={moduleId == null ? 'sm' : undefined}
      getChildren={getChildren}
    />
  )
  if (!row)
    return <ParameterGroup count={childCount}>{children}</ParameterGroup>

  // During live execution, only expand the branch whose module received the
  // latest operation.  Outside live execution every branch defaults open.
  // Changing the key forces a Disclosure remount with the new defaultOpen
  // (headlessui v1 does not support a controlled `open` prop).
  const shouldBeOpen =
    moduleId != null &&
    (liveActiveModuleId == null || liveActiveModuleId === moduleId)

  return (
    <Disclosure key={`${moduleId}-${shouldBeOpen}`} defaultOpen={shouldBeOpen}>
      <div className="flex items-start gap-1" data-module-branch={moduleId}>
        <Disclosure.Button
          aria-label={getOperationLabel(row.item)}
          data-testid="operation-group-caret"
          className="reset !px-0 !py-1 self-stretch !border-transparent focus-within:bg-primary/25 hover:!bg-2 hover:focus-within:bg-primary/25"
        >
          <CustomIcon
            name="caretDown"
            className="w-4 h-4 block -rotate-90 ui-open:rotate-0 ui-open:transform"
            aria-hidden
          />
        </Disclosure.Button>
        <div className="flex-1 min-w-0">{heading}</div>
      </div>
      <Disclosure.Panel>
        <div className="border-l b-4 ml-6">{children}</div>
      </Disclosure.Panel>
    </Disclosure>
  )
}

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
  operation: DisplayOperation,
  code: string
):
  | {
      calculated: OpKclValue
      display: string
    }
  | undefined {
  if (operation.type === 'VariableDeclaration' && operation.value) {
    return {
      display: code.slice(
        ...operation.sourceRange.map((r) => toUtf16(r, code))
      ),
      calculated: operation.value,
    }
  }

  // Show datum name for GDT Datum operations
  if (operation.type === 'StdLibCall' && operation.name === 'gdt::datum') {
    const range =
      'nameSourceRange' in operation
        ? operation.nameSourceRange
        : operation.labeledArgs?.name?.sourceRange
    if (range) {
      const nameRaw = code.slice(...range.map((r) => toUtf16(r, code)))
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
    const range =
      'nameSourceRange' in operation
        ? operation.nameSourceRange
        : operation.unlabeledArg?.sourceRange
    const value =
      'viewName' in operation
        ? operation.viewName
        : operation.unlabeledArg?.value.type === 'String'
          ? operation.unlabeledArg.value.value
          : null
    if (range && value != null) {
      return {
        display: code.slice(...range.map((r) => toUtf16(r, code))),
        calculated: { type: 'String', value },
      }
    }
  }

  return undefined
}
