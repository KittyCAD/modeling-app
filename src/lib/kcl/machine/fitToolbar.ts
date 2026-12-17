// Keep the top rows full width and round the two corners of the step independently
// of the outside corners. The last row can be nearly full or only one tool wide.
function steppedOutline(
  width: number,
  height: number,
  x: number,
  y: number,
  radius: number
) {
  const r = Math.min(radius, y / 2, width / 2)
  const bottom = Math.min(r, (width - x) / 2, (height - y) / 2)
  const step = Math.min(r, x / 2, (height - y) / 2)
  return `M ${r} 0 H ${width - r} Q ${width} 0 ${width} ${r}
    V ${height - bottom} q 0 ${bottom} ${-bottom} ${bottom}
    H ${x + bottom} q ${-bottom} 0 ${-bottom} ${-bottom}
    V ${y + step} q 0 ${-step} ${-step} ${-step}
    H ${step} Q 0 ${y} 0 ${y - step}
    V ${r} Q 0 0 ${r} 0 Z`
}

export function fitToolbar(host: HTMLDivElement | null) {
  const toolbar = host?.querySelector<HTMLElement>(':scope > [role="toolbar"]')
  const list = toolbar?.querySelector(':scope > ul')
  const path = host?.querySelector(':scope > svg > path')
  if (
    !host ||
    !toolbar ||
    !list ||
    !path ||
    typeof ResizeObserver === 'undefined'
  )
    return

  const measure = () => {
    // Dropdowns also insert hidden focus helpers between tools.
    const tools = Array.from(list.children).filter(
      (item) => !item.hasAttribute('hidden')
    )
    const boxes = tools.map((tool) => tool.getBoundingClientRect())
    const last = boxes.at(-1)
    if (!last || !last.height) return

    // The tools and separators have different heights but share a row center.
    const start = boxes.findIndex(
      (box) => box.bottom > last.top + last.height / 2
    )
    if (start <= 0) return

    const row = boxes.slice(start)
    const layout = getComputedStyle(list)
    // Sum widths because the previous auto margin can still be inside this row.
    const occupied =
      row.reduce((sum, box) => sum + box.width, 0) +
      (row.length - 1) * parseFloat(layout.columnGap)
    const indent = list.getBoundingClientRect().width - occupied
    if (indent < 1) return

    const bounds = toolbar.getBoundingClientRect()
    const top =
      Math.min(...row.map((box) => box.top)) - parseFloat(layout.rowGap) / 2
    // Inset the center of the 1px stroke by half a pixel.
    return {
      first: tools[start],
      transform: `translate(${toolbar.offsetLeft + 0.5} ${toolbar.offsetTop + 0.5})`,
      outline: steppedOutline(
        bounds.width - 1,
        bounds.height - 1,
        indent,
        top - bounds.top - 0.5,
        parseFloat(getComputedStyle(toolbar).borderTopLeftRadius)
      ),
    }
  }

  let aligned: Element | undefined
  const update = () => {
    const row = measure()
    if (aligned !== row?.first) {
      aligned?.removeAttribute('data-last-row')
      aligned = row?.first
      aligned?.setAttribute('data-last-row', '')
    }
    if (!row) {
      path.removeAttribute('d')
      return
    }
    path.setAttribute('transform', row.transform)
    path.setAttribute('d', row.outline)
  }

  const sizes = new ResizeObserver(update)
  const observeTools = () => {
    sizes.disconnect()
    sizes.observe(toolbar)
    for (const item of list.children) sizes.observe(item)
  }
  const changes = new MutationObserver(observeTools)
  changes.observe(list, { childList: true })
  observeTools()
  return () => {
    sizes.disconnect()
    changes.disconnect()
    aligned?.removeAttribute('data-last-row')
    path.removeAttribute('d')
  }
}
