import type { CallExpressionKw, SourceRange } from '@src/lang/wasm'
import type { BaseUnit, RgbaColor } from '@src/lib/settings/settingsTypes'
import type { AsyncFn } from '@src/lib/types'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { v4 } from 'uuid'
import type { AnyMachineSnapshot } from 'xstate'

export const uuidv4 = v4

/**
 * Refresh the browser page after reporting to Plausible.
 */
export async function refreshPage(method = 'UI button') {
  if (window && 'plausible' in window) {
    const p = window.plausible as (
      event: string,
      options?: { props: Record<string, string> }
    ) => Promise<void>
    // Send a refresh event to Plausible so we can track how often users get stuck
    await p('Refresh', {
      props: {
        method,
        // optionally add more data here
      },
    })
  }

  // Window may not be available in some environments
  window?.location.reload()
}

export function activeFocusIsInput() {
  return document.activeElement && isInputElement(document.activeElement)
}

function isInputElement(
  element: EventTarget
): element is HTMLInputElement | HTMLTextAreaElement {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement
  )
}

/**
 * Get all labels for a keyword call expression.
 */
export function allLabels(callExpression: CallExpressionKw): string[] {
  return callExpression.arguments
    .map((a) => a.label?.name)
    .filter((a) => a !== undefined)
}

/**
 * A safer type guard for arrays since the built-in Array.isArray() asserts `any[]`.
 */
export function isArray(val: unknown): val is readonly unknown[] {
  // eslint-disable-next-line no-restricted-syntax
  return Array.isArray(val)
}

export function areArraysEqual<T>(a: T[], b: T[]): boolean {
  if (a.length !== b.length) return false
  const set1 = new Set(a)
  return b.every((element) => set1.has(element))
}

export type SafeArray<T> = Omit<Array<T>, number> & {
  [index: number]: T | undefined
}

/**
 * An alternative to `Object.keys()` that returns an array of keys with types.
 *
 * It's UNSAFE because because of TS's structural subtyping and how at runtime, you can
 * extend a JS object with whatever keys you want.
 *
 * Why we shouldn't be extending objects with arbitrary keys at run time, the structural subtyping
 * issue could be a confusing bug, for example, in the below snippet `myKeys` is typed as
 * `('x' | 'y')[]` but is really `('x' | 'y' | 'name')[]`
 * ```ts
 * interface Point { x: number; y: number }
 * interface NamedPoint { x: number; y: number; name: string }
 *
 * let point: Point = { x: 1, y: 2 }
 * let namedPoint: NamedPoint = { x: 1, y: 2, name: 'A' }
 *
 * // Structural subtyping allows this assignment
 * point = namedPoint  // This is allowed because NamedPoint has all properties of Point
 * const myKeys = unsafeTypedKeys(point) // typed as ('x' | 'y')[] but is really ('x' | 'y' | 'name')[]
 * ```
 */
export function unsafeTypedKeys<T extends object>(obj: T): Array<keyof T> {
  return Object.keys(obj) as Array<keyof T>
}
/*
 * Predicate that checks if a value is not null and not undefined.  This is
 * useful for functions like Array::filter() and Array::find() that have
 * overloads that accept a type guard.
 */
export function isNonNullable<T>(val: T): val is NonNullable<T> {
  return val !== null && val !== undefined
}

export function isOverlap(a: SourceRange, b: SourceRange) {
  const [startingRange, secondRange] = a[0] < b[0] ? [a, b] : [b, a]
  const [lastOfFirst, firstOfSecond] = [startingRange[1], secondRange[0]]
  return lastOfFirst >= firstOfSecond
}

