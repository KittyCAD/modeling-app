import { bindMouseLook, lockedMovement } from '@src/lib/playground/lookControls'
import { expect, it, onTestFinished, vi } from 'vitest'

function setup() {
  const canvas = document.createElement('canvas')
  canvas.tabIndex = 0
  // Simulate an embedded host without the pointer lock API.
  Object.defineProperty(canvas, 'requestPointerLock', {
    writable: true,
    value: undefined,
  })
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 600, 400)
  document.body.append(canvas)
  const controller = new AbortController()
  const change = vi.fn()
  const rotate = vi.fn()
  const interact = vi.fn()
  const chat = vi.fn()
  const { update: step, start } = bindMouseLook(
    canvas,
    controller.signal,
    change,
    rotate,
    interact,
    chat
  )
  onTestFinished(() => {
    controller.abort()
    canvas.remove()
  })
  const mouse = (type: string, clientX = 300, clientY = 200) =>
    canvas.dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX, clientY })
    )
  return {
    canvas,
    change,
    rotate,
    interact,
    step,
    mouse,
    chat,
    start,
    controller,
  }
}

it.each(['Escape', 'Tab'])(
  'looks after button release without pointer lock until %s',
  (key) => {
    const { canvas, change, rotate, interact, mouse, step, chat } = setup()
    mouse('mousemove', 100, 100)
    mouse('mousedown')
    mouse('mouseup')
    expect(change).toHaveBeenCalledWith(true)
    expect(interact).not.toHaveBeenCalled()
    expect(rotate).not.toHaveBeenCalled()
    mouse('mousemove', 325, 190)
    expect(rotate).toHaveBeenCalledExactlyOnceWith(25, -10)
    mouse('mousedown')
    expect(interact).toHaveBeenCalledOnce()
    mouse('mousemove', 595, 190)
    rotate.mockClear()
    step(0.1)
    expect(rotate).toHaveBeenCalledOnce()
    const press = () =>
      canvas.dispatchEvent(
        new KeyboardEvent('keydown', { key, cancelable: true })
      )
    expect(press()).toBe(false)
    expect(change).toHaveBeenLastCalledWith(false)
    rotate.mockClear()
    step(0.1)
    mouse('mousemove', 300, 190)
    expect(rotate).not.toHaveBeenCalled()
    if (key === 'Tab') {
      expect(chat).toHaveBeenLastCalledWith(true)
      expect(press()).toBe(false)
      expect(chat).toHaveBeenLastCalledWith(false)
    } else {
      expect(chat).not.toHaveBeenCalled()
      expect(press()).toBe(true)
    }
  }
)

it('ignores isolated cursor warps without losing motion on the other axis', () => {
  expect(lockedMovement(5, -411)).toEqual({ x: 5, y: 0 })
  expect(lockedMovement(-820, 3)).toEqual({ x: 0, y: 3 })
  expect(lockedMovement(-8, 12)).toEqual({ x: -8, y: 12 })
})

it('stops turning when chat takes focus', () => {
  const { canvas, change, rotate, mouse } = setup()
  mouse('mousedown')
  canvas.blur()
  mouse('mousemove', 400, 150)
  expect(change).toHaveBeenLastCalledWith(false)
  expect(rotate).not.toHaveBeenCalled()
})

function lockingHost() {
  const handlers = setup()
  let owner: Element | null = null
  function lock(target: Element | null) {
    owner = target
    document.dispatchEvent(new Event('pointerlockchange'))
  }
  const exit = vi.fn(() => lock(null))
  Object.defineProperties(document, {
    pointerLockElement: { configurable: true, get: () => owner },
    exitPointerLock: { configurable: true, value: exit },
  })
  const request = vi.fn(async (_options?: PointerLockOptions) =>
    lock(handlers.canvas)
  )
  handlers.canvas.requestPointerLock = request
  onTestFinished(() => {
    handlers.controller.abort()
    Reflect.deleteProperty(document, 'pointerLockElement')
    Reflect.deleteProperty(document, 'exitPointerLock')
  })
  return { ...handlers, request, lock, exit }
}

it('recaptures after a denied resume without rotating the free cursor or using the held item', async () => {
  const { request, start, mouse, change, rotate, interact, canvas, step } =
    lockingHost()
  request.mockRejectedValueOnce(
    new DOMException('Gesture required', 'NotAllowedError')
  )
  start()
  await Promise.resolve()
  mouse('mousemove', 200, 200)
  mouse('mousemove', 599, 250)
  step(0.1)
  expect(rotate).not.toHaveBeenCalled()
  expect(change).not.toHaveBeenCalled()
  expect(canvas.nextElementSibling?.getAttribute('role')).toBe('status')
  mouse('mousedown')
  expect(request).toHaveBeenCalledTimes(2)
  expect(change).toHaveBeenCalledExactlyOnceWith(true)
  expect(interact).not.toHaveBeenCalled()
  expect(document.querySelector('[data-play-look-hint]')).toBeNull()
  mouse('mousedown')
  expect(interact).toHaveBeenCalledOnce()
})

it('waits for a fresh movement gesture in a replacement frame and respects Escape and blur', () => {
  const { start, request, change, canvas, lock } = lockingHost()
  const activation = { hasBeenActive: false }
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: activation,
  })
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, 'userActivation')
  })
  const key = (code: string) =>
    canvas.dispatchEvent(new KeyboardEvent('keydown', { code, key: code }))
  start()
  expect(request).not.toHaveBeenCalled()
  key('Escape')
  key('KeyW')
  start()
  canvas.blur()
  key('KeyW')
  expect(request).not.toHaveBeenCalled()
  start()
  activation.hasBeenActive = true
  key('KeyW')
  expect(change).toHaveBeenLastCalledWith(true)
  lock(null)
  expect(change).toHaveBeenLastCalledWith(false)
  key('KeyW')
  expect(request).toHaveBeenCalledOnce()
})

it('handles raw input being unavailable and ignores an old error when retrying with regular capture', async () => {
  const { request, mouse, change, canvas, lock } = lockingHost()
  const pending = Promise.withResolvers<undefined>()
  request
    .mockRejectedValueOnce(
      new DOMException('No raw input', 'NotSupportedError')
    )
    .mockReturnValueOnce(pending.promise)
  mouse('mousedown')
  await Promise.resolve()
  document.dispatchEvent(new Event('pointerlockerror'))
  expect(change).not.toHaveBeenCalled()
  expect(request.mock.calls).toEqual([[{ unadjustedMovement: true }], []])
  lock(canvas)
  pending.resolve(undefined)
  await pending.promise
  expect(change).toHaveBeenCalledExactlyOnceWith(true)
})

it('releases delayed capture if the canvas blurs mid-request', async () => {
  const { request, mouse, change, canvas, lock, exit } = lockingHost()
  const pending = Promise.withResolvers<undefined>()
  request.mockReturnValueOnce(pending.promise)
  mouse('mousedown')
  canvas.blur()
  lock(canvas)
  pending.resolve(undefined)
  await pending.promise
  expect(exit).toHaveBeenCalledOnce()
  expect(change).not.toHaveBeenCalled()
  expect(document.pointerLockElement).toBeNull()
})
