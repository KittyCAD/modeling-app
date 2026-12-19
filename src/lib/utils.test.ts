import type { SourceRange } from '@rust/kcl-lib/bindings/SourceRange'
import { topLevelRange } from '@src/lang/util'
import {
  clamp,
  getInVariableCase,
  hasDigitsLeftOfDecimal,
  hasLeadingZero,
  hexToRgba,
  isClockwise,
  isOverlap,
  mmToBaseUnit,
  onDragNumberCalculation,
  platform,
  roundOff,
  roundOffWithUnits,
  simulateOnMouseDragMatch,
  stripQuotes,
  throttle,
} from '@src/lib/utils'
import { afterEach, describe, expect, it, test, vi } from 'vitest'

describe('platform', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('prefers Linux over a macOS user agent and client hints', () => {
    vi.stubGlobal('navigator', {
      platform: 'Linux x86_64',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      userAgentData: { platform: 'macOS' },
    })

    expect(platform()).toBe('linux')
  })
})

describe('throttle', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function setup() {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const calls: number[] = []
    const throttled = throttle((n: number) => calls.push(n), 100)
    return { calls, throttled }
  }

  it('delivers the latest call once the wait has passed', () => {
    const { calls, throttled } = setup()
    throttled(1)
    vi.advanceTimersByTime(10)
    throttled(2)
    vi.advanceTimersByTime(100)
    expect(calls).toEqual([1, 2])
  })

  it('does not repeat a call when its trailing timer fires late', () => {
    const { calls, throttled } = setup()
    throttled(1)
    vi.advanceTimersByTime(10)
    throttled(2)
    // The wait has passed but the timer callback has not run yet.
    vi.setSystemTime(1150)
    throttled(3)
    vi.runOnlyPendingTimers()
    expect(calls).toEqual([1, 3])
  })
})

describe('testing isOverlapping', () => {
  testBothOrders(topLevelRange(0, 3), topLevelRange(3, 10))
  testBothOrders(topLevelRange(0, 5), topLevelRange(3, 4))
  testBothOrders(topLevelRange(0, 5), topLevelRange(5, 10))
  testBothOrders(topLevelRange(0, 5), topLevelRange(6, 10), false)
  testBothOrders(topLevelRange(0, 5), topLevelRange(-1, 1))
  testBothOrders(topLevelRange(0, 5), topLevelRange(-1, 0))
  testBothOrders(topLevelRange(0, 5), topLevelRange(-2, -1), false)
  testBothOrders(topLevelRange(0, 10), topLevelRange(3, 6))
  testBothOrders(topLevelRange(0, 10), topLevelRange(0, 10))
})

function testBothOrders(a: SourceRange, b: SourceRange, result = true) {
  it(`test is overlapping ${a} ${b}`, () => {
    expect(isOverlap(a, b)).toBe(result)
    expect(isOverlap(b, a)).toBe(result)
  })
}

describe('testing roundOff', () => {
  it('defaults to 2 decimal places', () => {
    expect(roundOff(1.23456789)).toBe(1.23)
  })
  it('rounds off to 3 decimal places', () => {
    expect(roundOff(1.23456789, 3)).toBe(1.235)
  })
  it('works with whole numbers', () => {
    expect(roundOff(1.23456789, 0)).toBe(1)
  })
  it('rounds up ok', () => {
    expect(roundOff(1.273456789, 1)).toBe(1.3)
  })
})