export function getLength(a: [number, number], b: [number, number]): number {
  const x = b[0] - a[0]
  const y = b[1] - a[1]
  return Math.sqrt(x * x + y * y)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * Calculates the angle in degrees between two vectors in 2D.
 * The angle is normalized to the range (-180, 180].
 *
 * @param a The first vector as a tuple [x, y].
 * @param b The second vector as a tuple [x, y].
 * @returns The normalized angle in degrees between vectors a and b.
 */
export function getAngle(a: [number, number], b: [number, number]): number {
  const x = b[0] - a[0]
  const y = b[1] - a[1]
  // Note that this normalization is only meaningful in edge-cases and could
  // potentially be removed.
  // It turns -180 into 180, so makes the output [-180, 180] -> (-180, 180].
  return normaliseAngle((Math.atan2(y, x) * 180) / Math.PI)
}

/**
 * Normalizes an angle to the range [-180, 180].
 *
 * This function takes an angle in degrees and normalizes it so that the result is always within the range of -180 to 180 degrees. This is useful for ensuring consistent angle measurements where the direction (positive or negative) is significant.
 *
 * @param angle The angle in degrees to be normalized.
 * @returns The normalized angle in the range [-180, 180].
 */
export function normaliseAngle(angle: number): number {
  const result = ((angle % 360) + 360) % 360
  return result > 180 ? result - 360 : result
}

export function throttle<T>(
  func: (args: T) => any,
  wait: number
): (args: T) => any {
  let timeout: ReturnType<typeof setTimeout> | null
  let latestArgs: T
  let latestTimestamp: number

  function later() {
    timeout = null
    func(latestArgs)
  }

  function throttled(args: T) {
    const currentTimestamp = Date.now()
    latestArgs = args

    if (!latestTimestamp || currentTimestamp - latestTimestamp >= wait) {
      // The wait is over

      if (timeout) {
        // The wait is over but a delayed call is still pending. That would
        // send these same args a second time, so cancel it.
        clearTimeout(timeout)
        timeout = null
      }
      latestTimestamp = currentTimestamp
      func(latestArgs)
    } else if (!timeout) {
      timeout = setTimeout(later, wait - (currentTimestamp - latestTimestamp))
    }
  }

  return throttled
}

// takes a function and executes it after the wait time, if the function is called again before the wait time is up, the timer is reset
export function deferredCallback<T>(func: (args: T) => any, wait: number) {
  let timeout: ReturnType<typeof setTimeout> | null
  let latestArgs: T
  let running: Promise<void> | null = null

  function invoke() {
    timeout = null
    const invocation = Promise.resolve(func(latestArgs)).then(() => undefined)
    running = invocation
    void invocation.then(
      () => {
        if (running === invocation) running = null
      },
      () => {
        if (running === invocation) running = null
      }
    )
    return invocation
  }

  function later() {
    void invoke()
  }

  function deferred(args: T) {
    latestArgs = args
    if (timeout) {
      clearTimeout(timeout)
    }
    timeout = setTimeout(later, wait)
  }

  deferred.flush = async () => {
    while (running || timeout) {
      if (running) {
        await running
        continue
      }

      clearTimeout(timeout as ReturnType<typeof setTimeout>)
      await invoke()
    }
  }

  return deferred
}

/**
 * Wrap an async function so that it can be called in a sync context, catching
 * rejections.
 *
 * It's common to want to run an async function in a sync context, like an event
 * handler or callback.  But we want to catch errors.
 *
 * Note: The returned function doesn't block.  This isn't magic.
 *
 * @param onReject This callback type is from Promise.prototype.catch.
 */
export function toSync<F extends AsyncFn<F>>(
  fn: F,
  onReject: (reason: any) => PromiseLike<null | undefined> | null | undefined
): (...args: Parameters<F>) => void {
  return (...args: Parameters<F>) => {
    void fn(...args).catch((...args) => {
      console.error(...args)
      return onReject(...args)
    })
  }
}

export function getNormalisedCoordinates(
  e: Pick<MouseEvent, 'clientX' | 'clientY'>,
  elVideo: Pick<HTMLElement, 'getBoundingClientRect'>,
  streamDimensions: {
    width: number
    height: number
  }
) {
  const { left, top, width, height } = elVideo?.getBoundingClientRect()
  const browserX = e.clientX - left
  const browserY = e.clientY - top
  return {
    x: Math.round((browserX / width) * streamDimensions.width),
    y: Math.round((browserY / height) * streamDimensions.height),
  }
}

// TODO: Remove the empty platform type.
export type Platform = 'macos' | 'windows' | 'linux' | ''

export function platform(): Platform {
  if (window.electron) {
    const platform = window.electron.platform ?? ''
    // https://nodejs.org/api/process.html#processplatform
    switch (platform) {
      case 'darwin':
        return 'macos'
      case 'win32':
        return 'windows'
      // We don't currently care to distinguish between these.
      case 'android':
      case 'freebsd':
      case 'linux':
      case 'openbsd':
      case 'sunos':
        return 'linux'
      default:
        console.error('Unknown desktop platform:', platform)
        return ''
    }
  }

  // navigator.platform is deprecated, but many browsers still support it, and
  // it's more accurate than userAgent and userAgentData in Playwright.
  if (
    navigator.platform?.indexOf('Mac') === 0 ||
    navigator.platform?.indexOf('iPhone') === 0 ||
    navigator.platform?.indexOf('iPad') === 0 ||
    // Vite tests running in HappyDOM.
    navigator.platform?.indexOf('Darwin') >= 0
  ) {
    return 'macos'
  }
  if (navigator.platform === 'Windows' || navigator.platform === 'Win32') {
    return 'windows'
  }
  if (navigator.platform?.indexOf('Linux') === 0) {
    return 'linux'
  }

  // Chrome only, but more accurate than userAgent.
  let userAgentDataPlatform: unknown
  if (
    'userAgentData' in navigator &&
    navigator.userAgentData &&
    typeof navigator.userAgentData === 'object' &&
    'platform' in navigator.userAgentData
  ) {
    userAgentDataPlatform = navigator.userAgentData.platform
    if (userAgentDataPlatform === 'macOS') return 'macos'
    if (userAgentDataPlatform === 'Windows') return 'windows'
  }

  if (navigator.userAgent.indexOf('Mac') !== -1) {
    return 'macos'
  } else if (navigator.userAgent.indexOf('Win') !== -1) {
    return 'windows'
  } else if (navigator.userAgent.indexOf('Linux') !== -1) {
    return 'linux'
  }
  console.error(
    'Unknown web platform:',
    navigator.platform,
    userAgentDataPlatform,
    navigator.userAgent
  )
  return ''
}

/**
 * Get the list of delete key names for the current platform.
 * Backspace only on macOS as Windows and Linux have dedicated Delete key.
 * `navigator.platform` is deprecated, but the alternative `navigator.userAgentData.platform` is not reliable
 *
 * @returns Array of key names that should be treated as delete keys for the current platform
 */
export function getDeleteKeys(): string[] {
  return platform() === 'macos'
    ? ['backspace', 'delete', 'del']
    : ['delete', 'del']
}

export function XOR(bool1: boolean, bool2: boolean): boolean {
  return (bool1 || bool2) && !(bool1 && bool2)
}

export function getActorNextEvents(snapshot: AnyMachineSnapshot) {
  return [...new Set([...snapshot._nodes.flatMap((sn) => sn.ownEvents)])]
}

// A number can start after a range operator, but never inside a word or decimal.
const dragNumber = /(?<=^|[^\p{Alphabetic}\d_.]|\.\.)(?:\d*\.)?\d+(?!\.\d)/u
const kclSuffix = /_?(?:mm|cm|m|inch|in|ft|yd|deg|rad)?(?![\p{Alphabetic}\d_])/u
export const onMouseDragRegex = new RegExp(
  `-?${dragNumber.source}(?=${kclSuffix.source})`,
  'gu'
)

export function simulateOnMouseDragMatch(text: string) {
  return text.match(onMouseDragRegex)
}

export function roundOff(num: number, precision: number = 2): number {
  const x = Math.pow(10, precision)
  return Math.round(num * x) / x
}

export function baseUnitToMm(baseUnit: BaseUnit): number {
  switch (baseUnit) {
    case 'mm':
      return 1
    case 'cm':
      return 10
    case 'm':
      return 1000
    case 'in':
      return 25.4
    case 'ft':
      return 304.8
    case 'yd':
      return 914.4
  }

  console.error(`Unsupported base unit: ${String(baseUnit)}`)
  return Number.NaN
}

export function mmToBaseUnit(
  value: number,
  decimalPlaces: number,
  baseUnit: BaseUnit
): number {
  const mmPerBaseUnit = baseUnitToMm(baseUnit)
  const valueInBaseUnit = value / mmPerBaseUnit

  // Prepare input for toFixed
  let digits = Math.trunc(decimalPlaces)
  if (!Number.isFinite(digits) || digits < 0) digits = 0
  if (digits > 100) digits = 100

  const roundedValue = Number(valueInBaseUnit.toFixed(digits))
  return Object.is(roundedValue, -0) ? 0 : roundedValue
}

export function roundOffWithUnits(
  numWithUnits: string,
  precision: number = 2
): string {
  const match = numWithUnits.match(
    /^([+-]?[\d.]+(?:[eE][+-]?\d+)?)([a-zA-Z_?]+)$/
  )
  let num: string
  let suffix: string
  if (match) {
    num = match[1]
    suffix = match[2] ?? ''
  } else {
    // If no match, assume it's just a number with no units.
    num = numWithUnits
    suffix = ''
  }
  const parsedNum = parseFloat(num)
  if (Number.isNaN(parsedNum)) {
    // If parsing fails, return the original string.
    return numWithUnits
  }
  const roundedNum = roundOff(parsedNum, precision)
  return `${roundedNum}${suffix}`
}

/**
 * Determine if the number as a string has any precision in the decimal places
 * '1' -> 0
 * '1.0' -> 1
 * '1.01' -> 2
 */
function getPrecision(text: string): number {
  const wholeFractionSplit = text.split('.')
  const precision =
    wholeFractionSplit.length === 2 ? wholeFractionSplit[1].split('').length : 0
  return precision
}

/**
 * Determines if a number string has a leading digit
 * 0.1 -> yes
 * -0.1 -> yes
 * .1 -> no
 * 10.1 -> no
 * The text.split('.') should evaluate to ['','<decimals>']
 */
export function hasLeadingZero(text: string): boolean {
  const wholeFractionSplit = text.split('.')
  return wholeFractionSplit.length === 2
    ? wholeFractionSplit[0] === '0' || wholeFractionSplit[0] === '-0'
    : false
}

export function hasDigitsLeftOfDecimal(text: string): boolean | undefined {
  const wholeFractionSplit = text.split('.')

  if (wholeFractionSplit.length === 2) {
    const wholeNumber = wholeFractionSplit[0]

    if (wholeNumber.length === 0) {
      return false
    } else {
      return true
    }
  }

  if (wholeFractionSplit.length === 1) {
    return true
  }

  // What if someone passes in 1..2.3.1...1.1.43
  return undefined
}

export function onDragNumberCalculation(text: string, e: MouseEvent) {
  const multiplier =
    e.shiftKey && e.metaKey ? 0.01 : e.metaKey ? 0.1 : e.shiftKey ? 10 : 1

  const delta = e.movementX * multiplier
  const hasPeriod = text.includes('.')
  const leadsWithZero = hasLeadingZero(text)
  const addition = Number(text) + delta
  const positiveAddition = e.movementX > 0
  const negativeAddition = e.movementX < 0
  const containsDigitsLeftOfDecimal = hasDigitsLeftOfDecimal(text)
  let precision = Math.max(
    getPrecision(text),
    getPrecision(multiplier.toString())
  )
  const newVal = roundOff(addition, precision)

  if (Number.isNaN(newVal)) {
    return
  }

  let formattedString = newVal.toString()
  if (hasPeriod && !formattedString.includes('.')) {
    // If the original number included a period lets add that back to the output string
    // e.g. '1.0' add +1 then we get 2, we want to send '2.0' back since the original one had a decimal place
    formattedString = formattedString.toString() + '.0'
  }

  /**
   * Whenever you add two numbers you can always remove the the leading zero the result will make sense
   * 1 + -0.01 = 0.99, the code would remove the leading 0 to make it .99 but since the number has a
   * digit left of the decimal to begin with I want to make it 0.99.
   * negativeAddition with fractional numbers will provide a leading 0.
   */
  const removeZeros =
    positiveAddition ||
    (negativeAddition && multiplier < 1 && !containsDigitsLeftOfDecimal)

  /**
   * If the original value has no leading 0
   * If if the new updated value has a leading zero
   * If the math operation means you can actually remove the zero.
   */
  if (!leadsWithZero && hasLeadingZero(formattedString) && removeZeros) {
    if (formattedString[0] === '-') {
      return ['-', formattedString.split('.')[1]].join('.')
    } else {
      return formattedString.substring(1)
    }
  }

  return formattedString
}

export function onMouseDragMakeANewNumber(
  text: string,
  setText: (t: string) => void,
  e: MouseEvent
) {
  const newVal = onDragNumberCalculation(text, e)
  if (!newVal) return
  setText(newVal)
}

export function isClockwise(points: [number, number][]): boolean {
  // Need at least 3 points to determine orientation
  if (points.length < 3) {
    return false
  }

  // Calculate the sum of (x2 - x1) * (y2 + y1) for all edges
  // This is the "shoelace formula" for calculating the signed area
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const current = points[i]
    const next = points[(i + 1) % points.length]
    sum += (next[0] - current[0]) * (next[1] + current[1])
  }

  // If sum is positive, the points are in clockwise order
  return sum > 0
}

