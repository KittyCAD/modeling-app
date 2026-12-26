import { shadedFrame } from '@src/lib/workInstructions/palette'
// Indexed GIF89a writer. The drawing uses one continuous ink ramp so the
// line weights stay consistent while the geometry moves. No frame uploads.
export const paper = [25, 55, 199] as const
const ink = [240, 250, 255]
const word = (n: number) => [n & 255, n >>> 8]
const bytes = (s: string) => Array.from(s, (ch) => ch.charCodeAt(0))
const block = (values: number[]) => Uint8Array.from(values)
function inkRamp() {
  const colors: number[] = []
  for (let i = 0; i < 256; i++) {
    for (let j = 0; j < 3; j++) {
      colors.push(Math.round(paper[j] + ((ink[j] - paper[j]) * i) / 255))
    }
  }
  return block(colors)
}
function inkLevels(data: Uint8ClampedArray) {
  const out = new Uint8Array(data.length / 4)
  for (let i = 0; i < data.length; i += 4) {
    out[i / 4] = Math.max(
      0,
      Math.min(
        255,
        Math.round(((data[i] - paper[0]) * 255) / (ink[0] - paper[0]))
      )
    )
  }
  return out
}

function compress(frame: Uint8Array) {
  const output: number[] = []
  const dictionary = new Map<number, number>()
  const clear = 256,
    end = 257
  let next = 258,
    width = 9,
    pending = 0,
    bits = 0
  function write(value: number) {
    pending |= value << bits
    bits += width
    while (bits >= 8) {
      output.push(pending & 255)
      bits -= 8
      pending >>>= 8
    }
    // GIF decoders install the preceding phrase after reading the next code.
    if (next === 1 << width && width < 12) {
      width++
    }
  }
  write(clear)
  let phrase = frame[0]
  for (let i = 1; i < frame.length; i++) {
    const key = (phrase << 8) | frame[i]
    const found = dictionary.get(key)
    if (found !== undefined) {
      phrase = found
      continue
    }
    write(phrase)
    if (next === 4096) {
      write(clear)
      dictionary.clear()
      next = 258
      width = 9
    } else {
      dictionary.set(key, next++)
    }
    phrase = frame[i]
  }
  write(phrase)
  write(end)
  if (bits) {
    output.push(pending & 255)
  }
  const chunks = [8]
  for (let i = 0; i < output.length; i += 255) {
    const chunk = output.slice(i, i + 255)
    chunks.push(chunk.length, ...chunk)
  }
  chunks.push(0)
  return block(chunks)
}

export function gifWriter(width: number, height: number, blueprint: boolean) {
  const size = [...word(width), ...word(height)]
  const chunks: BlobPart[] = [
    block([...bytes('GIF89a'), ...size, 0xf7, 0, 0]),
    inkRamp(),
    block([33, 255, 11, ...bytes('NETSCAPE2.0'), 3, 1, 0, 0, 0]),
  ]
  return {
    add(frame: ImageData, delayCs: number) {
      if (
        frame.width !== width ||
        frame.height !== height ||
        frame.data.length !== width * height * 4
      ) {
        return false
      }
      const shaded = blueprint ? undefined : shadedFrame(frame.data)
      chunks.push(
        block([
          33,
          249,
          4,
          4,
          ...word(Math.min(65535, Math.max(2, Math.round(delayCs)))),
          0,
          0,
          44,
          0,
          0,
          0,
          0,
          ...size,
          shaded ? 0x87 : 0,
        ]),
        shaded?.palette ?? new Uint8Array(),
        compress(shaded?.indices ?? inkLevels(frame.data))
      )
      return true
    },
    finish: () => new Blob([...chunks, block([59])], { type: 'image/gif' }),
  }
}