describe('convertFromMm', () => {
  it('returns values unchanged for mm base unit (with decimal-place rounding)', () => {
    expect(mmToBaseUnit(1.23456789, 7, 'mm')).toBe(1.2345679)
  })

  it('converts millimeters to inches correctly', () => {
    expect(mmToBaseUnit(25.4, 7, 'in')).toBe(1)
    expect(mmToBaseUnit(-46.73446592950462, 7, 'in')).toBe(-1.8399396)
  })

  it('converts millimeters to feet correctly', () => {
    expect(mmToBaseUnit(304.8, 7, 'ft')).toBe(1)
  })

  it('normalizes negative zero to zero', () => {
    expect(mmToBaseUnit(-1e-9, 7, 'mm')).toBe(0)
  })

  it('rounds to the provided number of decimal places', () => {
    expect(mmToBaseUnit(12.345, 2, 'mm')).toBe(12.35)
  })

  it('guards against invalid decimal-place values', () => {
    expect(mmToBaseUnit(12.345, Number.NaN, 'mm')).toBe(12)
    expect(mmToBaseUnit(12.345, -4, 'mm')).toBe(12)
  })
})

describe('clamp', () => {
  it('returns the input when it is within range', () => {
    expect(clamp(5, 0, 10)).toBe(5)
  })

  it('clamps values below the minimum', () => {
    expect(clamp(-1, 0, 10)).toBe(0)
  })

  it('clamps values above the maximum', () => {
    expect(clamp(11, 0, 10)).toBe(10)
  })
})

describe('roundOffWithUnits', () => {
  it('works with no units', () => {
    expect(roundOffWithUnits('1.23456789')).toBe('1.23')
    expect(roundOffWithUnits('1.23456789', 3)).toBe('1.235')
    expect(roundOffWithUnits('1.', 3)).toBe('1')
    expect(roundOffWithUnits('-1.23456789')).toBe('-1.23')
    expect(roundOffWithUnits('-1.23456789', 3)).toBe('-1.235')
    expect(roundOffWithUnits('-1.', 3)).toBe('-1')
  })
  it('works with standard units', () => {
    expect(roundOffWithUnits('1.23456789mm', 3)).toBe('1.235mm')
    expect(roundOffWithUnits('1.23456789m', 3)).toBe('1.235m')
    expect(roundOffWithUnits('1.23456789in', 3)).toBe('1.235in')
    expect(roundOffWithUnits('1.23456789_', 3)).toBe('1.235_')
    expect(roundOffWithUnits('1._', 3)).toBe('1_')
    expect(roundOffWithUnits('-1.23456789mm', 3)).toBe('-1.235mm')
    expect(roundOffWithUnits('-1.23456789m', 3)).toBe('-1.235m')
    expect(roundOffWithUnits('-1.23456789in', 3)).toBe('-1.235in')
    expect(roundOffWithUnits('-1.23456789_', 3)).toBe('-1.235_')
    expect(roundOffWithUnits('-1._', 3)).toBe('-1_')
    expect(roundOffWithUnits('1.23456789e3mm', 3)).toBe('1234.568mm')
    expect(roundOffWithUnits('1.23456789e3m', 3)).toBe('1234.568m')
    expect(roundOffWithUnits('1.23456789e3in', 3)).toBe('1234.568in')
    expect(roundOffWithUnits('1.23456789e3_', 3)).toBe('1234.568_')
    expect(roundOffWithUnits('1.e3_', 3)).toBe('1000_')
    expect(roundOffWithUnits('1e3_', 3)).toBe('1000_')
    expect(roundOffWithUnits('1.23456789e-3mm', 3)).toBe('0.001mm')
    expect(roundOffWithUnits('1.23456789e-3m', 3)).toBe('0.001m')
    expect(roundOffWithUnits('1.23456789e-3in', 3)).toBe('0.001in')
    expect(roundOffWithUnits('1.23456789e-3_', 3)).toBe('0.001_')
    expect(roundOffWithUnits('1.e-3_', 3)).toBe('0.001_')
    expect(roundOffWithUnits('1e-3_', 3)).toBe('0.001_')
  })
  it('works with weird units', () => {
    expect(roundOffWithUnits('1.23456789_?', 3)).toBe('1.235_?')
    expect(roundOffWithUnits('-1.23456789_?', 3)).toBe('-1.235_?')
  })
  it('returns the original string when used with something not parsable as a number', () => {
    expect(roundOffWithUnits('foo', 3)).toBe('foo')
  })
})

