import Tooltip from '@src/components/Tooltip'
import { ContextMenu, ContextMenuItem } from '@src/components/ContextMenu'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  FILE_EXPLORER_DRAG_TYPE,
  type FileExplorerDropData,
  type FileExplorerEntry,
  type FileExplorerRender,
  type FileExplorerRow,
  type FileExplorerRowContextMenuProps,
  isExternalFileDrag,
  isRowFake,
  readFileExplorerDropData,
  shouldDroppedEntryBeMoved,
} from '@src/components/Explorer/utils'
import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import { noAutofillFormProps, noAutofillInputProps } from '@src/lib/autofill'
import { removeDragPreviewElement, setDragPreview } from '@src/lib/dragPreview'
import fsZds from '@src/lib/fs-zds'
import type { MaybePressOrBlur, SubmitByPressOrBlur } from '@src/lib/types'
import { uuidv4 } from '@src/lib/utils'
import type {
  ProjectExplorerRowContextMenuItem,
  ProjectExplorerRowContextMenuItemContext,
} from '@src/registry/contracts/projectExplorer'
import { useCallback, useEffect, useRef, useState } from 'react'

export const fileOperationPendingReason =
  'Wait for the current file operation to finish.'

export const StatusDot = () => {
  return <span className="text-primary hue-rotate-90">•</span>
}

/**
 * A dynamic spacer that will add spaces based on the level it is in the tree
 * @param level supported be from 0 to N
 * @returns
 */
export const Spacer = (level: number) => {
  if (level < 0) {
    return <div>Do not pass a number less than 0.</div>
  }
  const containerRemSpacing = `${level}rem`
  return level === 0 ? (
    <div></div>
  ) : (
    <div
      style={{ width: containerRemSpacing }}
      className="h-full flex flex-row"
    >
      {Array(level)
        .fill(0)
        .map(() => {
          return (
            <div className="h-full w-full" key={uuidv4()}>
              <div
                style={{ width: '0.45rem' }}
                className={`h-full border-r border-gray-300`}
              ></div>
              <div style={{ width: '0.25rem' }} className={`h-full`}></div>
            </div>
          )
        })}
    </div>
  )
}

/**
 * Render all the rows of the file explorer in linear layout in the DOM.
 * each row is rendered one after another in the same parent DOM element
 * rows will have aria support to understand the linear div soup layout
 * Pure functional renderer, state is stored outside this component.
 */
export const FileExplorer = ({
  rowsToRender,
  selectedRow,
  contextMenuRow,
  isRenaming,
  isDeleting,
  isCopying,
  isInteractionDisabled,
  isExternalDragOver,
  highlightedEntry,
  rowContextMenuItems = [],
  rowContextMenuContext,
  onDeleteEnd,
  onExternalDragOverRow,
}: {
  rowsToRender: FileExplorerRow[]
  selectedRow: FileExplorerEntry | null
  contextMenuRow: FileExplorerEntry | null
  isRenaming: boolean
  isDeleting: boolean
  isCopying: boolean
  isInteractionDisabled: boolean
  isExternalDragOver?: boolean
  highlightedEntry?: FileExplorerEntry | null
  rowContextMenuItems?: readonly ProjectExplorerRowContextMenuItem[]
  rowContextMenuContext?: Omit<ProjectExplorerRowContextMenuItemContext, 'row'>
  onDeleteEnd: () => void
  onExternalDragOverRow?: (entry: FileExplorerEntry | null) => void
}) => {
  return (
    <div
      data-testid="file-explorer"
      role="presentation"
      className="relative h-full"
    >
      {rowsToRender.map((row, index, original) => {
        const key = row.key
        const renderRow: FileExplorerRender = {
          ...row,
          domIndex: index,
          domLength: original.length,
        }
        const isHighlighted =
          isExternalDragOver && highlightedEntry?.key === row.key
        return (
          <FileExplorerRowElement
            key={key}
            row={renderRow}
            selectedRow={selectedRow}
            contextMenuRow={contextMenuRow}
            isRenaming={isRenaming}
            isDeleting={isDeleting}
            isCopying={isCopying}
            isInteractionDisabled={isInteractionDisabled}
            isExternalDragHighlighted={isHighlighted}
            isExternalDragOver={isExternalDragOver}
            rowContextMenuItems={rowContextMenuItems}
            rowContextMenuContext={rowContextMenuContext}
            onDeleteEnd={onDeleteEnd}
            onExternalDragOverRow={onExternalDragOverRow}
          />
        )
      })}
    </div>
  )
}

/**
 * TODO Support cut, copy, paste https://github.com/KittyCAD/modeling-app/issues/7952
 */
