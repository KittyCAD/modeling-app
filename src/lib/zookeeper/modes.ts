import { computed, signal } from '@preact/signals-core'
import { isArray, isRecord } from '@src/lib/utils'

type Mode = { id: string; label: string; disabled: boolean }
/** The server determines which options can be selected on this connection. */
export function reasoningModes() {
  const options = signal<Mode[]>([])
  const preference = signal<string>()
  const fallback = signal<string>()
  const selected = computed(() => {
    const allowed = options.value.filter((mode) => !mode.disabled)
    return (
      allowed.find((m) => m.id === preference.value) ??
      allowed.find((m) => m.id === fallback.value) ??
      allowed[0]
    )?.id
  })
  return {
    options,
    selected,
    preference,
    receive(value: unknown) {
      if (!isRecord(value) || !isArray(value.modes)) return
      options.value = value.modes.flatMap((m) =>
        isRecord(m) &&
        typeof m.id === 'string' &&
        m.id &&
        typeof m.label === 'string'
          ? [{ id: m.id, label: m.label, disabled: m.disabled === true }]
          : []
      )
      fallback.value =
        typeof value.default_mode === 'string' ? value.default_mode : undefined
    },
  }
}
