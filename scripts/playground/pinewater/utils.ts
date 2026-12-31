export const isArray = Array.isArray
export const isRecord = (x: unknown): x is Record<string,unknown> => !!x && typeof x === "object" && !isArray(x)