function FileExplorerRowContextMenu({
  itemRef,
  row,
  onRename,
  onDelete,
  onCopy,
  callback,
  onPaste,
  isCopying,
  rowContextMenuItems,
  rowContextMenuContext,
}: FileExplorerRowContextMenuProps) {
  const readOnly = rowContextMenuContext?.readOnly ?? false
  const readOnlyReason = readOnly ? 'This project is read-only.' : undefined
  const extensionItems = rowContextMenuItems.flatMap((item) => {
    const context = { ...rowContextMenuContext, row }
    if (item.isVisible && !item.isVisible(context)) {
      return []
    }

    const disabled =
      typeof item.disabled === 'function'
        ? item.disabled(context)
        : item.disabled

    return [
      <ContextMenuItem
        key={item.id}
        data-testid={item.dataTestId}
        disabled={disabled}
        disabledReason={
          typeof item.disabledReason === 'function'
            ? item.disabledReason(context)
            : item.disabledReason
        }
        onClick={() => item.onSelect(context)}
      >
        {item.label}
      </ContextMenuItem>,
    ]
  })

  return (
    <ContextMenu
      className="studio-menu"
      menuTargetElement={itemRef}
      data-file-row-menu
      callback={callback}
      items={[
        ...(row.isFolder && !row.isFake
          ? [
              <ContextMenuItem
                key="create-file"
                data-testid="context-menu-create-file"
                disabled={readOnly}
                disabledReason={readOnlyReason}
                onClick={row.onCreateFile}
              >
                Create new file
              </ContextMenuItem>,
            ]
          : []),
        <ContextMenuItem
          data-testid="context-menu-rename"
          disabled={readOnly}
          disabledReason={readOnlyReason}
          onClick={onRename}
        >
          Rename
        </ContextMenuItem>,
        <ContextMenuItem
          data-testid="context-menu-delete"
          disabled={readOnly}
          disabledReason={readOnlyReason}
          onClick={onDelete}
        >
          Delete
        </ContextMenuItem>,
        <ContextMenuItem data-testid="context-menu-copy" onClick={onCopy}>
          Copy
        </ContextMenuItem>,
        <ContextMenuItem
          disabled={readOnly || !isCopying}
          disabledReason={
            readOnlyReason ?? 'Copy a file or folder before pasting.'
          }
          data-testid="context-menu-paste"
          onClick={onPaste}
        >
          Paste
        </ContextMenuItem>,
        ...extensionItems,
      ]}
    />
  )
}

function RenameForm({
  row,
  onSubmit,
}: {
  row: FileExplorerRender
  onSubmit: SubmitByPressOrBlur
}) {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || !inputRef.current) {
        return
      }

      inputRef.current.focus()
      inputRef.current.select()
    })

    return () => {
      cancelled = true
    }
  }, [])

  function handleRenameSubmit(e: NonNullable<MaybePressOrBlur>) {
    if ('key' in e && e.key !== 'Enter') {
      return
    }
    // To get out of the renaming state, without this the current file is still in renaming mode
    onSubmit(e)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onSubmit(null)
    } else if (e.key === 'Enter') {
      // This is needed to prevent events to bubble up and the form to be submitted.
      // (Alternatively the form could be changed into a div.)
      // Bug without this:
      // - open a parent folder (close and open if it's already open)
      // - right click -> rename one of its children
      // - give new name and press enter
      // -> new name is not applied, old name is reverted
      e.preventDefault()
      e.stopPropagation()
    }
  }
  const formattedPlaceHolder = isRowFake(row) ? '' : row.name
  const item = row.isFolder ? 'folder' : 'file'
  const label = row.isFake ? `New ${item} name` : `Rename ${item}`
  return (
    <form {...noAutofillFormProps} onKeyUp={handleRenameSubmit}>
      <label>
        <span className="sr-only">{label}</span>
        <input
          {...noAutofillInputProps}
          data-testid="file-rename-field"
          ref={inputRef}
          type="text"
          defaultValue={formattedPlaceHolder}
          placeholder={formattedPlaceHolder}
          className="rounded bg-3 p-1 text-default truncate outline outline-1 outline-primary -outline-offset-1 placeholder:text-2 focus:ring-0"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onKeyDown={handleKeyDown}
          onBlur={onSubmit}
        />
      </label>
      <button className="sr-only" type="submit">
        Submit
      </button>
    </form>
  )
}

function DeleteFileTreeItemDialog({
  row,
  onDismiss,
}: {
  row: FileExplorerRender
  onDismiss: () => void
}) {
  return (
    <DeleteConfirmationDialog
      title={`Delete ${row.isFolder ? 'folder' : 'file'}`}
      onDismiss={onDismiss}
      onConfirm={() => {
        row.onDelete()
        onDismiss()
      }}
    >
      <p className="my-4">
        This will delete "{row.name || 'this file'}"
        {row.children !== null ? ' and all of its contents. ' : '. '}
      </p>
      <p className="my-4">
        Are you sure you want to delete "{row.name || 'this file'}
        "? You can undo this deletion.
      </p>
    </DeleteConfirmationDialog>
  )
}

