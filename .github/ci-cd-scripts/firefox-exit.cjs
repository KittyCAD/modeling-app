const dc = require('node:diagnostics_channel')
dc.subscribe('child_process', ({ process: child }) => {
  child.once('exit', (code, sig) => {
    if (child.spawnfile === 'playwright' && code !== 0 && sig !== 'SIGINT') {
      console.error(`PW exit ${sig ?? code} free=${process.availableMemory()}B`)
    }
  })
})
