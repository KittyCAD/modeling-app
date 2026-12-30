import { it, expect, afterEach } from 'vitest'
import { createGame, controls, type Game } from '@src/lib/play/runtime'
import { readScene } from '@src/lib/play/scene'

const games: Game[] = []
afterEach(() => {
  for (const g of games.splice(0)) g.dispose()
})
async function run(source: string) {
  const g = await createGame(source)
  if (g instanceof Error) throw g
  games.push(g)
  return g
}

it('keeps script state per Area, clamps time and consumes presses once', async () => {
  const code = `let x=0
  function frame(dt,input){
    if(input.pressed.KeyQ)x+=2
    if(input.held.KeyQ)x+=1
    return {objects:[{shape:'cad',p:[x,dt,input.aspect]}]}
  }`
  const a = await run(code),
    b = await run(code)
  const input = controls()
  input.down('KeyQ')
  input.down('KeyQ')
  expect(a.frame(1, input.sample(2))).toMatchObject({
    objects: [{ p: [3, 0.05, 2] }],
  })
  expect(a.frame(0.01, input.sample(1))).toMatchObject({
    objects: [{ p: [4, 0.01, 1] }],
  })
  input.up('KeyQ')
  expect(b.frame(0, input.sample(1))).toMatchObject({
    objects: [{ p: [0, 0, 1] }],
  })
  a.dispose()
  expect(a.frame(0, input.sample(1))).toBeInstanceOf(Error)
})
it('runs a different script with pointer input and no browser or Node objects', async () => {
  const game = await run(`function frame(dt,i){
    return {status:[typeof window,typeof fetch,typeof process,typeof document].join(','), objects:i.pointer.pressed?[{shape:'gem'}]:[]}
  }`)
  const keys = controls()
  keys.pointer.pressed = true
  expect(game.frame(0, keys.sample(1))).toMatchObject({
    status: 'undefined,undefined,undefined,undefined',
    objects: [{ shape: 'gem' }],
  })
  expect(game.frame(0, keys.sample(1))).toMatchObject({ objects: [] })
})
it('interrupts a stuck script and reports invalid programs', async () => {
  expect(await createGame('const noFrame = 2')).toBeInstanceOf(Error)
  const game = await run('function frame(){while(true){}}')
  expect(game.frame(0, controls().sample(1))).toBeInstanceOf(Error)
})
it('checks scene bounds and script containers', () => {
  expect(readScene({ objects: [{ shape: 'other' }] })).toBeInstanceOf(Error)
  expect(
    readScene({ objects: Array(451).fill({ shape: 'box' }) })
  ).toBeInstanceOf(Error)
  expect(
    readScene({ objects: Array(33).fill({ shape: 'cad' }) })
  ).toBeInstanceOf(Error)
  expect(
    readScene({
      objects: [],
      background: 'url(x)',
      hud: [{ text: 'hello', size: 1e9 }],
    })
  ).toMatchObject({ background: '#17192a', hud: [{ size: 128 }] })
})
