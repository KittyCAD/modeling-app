import { encoder } from './encode-decode'

export default class Headers {
  static add(message: string): string {
    const length = encoder.encode(message).byteLength
    return `Content-Length: ${length}\r\n\r\n${message}`
  }

  static remove(delimited: string): string {
    return delimited.replace(/^Content-Length:\s*\d+\s*/, '')
  }
}
