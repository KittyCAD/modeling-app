import type { CustomViewAction, CustomViewNode } from '@zoo/zds-plugin'
import { isArray, isRecord } from '@src/lib/utils'
import { isErr } from '@src/lib/trap'

const actionName = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const classNames = /^[A-Za-z0-9_ -]{1,120}$/

export function readCustomView(value: unknown): CustomViewNode | Error {
  let remaining = 128
  let hasPage = false
  let hasStage = false
  const invalid = new Error('Expected a supported custom view component tree')
  function read(node: unknown, depth: number): CustomViewNode | Error {
    if (--remaining < 0 || depth > 12 || !isRecord(node)) return invalid
    switch (node.kind) {
      case 'group': {
        const { className, layout, children } = node
        if (
          (className !== undefined &&
            (typeof className !== 'string' || !classNames.test(className))) ||
          (layout !== undefined &&
            layout !== 'column' &&
            layout !== 'row' &&
            layout !== 'canvas' &&
            layout !== 'stage' &&
            layout !== 'toolbar' &&
            layout !== 'overlay' &&
            layout !== 'overlay-top') ||
          !isArray(children) ||
          children.length > remaining
        )
          return invalid
        if (layout === 'stage') {
          if (hasStage) return invalid
          hasStage = true
        }
        const items: CustomViewNode[] = []
        for (const child of children) {
          const item = read(child, depth + 1)
          if (isErr(item)) return item
          items.push(item)
        }
        return { kind: 'group', className, layout, children: items }
      }
      case 'page':
        if (hasPage) return invalid
        hasPage = true
        return { kind: 'page' }
      case 'text':
        if (
          typeof node.text === 'string' &&
          node.text.length <= 4096 &&
          (node.status === undefined || typeof node.status === 'boolean') &&
          (node.visuallyHidden === undefined ||
            typeof node.visuallyHidden === 'boolean')
        )
          return {
            kind: 'text',
            text: node.text,
            status: node.status,
            visuallyHidden: node.visuallyHidden,
          }
        break
      case 'button':
        if (
          typeof node.text === 'string' &&
          node.text.trim() &&
          node.text.length <= 120 &&
          typeof node.action === 'string' &&
          actionName.test(node.action) &&
          (node.disabled === undefined || typeof node.disabled === 'boolean') &&
          (node.icon === undefined ||
            node.icon === 'previous' ||
            node.icon === 'next' ||
            node.icon === 'close')
        )
          return {
            kind: 'button',
            text: node.text,
            action: node.action,
            disabled: node.disabled,
            icon: node.icon,
          }
        break
      case 'progress':
        if (
          typeof node.label === 'string' &&
          node.label.trim() &&
          node.label.length <= 120 &&
          typeof node.value === 'number' &&
          Number.isFinite(node.value) &&
          typeof node.max === 'number' &&
          Number.isFinite(node.max) &&
          node.value >= 0 &&
          node.value <= node.max &&
          node.max > 0
        )
          return {
            kind: 'progress',
            label: node.label,
            value: node.value,
            max: node.max,
          }
        break
    }
    return invalid
  }
  return read(value, 0)
}

export function readCustomViewAction(
  value: unknown,
  pageCount: number
): CustomViewAction | Error {
  if (value === null) return null
  if (isRecord(value)) {
    const { type, page } = value
    if (
      type === 'present' ||
      type === 'exit' ||
      type === 'edit' ||
      type === 'run'
    )
      return { type }
    if (
      type === 'page' &&
      typeof page === 'number' &&
      Number.isSafeInteger(page) &&
      page >= 0 &&
      page < pageCount
    )
      return { type, page }
  }
  return new Error('Expected a supported custom view action')
}
