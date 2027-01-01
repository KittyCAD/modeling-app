import { crossEnv } from 'cross-env'
const child = crossEnv(process.argv.slice(2))
process.once('exit', (code) => {
  if (process.env.CI && code) {
    const exit = child?.signalCode ?? code
    console.error(`Playwright exit=${exit} avail=${process.availableMemory()}B`)
  }
})
