type NamedPortal = { id: string; label: string; defaultLabel: string }

// Play maps this sandbox slot to the current project on the user's device.
const slot = 'zoo.playground.v1:preview'
const limit = 28

export function readShopState(): Record<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem(slot) ?? '{}')
    if (
      saved &&
      typeof saved === 'object' &&
      Object.getPrototypeOf(saved) === Object.prototype
    )
      return saved
  } catch {
    // Start with the building's defaults if the sandbox data is unreadable.
  }
  return {}
}

export function saveShopState(changes: Record<string, unknown>) {
  localStorage.setItem(slot, JSON.stringify({ ...readShopState(), ...changes }))
}

export function loadPortalNames(pads: NamedPortal[]) {
  const names = readShopState().portalNames
  if (!names || typeof names !== 'object') return
  for (const pad of pads) {
    const name = (names as Record<string, unknown>)[pad.id]
    if (typeof name === 'string' && name.trim() && name.length <= limit)
      pad.label = name.trim()
  }
}

export function renamePortal(
  pads: NamedPortal[],
  pad: NamedPortal,
  value: string
) {
  pad.label = value.trim().slice(0, limit) || pad.defaultLabel
  const portalNames = Object.fromEntries(
    pads.filter((p) => p.label !== p.defaultLabel).map((p) => [p.id, p.label])
  )
  saveShopState({ portalNames })
}

export function portalEditor<Portal extends NamedPortal>(
  hud: HTMLElement,
  canvas: HTMLCanvasElement,
  change: (pad: Portal, name: string) => void
) {
  const dialog = document.createElement('dialog')
  dialog.className = 'portal-editor'
  dialog.setAttribute('aria-labelledby', 'rename-title')
  dialog.innerHTML = `
    <strong id="rename-title"></strong>
    <label>Portal name<input maxlength="${limit}" autocomplete="off"></label>
    <p>Saved for this project on this device. Clear the name to use the default.</p>
    <div><button>Cancel</button><button class="save">Save name</button></div>`
  hud.append(dialog)
  const input = dialog.querySelector('input')!
  const title = dialog.querySelector('strong')!
  let current: Portal | undefined
  dialog.querySelector('button')!.onclick = () => dialog.close()
  function save() {
    if (!current) return
    change(current, input.value)
    dialog.close()
  }
  dialog.querySelector<HTMLButtonElement>('.save')!.onclick = save
  input.onkeydown = (event) => {
    if (event.key === 'Enter' && !event.isComposing) save()
  }
  dialog.onclose = () => {
    current = undefined
    canvas.focus({ preventScroll: true })
  }
  return {
    open(pad: Portal) {
      current = pad
      title.textContent = 'Rename portal ' + pad.id.toUpperCase()
      input.value = pad.label
      input.placeholder = pad.defaultLabel
      dialog.showModal()
      input.select()
    },
    close: () => dialog.close(),
  }
}
