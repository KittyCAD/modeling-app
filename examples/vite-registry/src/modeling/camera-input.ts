import type { CameraPreset } from './camera-settings.ts'

type Gesture = 'orbit' | 'pan' | 'zoom'
type Modifier = 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'
type Binding = readonly [buttons: number, gesture: Gesture, ...modifiers: Modifier[]]
const middlePan = [4, 'pan'] as const
const rightOrbit = [2, 'orbit'] as const
const bindings: Record<CameraPreset, readonly Binding[]> = {
  Zoo: [middlePan, rightOrbit, [2, 'pan', 'shiftKey'], [2, 'zoom', 'ctrlKey']],
  Onshape: [middlePan, rightOrbit, [2, 'pan', 'ctrlKey']],
  'Trackpad Friendly': [middlePan, [1, 'orbit', 'altKey'], [1, 'pan', 'altKey', 'shiftKey'], [1, 'zoom', 'altKey', 'metaKey']],
  SolidWorks: [[4, 'orbit'], [2, 'pan', 'ctrlKey'], [4, 'zoom', 'shiftKey']],
  NX: [[4, 'orbit'], [4, 'pan', 'shiftKey'], [4, 'zoom', 'ctrlKey']],
  Creo: [[4, 'orbit', 'ctrlKey'], [3, 'orbit', 'ctrlKey'], [1, 'pan', 'ctrlKey'], [2, 'zoom', 'ctrlKey']],
  AutoCAD: [middlePan, [4, 'orbit', 'shiftKey']],
}
const modifiers = ['shiftKey', 'ctrlKey', 'altKey', 'metaKey'] as const

export function cameraGesture(preset: CameraPreset, pointer: Pick<MouseEvent, Modifier | 'buttons'>) {
  return bindings[preset].find(([buttons, , ...required]) => buttons === pointer.buttons
    && modifiers.every((modifier) => pointer[modifier] === required.includes(modifier)))?.[1]
}

export function connectCameraInput(
  canvas: HTMLCanvasElement,
  preferences: () => { preset: CameraPreset; touch: boolean },
  camera: {
    rotate(from: PointerPosition, to: PointerPosition): void
    pan(x: number, y: number): void
    zoom(factor: number): void
  },
) {
  const lifetime = new AbortController()
  const options = { signal: lifetime.signal }
  const touches = new Map<number, PointerPosition>()
  let mouse: { id: number; point: PointerPosition } | undefined

  canvas.addEventListener('contextmenu', (event) => event.preventDefault(), options)
  canvas.addEventListener('wheel', (event) => {
    if (event.buttons) return
    event.preventDefault()
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1
    camera.zoom(Math.exp(Math.max(-1, Math.min(1, event.deltaY * scale / 420))))
  }, { ...options, passive: false })
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') {
      if (!preferences().touch || touches.size >= 2) return
      touches.set(event.pointerId, event)
    } else {
      if (!cameraGesture(preferences().preset, event)) return
      mouse = { id: event.pointerId, point: event }
    }
    canvas.setPointerCapture(event.pointerId)
  }, options)
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') {
      const from = touches.get(event.pointerId)
      if (!from || !preferences().touch) return
      touches.set(event.pointerId, event)
      const other = [...touches].find(([id]) => id !== event.pointerId)?.[1]
      if (!other) {
        camera.rotate(from, event)
      } else {
        const before = distance(from, other)
        const after = distance(event, other)
        camera.pan((event.clientX - from.clientX) / 2, (event.clientY - from.clientY) / 2)
        if (before > 0 && after > 0) camera.zoom(before / after)
      }
      return
    }
    if (mouse?.id !== event.pointerId) return
    const from = mouse.point
    mouse.point = event
    const gesture = cameraGesture(preferences().preset, event)
    if (gesture === 'orbit') camera.rotate(from, event)
    if (gesture === 'pan') camera.pan(event.clientX - from.clientX, event.clientY - from.clientY)
    if (gesture === 'zoom') camera.zoom(Math.exp((event.clientY - from.clientY) / 170))
  }, options)
  function release(event: PointerEvent) {
    touches.delete(event.pointerId)
    if (mouse?.id === event.pointerId) mouse = undefined
  }
  canvas.addEventListener('pointerup', release, options)
  canvas.addEventListener('pointercancel', release, options)
  canvas.addEventListener('lostpointercapture', release, options)
  return () => lifetime.abort()
}

export type PointerPosition = Pick<MouseEvent, 'clientX' | 'clientY'>

function distance(a: PointerPosition, b: PointerPosition) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}
