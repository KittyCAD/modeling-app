export function camDisplayText(text: string): string {
  return text
    .replace(/\bFreeCADCmd\b/gi, 'CAM executable')
    .replace(/\bFreeCAD\b/gi, 'CAM engine')
}
