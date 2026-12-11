const paths = {
  area: 'M3 3h18v18H3z M3 8h18',
  folder: 'M3 7V5h7l2 2h9v12H3z',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 11v6 M12 7h.01',
  libraries: 'M4 4h4v16H4z M8 4h4v16H8z M14 5l4-1 4 15-4 1z',
  user: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
  recent: 'M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l3 2',
  pin: 'm16 3 5 5-4 2-2 5-3-3-6 6 5-7-3-3 5-2z',
  down: 'm6 9 6 6 6-6',
}

export function layoutIcon(name: keyof typeof paths) {
  return () => {
    const namespace = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(namespace, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('width', '16')
    svg.setAttribute('height', '16')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '1.7')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    const path = document.createElementNS(namespace, 'path')
    path.setAttribute('d', paths[name])
    svg.append(path)
    return svg
  }
}
