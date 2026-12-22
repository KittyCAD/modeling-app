export function drawWaveform(
  canvas: HTMLCanvasElement,
  analyser: AnalyserNode
) {
  const context = canvas.getContext('2d')
  if (!context) return () => {}
  const samples = new Uint8Array(analyser.fftSize)
  let frame = 0
  const draw = () => {
    analyser.getByteTimeDomainData(samples)
    const { width, height } = canvas
    context.clearRect(0, 0, width, height)
    context.strokeStyle = getComputedStyle(canvas).color
    context.lineWidth = 2
    context.lineCap = 'round'
    context.beginPath()
    for (let bar = 0; bar < 64; bar++) {
      const begin = Math.floor((bar * samples.length) / 64)
      const end = Math.floor(((bar + 1) * samples.length) / 64)
      let peak = 0
      for (let sample = begin; sample < end; sample++) {
        peak = Math.max(peak, Math.abs(samples[sample] - 128))
      }
      const x = ((bar + 0.5) * width) / 64
      const amplitude = Math.min(height / 2 - 1, 1 + peak / 5)
      context.moveTo(x, height / 2 - amplitude)
      context.lineTo(x, height / 2 + amplitude)
    }
    context.stroke()
    frame = requestAnimationFrame(draw)
  }
  draw()
  return () => cancelAnimationFrame(frame)
}
