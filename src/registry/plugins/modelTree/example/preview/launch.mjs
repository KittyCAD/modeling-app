const title = 'Water conditioning skid (IFC objects)'
try {
  const root = await navigator.storage.getDirectory()
  const dir = await root.getDirectoryHandle(title, { create: true })
  for (const ext of ['kcl']) {
    const name = 'utility-skid.' + ext
    let exists = false
    try {
      await dir.getFileHandle(name)
      exists = true
    } catch (e) {
      if (e.name !== 'NotFoundError') throw e
    }
    if (exists) continue
    const response = await fetch('/local-ifc-example.kcl')
    if (!response.ok) throw Error('Could not load ' + name)
    const fh = await dir.getFileHandle(name, { create: true })
    const stream = await fh.createWritable()
    await stream.write(await response.arrayBuffer())
    await stream.close()
  }
  location.replace(
    '/local/' + encodeURIComponent('/' + title) + location.search
  )
} catch (e) {
  document.querySelector('main').textContent = e.message
}