/** Capitalise a string's first character */
export function capitaliseFC(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1)
}

/**
 * Converts a binary buffer to a UUID string.
 *
 * @param buffer - The binary buffer containing the UUID bytes.
 * @returns A string representation of the UUID in the format 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'.
 */
export function binaryToUuid(binaryData: Buffer | Uint8Array | string): string {
  if (typeof binaryData === 'string') {
    return binaryData
  }

  let buffer: Uint8Array

  // Handle direct Buffer or Uint8Array
  if (binaryData instanceof Uint8Array || Buffer.isBuffer(binaryData)) {
    buffer = binaryData
  } else {
    console.error('Invalid input type: expected Uint8Array')
    return ''
  }

  // Ensure we have exactly 16 bytes (128 bits) for a UUID
  if (buffer.length !== 16) {
    // For debugging
    console.log('Buffer length:', buffer.length)
    console.log('Buffer content:', Array.from(buffer))
    console.error('UUID must be exactly 16 bytes')
    return ''
  }

  // Convert each byte to a hex string and pad with zeros if needed
  const hexValues = Array.from(buffer).map((byte) =>
    byte.toString(16).padStart(2, '0')
  )

  // Format into UUID structure (8-4-4-4-12 characters)
  return [
    hexValues.slice(0, 4).join(''),
    hexValues.slice(4, 6).join(''),
    hexValues.slice(6, 8).join(''),
    hexValues.slice(8, 10).join(''),
    hexValues.slice(10, 16).join(''),
  ].join('-')
}

