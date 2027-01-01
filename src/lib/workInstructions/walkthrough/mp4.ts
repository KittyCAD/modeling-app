// A single constant-rate, silent AVC track. WebCodecs supplies AVC samples and
// the decoder configuration. Keep frames in presentation order and use one
// chunk for the entire track. Reject encoder reordering or dropped frames.
const u16 = (n: number) => Uint8Array.of(n >>> 8, n)
const u32 = (n: number) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n)
const pad = (n: number) => new Uint8Array(n)
const ascii = (text: string) => new TextEncoder().encode(text)
type Bytes = Uint8Array<ArrayBuffer>
function pack(...blocks: Bytes[]) {
  const result = pad(blocks.reduce((size, block) => size + block.length, 0))
  let offset = 0
  for (const b of blocks) {
    result.set(b, offset)
    offset += b.length
  }
  return result
}
function atom(key: string, ...blocks: Bytes[]) {
  const data = pack(ascii(key), ...blocks)
  return pack(u32(data.length + 4), data)
}
const full = (key: string, flags: number, ...payload: Bytes[]) =>
  atom(key, u32(flags), ...payload)
const matrix = pack(u32(65536), pad(12), u32(65536), pad(12), u32(1 << 30))
type Track = {
  w: number
  h: number
  fps: number
  config: Bytes
  frames: Bytes[]
  keys: number[]
}

export function movie({ w, h, fps, config, frames, keys }: Track) {
  const timescale = fps * 1000,
    duration = frames.length * 1000
  const types = atom('ftyp', ascii('isom'), u32(512), ascii('isomiso2avc1mp41'))
  const header = full(
    'mvhd',
    0,
    pad(8),
    u32(timescale),
    u32(duration),
    u32(65536),
    u16(256),
    pad(10),
    matrix,
    pad(24),
    u32(2)
  )
  const info = full(
    'tkhd',
    7,
    pad(8),
    u32(1),
    pad(4),
    u32(duration),
    pad(16),
    matrix,
    u32(w * 65536),
    u32(h * 65536)
  )
  const media = full(
    'mdhd',
    0,
    pad(8),
    u32(timescale),
    u32(duration),
    u16(0x55c4),
    pad(2)
  )
  const handler = full(
    'hdlr',
    0,
    pad(4),
    ascii('vide'),
    pad(12),
    ascii('VideoHandler\0')
  )
  const data = atom('dinf', full('dref', 0, u32(1), full('url ', 1)))
  const description = atom(
    'avc1',
    pad(6),
    u16(1),
    pad(16),
    u16(w),
    u16(h),
    u32(72 * 65536),
    u32(72 * 65536),
    pad(4),
    u16(1),
    pad(32),
    u16(24),
    u16(0xffff),
    atom('avcC', config)
  )
  const table = atom(
    'stbl',
    full('stsd', 0, u32(1), description),
    full('stts', 0, u32(1), u32(frames.length), u32(1000)),
    full('stss', 0, u32(keys.length), ...keys.map(u32)),
    full('stsc', 0, u32(1), u32(1), u32(frames.length), u32(1)),
    full(
      'stsz',
      0,
      pad(4),
      u32(frames.length),
      ...frames.map((f) => u32(f.length))
    ),
    full('stco', 0, u32(1), u32(types.length + 8))
  )
  const track = atom(
    'trak',
    info,
    atom(
      'mdia',
      media,
      handler,
      atom('minf', full('vmhd', 1, pad(8)), data, table)
    )
  )
  return new Blob(
    [
      types,
      u32(8 + frames.reduce((sum, f) => sum + f.length, 0)),
      ascii('mdat'),
      ...frames,
      atom('moov', header, track),
    ],
    { type: 'video/mp4' }
  )
}
export async function encoder(w: number, h: number, fps: number) {
  const unsupported = new Error(
    'MP4 requires a browser with AVC encoding. Use Export GIF or open this project in Chrome.'
  )
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined'
  ) {
    return unsupported
  }
  const settings: VideoEncoderConfig = {
    width: w,
    height: h,
    framerate: fps,
    bitrate: 6_000_000,
    codec: 'avc1.42E028',
    avc: { format: 'avc' },
    latencyMode: 'realtime',
  }
  const supported = await VideoEncoder.isConfigSupported(settings).catch(
    () => undefined
  )
  if (!supported?.supported) {
    return unsupported
  }
  let config: Bytes | undefined
  const frames: Bytes[] = [],
    keys: number[] = []
  let failed = false
  const time = (i: number) => Math.round((i * 1_000_000) / fps)
  const writer = new VideoEncoder({
    output(chunk, meta) {
      const description = meta?.decoderConfig?.description
      if (description) {
        const v = ArrayBuffer.isView(description)
          ? new Uint8Array(
              description.buffer,
              description.byteOffset,
              description.byteLength
            )
          : new Uint8Array(description)
        if (
          config &&
          (config.length !== v.length || config.some((b, i) => b !== v[i]))
        ) {
          failed = true
        }
        config = Uint8Array.from(v)
      }
      if (chunk.timestamp !== time(frames.length)) {
        failed = true
      }
      if (chunk.type === 'key') {
        keys.push(frames.length + 1)
      }
      const data = pad(chunk.byteLength)
      chunk.copyTo(data)
      frames.push(data)
    },
    error() {
      failed = true
    },
  })
  writer.configure(settings)
  return {
    async add(canvas: HTMLCanvasElement, i: number) {
      if (failed) {
        return false
      }
      const frame = new VideoFrame(canvas, {
        timestamp: time(i),
        duration: time(i + 1) - time(i),
      })
      try {
        writer.encode(frame, { keyFrame: i % (fps * 2) === 0 })
      } finally {
        frame.close()
      }
      if (writer.encodeQueueSize >= 4) {
        await writer.flush()
      }
      return !failed
    },
    async finish(count: number) {
      await writer.flush()
      if (failed || !config || keys[0] !== 1 || frames.length !== count) {
        return new Error(
          'Video encoding dropped a frame. Close other graphics tasks or try Export GIF.'
        )
      }
      return movie({ w, h, fps, config, frames, keys })
    },
    close() {
      if (writer.state !== 'closed') {
        writer.close()
      }
    },
  }
}
