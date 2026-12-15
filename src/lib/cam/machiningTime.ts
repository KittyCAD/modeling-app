export const maxCamReportBytes = 64 * 1024

export function parseMachiningTime(report: string) {
  const programs = new Map<string, number>()
  let totalHours: number | undefined
  let rapidRate: number | undefined
  let reportsExclusions = false
  for (const line of report.split(/\r?\n/)) {
    const entry = /^\s*(.+?\.nc|Total)\s+(\d+(?:\.\d+)?)\s+h\s*$/i.exec(line)
    if (entry) {
      const hours = Number(entry[2])
      if (!Number.isFinite(hours)) continue
      if (/^total$/i.test(entry[1])) totalHours = hours
      else programs.set(entry[1].toLowerCase(), hours)
    }
    const header =
      /^Estimated machining time \(rapid rate (\d+(?:\.\d+)?) mm\/min\)\s*$/i.exec(
        line
      )
    if (header) {
      const rate = Number(header[1])
      if (Number.isFinite(rate) && rate > 0) rapidRate = rate
    }
    if (
      line.includes(
        'Acceleration, initial positioning, tool changes and re-fixturing are excluded.'
      )
    ) {
      reportsExclusions = true
    }
  }
  return { programs, totalHours, rapidRate, reportsExclusions }
}

export function formatMachiningDuration(hours: number) {
  const seconds = Math.round(hours * 3_600)
  if (!seconds) return '0 s at report precision'
  const wholeHours = Math.floor(seconds / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  const remainder = seconds % 60
  return [
    wholeHours ? `${wholeHours} h` : '',
    minutes ? `${minutes} min` : '',
    remainder ? `${remainder} s` : '',
  ]
    .filter(Boolean)
    .join(' ')
}