export function getModuleId(sourceRange: SourceRange) {
  return sourceRange[2]
}

export function getInVariableCase(name: string, prefixIfDigit = 'm') {
  // As of 2025-04-08, standard case for KCL variables is camelCase
  const startsWithANumber = !Number.isNaN(Number(name.charAt(0)))
  const paddedName = startsWithANumber ? `${prefixIfDigit}${name}` : name

  // From https://www.30secondsofcode.org/js/s/string-case-conversion/#word-boundary-identification
  const r = /[A-Z]{2,}(?=[A-Z][a-z]+[0-9]*|\b)|[A-Z]?[a-z]+[0-9]*|[A-Z]|[0-9]+/g
  const boundaryIdentification = paddedName.match(r)
  if (!boundaryIdentification) {
    return undefined
  }

  const likelyPascalCase = boundaryIdentification
    .map((x) => x.slice(0, 1).toUpperCase() + x.slice(1).toLowerCase())
    .join('')
  if (!likelyPascalCase) {
    return undefined
  }

  return likelyPascalCase.slice(0, 1).toLowerCase() + likelyPascalCase.slice(1)
}

export async function engineStreamZoomToFit({
  engineCommandManager,
  padding,
}: {
  engineCommandManager: Pick<ConnectionManager, 'sendSceneCommand'>
  padding: number
}) {
  // It makes sense to also call zoom to fit here, when a new file is
  // loaded for the first time, but not overtaking the work kevin did
  // so the camera isn't moving all the time.
  await engineCommandManager.sendSceneCommand({
    type: 'modeling_cmd_req',
    cmd_id: uuidv4(),
    cmd: {
      type: 'zoom_to_fit',
      object_ids: [], // leave empty to zoom to all objects
      padding, // padding around the objects
      animated: false, // don't animate the zoom for now
    },
  })
}

