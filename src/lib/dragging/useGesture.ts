import {
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import type { Drag } from '@src/lib/dragging/gesture'
import { capturePointer } from '@src/lib/dragging/pointer'

export function useGesture<T>(model: unknown) {
  const cancel = useRef<() => void>(undefined)
  useLayoutEffect(() => () => cancel.current?.(), [model])
  return (e: ReactPointerEvent<HTMLElement>, drag: Drag<T>) => {
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.metaKey) return
    cancel.current?.()
    cancel.current = capturePointer(
      e.currentTarget,
      e.nativeEvent,
      drag,
      () => {
        cancel.current = undefined
      }
    )
  }
}