describe('testing hasLeadingZero', () => {
  it('.1 should have no leading zero', () => {
    const actual = hasLeadingZero('.1')
    const expected = false
    expect(actual).toBe(expected)
  })
  it('1.1 should have no leading zero', () => {
    const actual = hasLeadingZero('1.1')
    const expected = false
    expect(actual).toBe(expected)
  })
  it('0.1 should have leading zero', () => {
    const actual = hasLeadingZero('0.1')
    const expected = true
    expect(actual).toBe(expected)
  })
  it('10 should have no leading zero', () => {
    const actual = hasLeadingZero('10')
    const expected = false
    expect(actual).toBe(expected)
  })
  it('0.375 should have leading zero', () => {
    const actual = hasLeadingZero('0.375')
    const expected = true
    expect(actual).toBe(expected)
  })
  it('-0.375 should have leading zero', () => {
    const actual = hasLeadingZero('-0.375')
    const expected = true
    expect(actual).toBe(expected)
  })
  it('-0.0 should have leading zero', () => {
    const actual = hasLeadingZero('-0.0')
    const expected = true
    expect(actual).toBe(expected)
  })
  it('0.0 should have leading zero', () => {
    const actual = hasLeadingZero('0.0')
    const expected = true
    expect(actual).toBe(expected)
  })
})

describe('testing hasDigitsLeftOfDecimal', () => {
  it('0.25 should be whole', () => {
    const actual = hasDigitsLeftOfDecimal('0.25')
    const expected = true
    expect(actual).toBe(expected)
  })
})