export async function engineViewIsometric({
  engineCommandManager,
  padding,
}: {
  engineCommandManager: ConnectionManager
  padding: number
}) {
  /**
   * Default all users to view_isometric when loading into the engine.
   * This works for perspective projection and orthographic projection
   * This does not change the projection of the camera only the view direction which makes
   * it safe to use with either projection defaulted
   */
  await engineCommandManager.sendSceneCommand({
    type: 'modeling_cmd_req',
    cmd_id: uuidv4(),
    cmd: {
      type: 'view_isometric',
      padding, // padding around the objects
    },
  })

  /**
   * HACK: We need to update the gizmo, the command above doesn't trigger gizmo
   * to render which makes the axis point in an old direction.
   */
  await engineCommandManager.sendSceneCommand({
    type: 'modeling_cmd_req',
    cmd_id: uuidv4(),
    cmd: {
      type: 'default_camera_get_settings',
    },
  })
}

export function returnSelfOrGetHostNameFromURL(requestedEnvironment: string) {
  let environment = requestedEnvironment.trim()
  try {
    const tryToMakeAURL = new URL(requestedEnvironment)
    environment = tryToMakeAURL.hostname
  } catch (e) {
    // it is fine if it isn't a URL
    console.log('string is not a url, is that your intention?', e)
  }
  return environment
}

