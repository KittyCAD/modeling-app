import { signal } from '@preact/signals-core'

const previous = Number(localStorage.getItem('local-highlight-tour') ?? 0)
export const step = signal(
  previous === 4 ? 4 : location.pathname === '/home' ? 0 : previous
)
export function go(index: number) {
  localStorage.setItem('local-highlight-tour', String(index))
  step.value = index
}