describe('testing simulateOnMouseDragMatch', () => {
  it('drags the whole decimal and leaves the unit in place', () => {
    const source = 'height = 12.7mm'
    const text = simulateOnMouseDragMatch(source)?.[0] ?? ''
    const drag = new MouseEvent('mousemove', { movementX: 4 })
    const value = onDragNumberCalculation(text, drag)
    expect(source.replace(text, value ?? text)).toBe('height = 16.7mm')
  })

  it('excludes KCL unit and count suffixes', () => {
    const code = '[-3mm, 4.5_cm, .5inch, -0.2rad, 2_]'
    expect(simulateOnMouseDragMatch(code)).toEqual([
      '-3',
      '4.5',
      '.5',
      '-0.2',
      '2',
    ])
  })

  it('leaves trailing periods and range operators in place', () => {
    expect(simulateOnMouseDragMatch('1. 0..12mm')).toEqual(['1', '0', '12'])
    expect(simulateOnMouseDragMatch('0..<2.25_in')).toEqual(['0', '2.25'])
    expect(simulateOnMouseDragMatch('0...5')).toEqual(['0', '.5'])
  })

  it('skips identifiers and partial numbers', () => {
    const code = 'part2mm width_3 π4 part12.7mm 12.7mmExtra 5.6foo'
    expect(simulateOnMouseDragMatch(code)).toBeNull()
  })

  // positive numbers

  it('works with 0.0', () => {
    const actual = simulateOnMouseDragMatch('0.0')
    const expected = ['0.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 0.1', () => {
    const actual = simulateOnMouseDragMatch('0.1')
    const expected = ['0.1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 0.10', () => {
    const actual = simulateOnMouseDragMatch('0.10')
    const expected = ['0.10']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 0.100', () => {
    const actual = simulateOnMouseDragMatch('0.100')
    const expected = ['0.100']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 0.01', () => {
    const actual = simulateOnMouseDragMatch('0.01')
    const expected = ['0.01']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 0.001', () => {
    const actual = simulateOnMouseDragMatch('0.001')
    const expected = ['0.001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 0.0001', () => {
    const actual = simulateOnMouseDragMatch('0.0001')
    const expected = ['0.0001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .0', () => {
    const actual = simulateOnMouseDragMatch('.0')
    const expected = ['.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .1', () => {
    const actual = simulateOnMouseDragMatch('.1')
    const expected = ['.1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .10', () => {
    const actual = simulateOnMouseDragMatch('.10')
    const expected = ['.10']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .100', () => {
    const actual = simulateOnMouseDragMatch('.100')
    const expected = ['.100']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .1000', () => {
    const actual = simulateOnMouseDragMatch('.1000')
    const expected = ['.1000']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .01', () => {
    const actual = simulateOnMouseDragMatch('.01')
    const expected = ['.01']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .001', () => {
    const actual = simulateOnMouseDragMatch('.001')
    const expected = ['.001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with .0001', () => {
    const actual = simulateOnMouseDragMatch('.0001')
    const expected = ['.0001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 1.0', () => {
    const actual = simulateOnMouseDragMatch('1.0')
    const expected = ['1.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 10.0', () => {
    const actual = simulateOnMouseDragMatch('10.0')
    const expected = ['10.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 100.0', () => {
    const actual = simulateOnMouseDragMatch('100.0')
    const expected = ['100.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 1000.0', () => {
    const actual = simulateOnMouseDragMatch('1000.0')
    const expected = ['1000.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 1.1', () => {
    const actual = simulateOnMouseDragMatch('1.1')
    const expected = ['1.1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 10.01', () => {
    const actual = simulateOnMouseDragMatch('10.01')
    const expected = ['10.01']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 1', () => {
    const actual = simulateOnMouseDragMatch('1')
    const expected = ['1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 10', () => {
    const actual = simulateOnMouseDragMatch('10')
    const expected = ['10']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 100', () => {
    const actual = simulateOnMouseDragMatch('100')
    const expected = ['100']
    expect(actual).toStrictEqual(expected)
  })

  it('works with 1000', () => {
    const actual = simulateOnMouseDragMatch('1000')
    const expected = ['1000']
    expect(actual).toStrictEqual(expected)
  })

  // negative numbers

  it('works with -0.0', () => {
    const actual = simulateOnMouseDragMatch('-0.0')
    const expected = ['-0.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -0.1', () => {
    const actual = simulateOnMouseDragMatch('-0.1')
    const expected = ['-0.1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -0.10', () => {
    const actual = simulateOnMouseDragMatch('-0.10')
    const expected = ['-0.10']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -0.100', () => {
    const actual = simulateOnMouseDragMatch('-0.100')
    const expected = ['-0.100']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -0.01', () => {
    const actual = simulateOnMouseDragMatch('-0.01')
    const expected = ['-0.01']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -0.001', () => {
    const actual = simulateOnMouseDragMatch('-0.001')
    const expected = ['-0.001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -0.0001', () => {
    const actual = simulateOnMouseDragMatch('-0.0001')
    const expected = ['-0.0001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.0', () => {
    const actual = simulateOnMouseDragMatch('-.0')
    const expected = ['-.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.1', () => {
    const actual = simulateOnMouseDragMatch('-.1')
    const expected = ['-.1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.10', () => {
    const actual = simulateOnMouseDragMatch('-.10')
    const expected = ['-.10']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.100', () => {
    const actual = simulateOnMouseDragMatch('-.100')
    const expected = ['-.100']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.1000', () => {
    const actual = simulateOnMouseDragMatch('-.1000')
    const expected = ['-.1000']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.01', () => {
    const actual = simulateOnMouseDragMatch('-.01')
    const expected = ['-.01']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.001', () => {
    const actual = simulateOnMouseDragMatch('-.001')
    const expected = ['-.001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -.0001', () => {
    const actual = simulateOnMouseDragMatch('-.0001')
    const expected = ['-.0001']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -1.0', () => {
    const actual = simulateOnMouseDragMatch('-1.0')
    const expected = ['-1.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -10.0', () => {
    const actual = simulateOnMouseDragMatch('-10.0')
    const expected = ['-10.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -100.0', () => {
    const actual = simulateOnMouseDragMatch('-100.0')
    const expected = ['-100.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -1000.0', () => {
    const actual = simulateOnMouseDragMatch('-1000.0')
    const expected = ['-1000.0']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -1.1', () => {
    const actual = simulateOnMouseDragMatch('-1.1')
    const expected = ['-1.1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -10.01', () => {
    const actual = simulateOnMouseDragMatch('-10.01')
    const expected = ['-10.01']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -1', () => {
    const actual = simulateOnMouseDragMatch('-1')
    const expected = ['-1']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -10', () => {
    const actual = simulateOnMouseDragMatch('-10')
    const expected = ['-10']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -100', () => {
    const actual = simulateOnMouseDragMatch('-100')
    const expected = ['-100']
    expect(actual).toStrictEqual(expected)
  })

  it('works with -1000', () => {
    const actual = simulateOnMouseDragMatch('-1000')
    const expected = ['-1000']
    expect(actual).toStrictEqual(expected)
  })

  it('works with =-500', () => {
    const actual = simulateOnMouseDragMatch('=-500')
    const expected = ['-500']
    expect(actual).toStrictEqual(expected)
  })

  it('works with =500', () => {
    const actual = simulateOnMouseDragMatch('=500')
    const expected = ['500']
    expect(actual).toStrictEqual(expected)
  })

  it('works with = 500', () => {
    const actual = simulateOnMouseDragMatch('= 500')
    const expected = ['500']
    expect(actual).toStrictEqual(expected)
  })
})

describe('testing onDragNumberCalculation', () => {
  // Need to simulate the MouseEvent object with limited values
  const positiveHundredsDecimalEvent = new MouseEvent('mousemove', {
    shiftKey: true,
    metaKey: true,
    movementX: 1,
  })
  const positiveTensDecimalEvent = new MouseEvent('mousemove', {
    metaKey: true,
    movementX: 1,
  })
  const positiveTensEvent = new MouseEvent('mousemove', {
    shiftKey: true,
    movementX: 1,
  })
  const positiveOnesEvent = new MouseEvent('mousemove', { movementX: 1 })
  const negativeHundredsDecimalEvent = new MouseEvent('mousemove', {
    shiftKey: true,
    metaKey: true,
    movementX: -1,
  })
  const negativeTensDecimalEvent = new MouseEvent('mousemove', {
    metaKey: true,
    movementX: -1,
  })
  const negativeTensEvent = new MouseEvent('mousemove', {
    shiftKey: true,
    movementX: -1,
  })
  const negativeOnesEvent = new MouseEvent('mousemove', { movementX: -1 })
  describe('positive direction', () => {
    describe('ones event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.0'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '2'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.5'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.66'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.375'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.1'
        expect(actual).toBe(expected)
      })

      test('works with .0', () => {
        const match = simulateOnMouseDragMatch('.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.0'
        expect(actual).toBe(expected)
      })

      test('works with 1.0', () => {
        const match = simulateOnMouseDragMatch('1.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '2.0'
        expect(actual).toBe(expected)
      })

      test('works with 1.66', () => {
        const match = simulateOnMouseDragMatch('1.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '2.66'
        expect(actual).toBe(expected)
      })

      test('works with 0.0000001', () => {
        const match = simulateOnMouseDragMatch('0.0000001')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.0000001'
        expect(actual).toBe(expected)
      })

      test('works with 9', () => {
        const match = simulateOnMouseDragMatch('9')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '10'
        expect(actual).toBe(expected)
      })

      test('works with 99', () => {
        const match = simulateOnMouseDragMatch('99')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '100'
        expect(actual).toBe(expected)
      })

      test('works with .123', () => {
        const match = simulateOnMouseDragMatch('.123')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveOnesEvent)
        const expected = '1.123'
        expect(actual).toBe(expected)
      })
    })
    describe('tens event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '10.0'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '11'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '10.5'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '10.66'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '10.375'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '10.1'
        expect(actual).toBe(expected)
      })

      test('works with 90', () => {
        const match = simulateOnMouseDragMatch('90')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '100'
        expect(actual).toBe(expected)
      })

      test('works with .0', () => {
        const match = simulateOnMouseDragMatch('.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '10.0'
        expect(actual).toBe(expected)
      })

      test('works with .1', () => {
        const match = simulateOnMouseDragMatch('.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, positiveTensEvent)
        const expected = '10.1'
        expect(actual).toBe(expected)
      })
    })
    describe('tens decimal event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '0.1'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '1.1'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '0.6'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '0.76'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '0.475'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '0.2'
        expect(actual).toBe(expected)
      })

      test('works with .1', () => {
        const match = simulateOnMouseDragMatch('.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '.2'
        expect(actual).toBe(expected)
      })

      test('works with 10', () => {
        const match = simulateOnMouseDragMatch('10')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '10.1'
        expect(actual).toBe(expected)
      })

      test('works with .0', () => {
        const match = simulateOnMouseDragMatch('.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '.1'
        expect(actual).toBe(expected)
      })

      test('works with .01', () => {
        const match = simulateOnMouseDragMatch('.01')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveTensDecimalEvent
        )
        const expected = '.11'
        expect(actual).toBe(expected)
      })
    })
    describe('hundreds decimal event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '0.01'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '1.01'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '0.51'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '0.67'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '0.385'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '0.11'
        expect(actual).toBe(expected)
      })

      test('works with .1', () => {
        const match = simulateOnMouseDragMatch('.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '.11'
        expect(actual).toBe(expected)
      })

      test('works with .11', () => {
        const match = simulateOnMouseDragMatch('.11')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '.12'
        expect(actual).toBe(expected)
      })

      test('works with 10', () => {
        const match = simulateOnMouseDragMatch('10')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '10.01'
        expect(actual).toBe(expected)
      })

      test('works with 10.02', () => {
        const match = simulateOnMouseDragMatch('10.02')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          positiveHundredsDecimalEvent
        )
        const expected = '10.03'
        expect(actual).toBe(expected)
      })
    })
  })

  // NEGATIVE DIRECTION

  describe('negative direction', () => {
    describe('ones event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-1.0'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '0'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-0.5'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-0.34'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-0.625'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-0.9'
        expect(actual).toBe(expected)
      })

      test('works with .0', () => {
        const match = simulateOnMouseDragMatch('.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-1.0'
        expect(actual).toBe(expected)
      })

      test('works with 1.0', () => {
        const match = simulateOnMouseDragMatch('1.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '0.0'
        expect(actual).toBe(expected)
      })

      test('works with 1.66', () => {
        const match = simulateOnMouseDragMatch('1.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '0.66'
        expect(actual).toBe(expected)
      })

      test('works with 0.0000001', () => {
        const match = simulateOnMouseDragMatch('0.0000001')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-0.9999999'
        expect(actual).toBe(expected)
      })

      test('works with 9', () => {
        const match = simulateOnMouseDragMatch('9')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '8'
        expect(actual).toBe(expected)
      })

      test('works with 100', () => {
        const match = simulateOnMouseDragMatch('100')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '99'
        expect(actual).toBe(expected)
      })

      test('works with .123', () => {
        const match = simulateOnMouseDragMatch('.123')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeOnesEvent)
        const expected = '-0.877'
        expect(actual).toBe(expected)
      })
    })
    describe('tens event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-10.0'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-9'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-9.5'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-9.34'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-9.625'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-9.9'
        expect(actual).toBe(expected)
      })

      test('works with 90', () => {
        const match = simulateOnMouseDragMatch('90')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '80'
        expect(actual).toBe(expected)
      })

      test('works with .0', () => {
        const match = simulateOnMouseDragMatch('.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-10.0'
        expect(actual).toBe(expected)
      })

      test('works with .1', () => {
        const match = simulateOnMouseDragMatch('.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(matchedText, negativeTensEvent)
        const expected = '-9.9'
        expect(actual).toBe(expected)
      })
    })
    describe('tens decimal event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '-0.1'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '0.9'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '0.4'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '0.56'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '0.275'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '0.0'
        expect(actual).toBe(expected)
      })

      test('works with .1', () => {
        const match = simulateOnMouseDragMatch('.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '.0'
        expect(actual).toBe(expected)
      })

      test('works with 10', () => {
        const match = simulateOnMouseDragMatch('10')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '9.9'
        expect(actual).toBe(expected)
      })

      test('works with .0', () => {
        const match = simulateOnMouseDragMatch('.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '-.1'
        expect(actual).toBe(expected)
      })

      test('works with .01', () => {
        const match = simulateOnMouseDragMatch('.01')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeTensDecimalEvent
        )
        const expected = '-.09'
        expect(actual).toBe(expected)
      })
    })
    describe('hundreds decimal event', () => {
      test('works with 0.0', () => {
        const match = simulateOnMouseDragMatch('0.0')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '-0.01'
        expect(actual).toBe(expected)
      })

      test('works with 1', () => {
        const match = simulateOnMouseDragMatch('1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '0.99'
        expect(actual).toBe(expected)
      })

      test('works with 0.5', () => {
        const match = simulateOnMouseDragMatch('0.5')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '0.49'
        expect(actual).toBe(expected)
      })

      test('works with 0.66', () => {
        const match = simulateOnMouseDragMatch('0.66')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '0.65'
        expect(actual).toBe(expected)
      })

      test('works with 0.375', () => {
        const match = simulateOnMouseDragMatch('0.375')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '0.365'
        expect(actual).toBe(expected)
      })

      test('works with 0.1', () => {
        const match = simulateOnMouseDragMatch('0.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '0.09'
        expect(actual).toBe(expected)
      })

      test('works with .1', () => {
        const match = simulateOnMouseDragMatch('.1')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '.09'
        expect(actual).toBe(expected)
      })

      test('works with .11', () => {
        const match = simulateOnMouseDragMatch('.11')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '.1'
        expect(actual).toBe(expected)
      })

      test('works with 10', () => {
        const match = simulateOnMouseDragMatch('10')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '9.99'
        expect(actual).toBe(expected)
      })

      test('works with 10.02', () => {
        const match = simulateOnMouseDragMatch('10.02')
        const matchedText = match ? match[0] : ''
        const actual = onDragNumberCalculation(
          matchedText,
          negativeHundredsDecimalEvent
        )
        const expected = '10.01'
        expect(actual).toBe(expected)
      })
    })
  })
})

describe('testing isClockwise', () => {
  it('returns for counter clockwise points', () => {
    // Points in clockwise order (rectangle)
    const clockwisePoints: [number, number][] = [
      [0, 0], // bottom-left
      [10, 0], // bottom-right
      [10, 10], // top-right
      [0, 10], // top-left
    ]
    expect(isClockwise(clockwisePoints)).toBe(false)
  })

  it('returns true for clockwise points', () => {
    // Points in counter-clockwise order (rectangle)
    const counterClockwisePoints: [number, number][] = [
      [0, 0], // bottom-left
      [0, 10], // top-left
      [10, 10], // top-right
      [10, 0], // bottom-right
    ]
    expect(isClockwise(counterClockwisePoints)).toBe(true)
  })

  it('returns false for less than 3 points', () => {
    expect(
      isClockwise([
        [0, 0],
        [10, 10],
      ])
    ).toBe(false)
    expect(isClockwise([[0, 0]])).toBe(false)
    expect(isClockwise([])).toBe(false)
  })

  it('correctly identifies counter-clockwise triangle', () => {
    const clockwiseTriangle: [number, number][] = [
      [0, 0],
      [10, 0],
      [5, 10],
    ]
    expect(isClockwise(clockwiseTriangle)).toBe(false)
  })

  it('correctly identifies clockwise triangle', () => {
    const counterClockwiseTriangle: [number, number][] = [
      [0, 0],
      [5, 10],
      [10, 0],
    ]
    expect(isClockwise(counterClockwiseTriangle)).toBe(true)
  })
})

describe('testing getInVariableCase', () => {
  it('properly parses cylinder into cylinder', () => {
    expect(getInVariableCase('cylinder')).toBe('cylinder')
  })
  it('properly parses my-ugly_Cased_Part123 into myUglyCasedPart', () => {
    expect(getInVariableCase('my-ugly_Cased_Part123')).toBe(
      'myUglyCasedPart123'
    )
  })
  it('properly parses PascalCase into pascalCase', () => {
    expect(getInVariableCase('PascalCase')).toBe('pascalCase')
  })
  it('properly parses my/File/Path into myFilePath', () => {
    expect(getInVariableCase('my/File/Path')).toBe('myFilePath')
  })
  it('properly parses prefixes 1120t74-pipe.step', () => {
    expect(getInVariableCase('1120t74-pipe')).toBe('m1120T74Pipe')
    expect(getInVariableCase('1120t74-pipe', 'p')).toBe('p1120T74Pipe')
  })
})

describe('testing stripQuotes', () => {
  it('strips matching quotes from both ends', () => {
    expect(stripQuotes('"hello"')).toEqual('hello')
    expect(stripQuotes("'world'")).toEqual('world')
  })

  it('strips mixed quote types from ends', () => {
    expect(stripQuotes('"hello\'')).toEqual('hello')
    expect(stripQuotes('\'hello"')).toEqual('hello')
  })

  it('strips single quotes from either end', () => {
    expect(stripQuotes('"hello')).toEqual('hello')
    expect(stripQuotes("'hello")).toEqual('hello')
    expect(stripQuotes('hello"')).toEqual('hello')
    expect(stripQuotes("hello'")).toEqual('hello')
  })

  it('preserves quotes in middle of string', () => {
    expect(stripQuotes('hello "quoted" world')).toEqual('hello "quoted" world')
  })

  it('handles edge cases', () => {
    expect(stripQuotes('hello')).toEqual('hello')
    expect(stripQuotes('')).toEqual('')
    expect(stripQuotes('""')).toEqual('')
    expect(stripQuotes("''")).toEqual('')
  })

  it('handles null and undefined inputs', () => {
    expect(stripQuotes(null)).toEqual('')
    expect(stripQuotes(undefined)).toEqual('')
  })

  it('handles multiple quotes at ends', () => {
    expect(stripQuotes('""hello""')).toEqual('"hello"')
    expect(stripQuotes("''hello''")).toEqual("'hello'")
  })
})

describe('testing hexToRgba', () => {
  it('parses 6-digit hex with leading #', () => {
    expect(hexToRgba('#112233')).toEqual({
      r: 17 / 255,
      g: 34 / 255,
      b: 51 / 255,
      a: 1,
    })
  })

  it('parses 3-digit shorthand hex', () => {
    expect(hexToRgba('#abc')).toEqual({
      r: 170 / 255,
      g: 187 / 255,
      b: 204 / 255,
      a: 1,
    })
  })

  it('parses hex without # and trims whitespace', () => {
    expect(hexToRgba('  Ff00aA  ')).toEqual({
      r: 1,
      g: 0,
      b: 170 / 255,
      a: 1,
    })
  })

  it('returns null for invalid hex strings', () => {
    expect(hexToRgba('')).toBeNull()
    expect(hexToRgba('#12')).toBeNull()
    expect(hexToRgba('#12345')).toBeNull()
    expect(hexToRgba('#gggggg')).toBeNull()
    expect(hexToRgba('not-a-color')).toBeNull()
    expect(hexToRgba('##fff')).toBeNull()
  })
})