export function promiseFactory<T = void>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => {}
  let reject: (value: T | PromiseLike<T>) => void = () => {}
  const promise = new Promise<T>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

/**
 * Strips leading and trailing quotes (both single and double) from a string.
 * Removes any quote character from the beginning AND any quote character from the end,
 * regardless of whether they match. If the input is null/undefined, returns an empty string.
 *
 * @param str - The string to strip quotes from
 * @returns The string with quotes removed, or empty string if input is null/undefined
 *
 * @example
 * stripQuotes('"hello"') // returns 'hello'
 * stripQuotes("'world'") // returns 'world'
 * stripQuotes('"mixed\'') // returns 'mixed' (mismatched quotes)
 * stripQuotes('"only-leading') // returns 'only-leading'
 * stripQuotes('no-quotes') // returns 'no-quotes'
 * stripQuotes(null) // returns ''
 */
export function stripQuotes(str: string | null | undefined): string {
  return str?.replace(/^["']|["']$/g, '') || ''
}

/**
 * Type predicate to check if an object has a specific property.
 * Uses runtime checks without type assertions.
 */
export function hasProperty<K extends string>(
  obj: unknown,
  key: K
): obj is Record<K, unknown> {
  return typeof obj === 'object' && obj !== null && key in obj
}

/**
 * Type guard to check if a value is a Record with string keys.
 * More strict than a simple object check - excludes arrays and class
 * instances. Accepts plain objects and null-prototype dictionaries
 * (for example tables returned by smol-toml >= 1.9).
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function hexToRgba(hex: string): RgbaColor | null {
  const normalized = hex.replace('#', '').trim()
  const expanded =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => char + char)
          .join('')
      : normalized

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return null
  }

  const raw = parseInt(expanded, 16)
  const r = (raw >> 16) & 0xff
  const g = (raw >> 8) & 0xff
  const b = raw & 0xff

  return {
    r: r / 255,
    g: g / 255,
    b: b / 255,
    a: 1,
  }
}

/** Increment a per-key counter, starting missing keys at zero. */
export function incrementMapCounter<Key>(counts: Map<Key, number>, key: Key) {
  return counts.set(key, (counts.get(key) ?? 0) + 1)
}

/** Register a listener and return its disposer. */
export function subscribeToSet<T>(listeners: Set<T>, listener: T) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