/**
 * Making div soup!
 * A row is a folder or a file.
 */
export const FileExplorerRowElement = ({
  row,
  selectedRow,
  contextMenuRow,
  isRenaming,
  isDeleting,
  isCopying,
  isInteractionDisabled,
  isExternalDragHighlighted,
  isExternalDragOver,
  rowContextMenuItems,
  rowContextMenuContext,
  onDeleteEnd,
  onExternalDragOverRow,
}: {
  row: FileExplorerRender
  selectedRow: FileExplorerEntry | null
  contextMenuRow: FileExplorerEntry | null
  isRenaming: boolean
  isDeleting: boolean
  isCopying: boolean
  isInteractionDisabled: boolean
  isExternalDragHighlighted?: boolean
  isExternalDragOver?: boolean
  rowContextMenuItems: readonly ProjectExplorerRowContextMenuItem[]
  rowContextMenuContext?: Omit<ProjectExplorerRowContextMenuItemContext, 'row'>
  onDeleteEnd: () => void
  onExternalDragOverRow?: (entry: FileExplorerEntry | null) => void
}) => {
  const canDrag = !isInteractionDisabled && !rowContextMenuContext?.readOnly
  const dragPreviewId = `drag-preview-${row.key}`

  // Removes the drag preview element from the DOM
  const removeDragPreviewElem = useCallback(() => {
    removeDragPreviewElement(dragPreviewId)
  }, [dragPreviewId])

  const openingRowRef = useRef<string | null>(null)
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelOpening = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    openingRowRef.current = null
  }, [])

  // Clean up any missed drag preview elements
  useEffect(() => {
    return () => {
      removeDragPreviewElem()
      cancelOpening()
    }
  }, [cancelOpening, removeDragPreviewElem])

  useEffect(() => {
    if (row.isOpen || isInteractionDisabled) {
      cancelOpening()
    }
  }, [cancelOpening, isInteractionDisabled, row.isOpen])

  const rowElementRef = useRef(null)
  const isSelected =
    row.name === selectedRow?.name && row.parentPath === selectedRow?.parentPath
  const isIndexActive = row.domIndex === row.activeIndex
  const isContextMenuRow = contextMenuRow?.key === row.key
  const isMyRowRenaming = isContextMenuRow && isRenaming
  const isMyRowDeleting = isContextMenuRow && isDeleting
  const [isConfirmingDelete, setIsConfirmingDelete] = useState<boolean>(false)

  const outlineCSS =
    isIndexActive && !isMyRowRenaming
      ? 'group-focus-within/files:outline group-focus-within/files:outline-1 outline-primary'
      : 'outline-0 outline-none'

  // External drag highlight styling
  const externalHighlightCSS = isExternalDragHighlighted
    ? 'ring-2 ring-inset ring-primary bg-primary/10'
    : ''
  const interactionCSS = isInteractionDisabled
    ? 'cursor-wait opacity-70'
    : 'cursor-pointer hover:bg-2 aria-selected:hover:bg-primary/15'
  const handleDeleteDismiss = useCallback(() => {
    setIsConfirmingDelete(false)
    onDeleteEnd()
  }, [onDeleteEnd])

  return (
    // eslint-disable-next-line jsx-a11y/interactive-supports-focus -- The tree owner implements keyboard focus with its active row index.
    <div
      ref={rowElementRef}
      role="treeitem"
      data-testid="file-tree-item"
      className={`h-5 flex flex-row items-center text-xs -outline-offset-1 ${outlineCSS} ${interactionCSS} ${isSelected ? 'bg-primary/10' : ''} ${externalHighlightCSS}`}
      data-index={row.domIndex}
      data-last-element={row.domIndex === row.domLength - 1}
      data-parity={row.domIndex % 2 === 0}
      aria-disabled={isInteractionDisabled}
      aria-setsize={row.setSize}
      aria-posinset={row.positionInSet}
      aria-label={row.name}
      aria-selected={isSelected}
      aria-level={row.level + 1}
      aria-expanded={row.isFolder ? row.isOpen : undefined}
      onKeyDownCapture={(event) => {
        if (
          event.key !== 'Escape' ||
          !isContextMenuRow ||
          isIndexActive ||
          row.isFake ||
          !(event.target instanceof Element) ||
          !(isMyRowRenaming || event.target.closest('[data-file-row-menu]'))
        ) {
          return
        }
        // The menu opens in a portal. Restore the row once the menu or input unmounts.
        const item = event.currentTarget
        requestAnimationFrame(() => {
          if (
            !item.isConnected ||
            item.dataset.index !== String(row.domIndex)
          ) {
            return
          }
          const active = document.activeElement
          const tree = item.closest('[role=tree]')
          if (active === document.body || active === tree) {
            row.onContextMenuOpen(row.domIndex)
          }
        })
      }}
      onClick={() => {
        if (isInteractionDisabled) {
          return
        }
        row.onClick(row.domIndex)
      }}
      onDoubleClick={
        row.onDoubleClick
          ? (event) => {
              if (isInteractionDisabled) {
                return
              }
              event.preventDefault()
              row.onDoubleClick?.(row.domIndex)
            }
          : undefined
      }
      draggable={canDrag}
      onDragOver={(event) => {
        if (!canDrag) {
          return
        }
        event.preventDefault()

        if (isExternalFileDrag(event)) {
          // Handle dropping external files
          event.dataTransfer.dropEffect = 'copy'
          // Notify parent about which row we're hovering over
          if (onExternalDragOverRow) {
            onExternalDragOverRow(row)
          }
        } else {
          // Handle internal drag (reordering files)
          if (
            !row.isOpen &&
            row.isFolder &&
            openingRowRef.current !== row.key
          ) {
            openingRowRef.current = row.key
            openTimerRef.current = setTimeout(() => {
              openTimerRef.current = null
              row.onOpen()
            }, 700)
          }
          event.dataTransfer.dropEffect = 'move'
          event.currentTarget.classList.add('bg-primary/10')
        }
      }}
      onDragLeave={(event) => {
        if (isInteractionDisabled) {
          return
        }
        event.preventDefault()

        if (
          event.relatedTarget instanceof Node &&
          event.currentTarget.contains(event.relatedTarget)
        ) {
          return
        }

        if (isExternalFileDrag(event)) {
          return
        }

        // Handle internal drag (existing behavior)
        event.currentTarget.classList.remove('bg-primary/10')
        cancelOpening()
      }}
      onDragStart={(event) => {
        if (!canDrag) {
          event.preventDefault()
          return
        }
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(
          FILE_EXPLORER_DRAG_TYPE,
          JSON.stringify({
            name: row.name,
            path: row.path,
            children: row.children,
            parentPath: row.parentPath,
          } satisfies FileExplorerDropData)
        )
        setDragPreview(event.dataTransfer, {
          id: dragPreviewId,
          text: row.name,
        })
      }}
      onDragEnd={() => {
        cancelOpening()
        removeDragPreviewElem()
      }}
      onDrop={(event) => {
        cancelOpening()
        if (!canDrag) {
          return
        }
        event.preventDefault()

        if (isExternalFileDrag(event)) {
          // External file drops will be handled by ProjectExplorer
          return
        }

        const droppedData = readFileExplorerDropData(event.dataTransfer)
        if (
          droppedData &&
          shouldDroppedEntryBeMoved(droppedData, row, fsZds.sep)
        ) {
          row.onDrop({ src: droppedData })
        }

        removeDragPreviewElem()
      }}
    >
      <div style={{ width: '0.5rem' }}></div>
      {Spacer(row.level)}
      {isInteractionDisabled && (
        <Tooltip position="right">{fileOperationPendingReason}</Tooltip>
      )}
      <CustomIcon
        name={row.icon}
        className="inline-block h-4 w-4 shrink-0 text-current mr-1"
      />
      {!isMyRowRenaming && !row.isFake ? (
        <span className="overflow-hidden whitespace-nowrap text-ellipsis">
          {row.name}
        </span>
      ) : (
        <RenameForm
          row={row}
          onSubmit={(event: MaybePressOrBlur) => {
            row.onRenameEnd(event)
          }}
        ></RenameForm>
      )}
      <div className="ml-auto">{row.status}</div>
      <div style={{ width: '0.25rem' }}></div>
      {(isConfirmingDelete || isMyRowDeleting) && (
        <DeleteFileTreeItemDialog row={row} onDismiss={handleDeleteDismiss} />
      )}
      {!isInteractionDisabled && (
        <FileExplorerRowContextMenu
          itemRef={rowElementRef}
          row={row}
          onRename={() => {
            row.onRenameStart()
          }}
          onDelete={() => {
            setIsConfirmingDelete(true)
          }}
          onCopy={() => {
            row.onCopy()
          }}
          callback={() => {
            row.onContextMenuOpen(row.domIndex)
          }}
          onPaste={() => {
            row.onPaste()
          }}
          isCopying={isCopying}
          rowContextMenuItems={rowContextMenuItems}
          rowContextMenuContext={rowContextMenuContext}
        />
      )}
    </div>
  )
}
