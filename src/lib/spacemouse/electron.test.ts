import { registerElectronPluginIpc } from '@src/registry/electronPluginIpc'
import {
  PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL,
  type PluginIpcHandler,
} from '@src/registry/pluginIpc'
import type { Certificate, IpcMainInvokeEvent, WebContents } from 'electron'
import { X509Certificate } from 'node:crypto'
import type * as fsPromises from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'

type CertificateErrorHandler = (
  event: { preventDefault: () => void },
  contents: WebContents,
  url: string,
  error: string,
  certificate: Pick<Certificate, 'data'>,
  callback: (trusted: boolean) => void
) => void

const { on, readFile } = vi.hoisted(() => ({
  on: vi.fn<(event: string, listener: CertificateErrorHandler) => void>(),
  readFile: vi.fn<(path: string, encoding: string) => Promise<string>>(),
}))

vi.mock('electron', () => ({ app: { on } }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof fsPromises>()
  return { ...original, default: { ...original, readFile }, readFile }
})
import {
  matchesInstalledDriverCertificate,
  register,
} from '@src/lib/spacemouse/registry/electron'

// Self-signed test certificate for 127.51.68.120; never used by the plugin.
const pem = `-----BEGIN CERTIFICATE-----
MIIDJDCCAgygAwIBAgIUadZLU/sDXh2LzXyiiaKjDF24Gs0wDQYJKoZIhvcNAQEL
BQAwGTEXMBUGA1UEAwwOU3BhY2VNb3VzZVRlc3QwHhcNMjYxMTAyMTQxNTAwWhcN
MzYxMDMwMTQxNTAwWjAZMRcwFQYDVQQDDA5TcGFjZU1vdXNlVGVzdDCCASIwDQYJ
KoZIhvcNAQEBBQADggEPADCCAQoCggEBANh5slLOJH+TNLzt3dsVzjKrprz19NHK
9kRyQdduENjavr8eaVFqHcwGn74CucP101k3JKRwNH/X/C/VXMiXjX6iEnJ63rb4
xjWNdrA7Y5d+ruB/hOCXGq7+EskeIE1LY8x7Uj6aIpuwew8kqL74f64enemAEgRG
ZjhSQWK1Ol293fvIBPq/j5ipDksF7j7IcysPXZLrHq+c+vlRZPNdaUWkDHxcehUy
W6l+gvL9QQ/O/t5dTMY4F3yjbXe1K04KOP5nMMMdIzhlJ26MmssejY0IzQkBye1c
gZPb3dI3OOcuvp0NZ8O+meo3pkXTezant/vK6Osupzc0K2uw8s+ypW0CAwEAAaNk
MGIwHQYDVR0OBBYEFCkPpG+4Mv/PbYyfs7iMnYE/VQTVMB8GA1UdIwQYMBaAFCkP
pG+4Mv/PbYyfs7iMnYE/VQTVMA8GA1UdEwEB/wQFMAMBAf8wDwYDVR0RBAgwBocE
fzNEeDANBgkqhkiG9w0BAQsFAAOCAQEAoFNCA+M+KsdCeAsSdUdaIVm6VYQDEJfB
KUJ+wlsiFF6+yRI8QPWdJ94rL05NEr2q2Zj/T9X8zfpjVczfuLNE9VOKZ70leK4x
QjeZIIkIQwF/NKbdqIMrIrZjNPzqYX/rHO7JhBaEob3sl7790mQSFbp20QxJn9l2
vGjKBJK64x9A+JMwnNBV6qwH/vLtxRjVeaprgzOzh5lZAx/tQLz5IqhTiBsiQIzK
F8OggpPH4Yl/s+kLlbpLnZRnoDk5ZjB52LQVYZQcoZ5Fk6T5IjL8lqAK9u54VJ3s
LyNlEu3Bgw5MSjNJ1GrhEZuzgwspvknabXhsVrWqiRLJx3FfNhBykQ==
-----END CERTIFICATE-----`

const certificate = new X509Certificate(pem)
const duringValidity = Date.parse(certificate.validFrom) + 1000
const endpoint = 'https://127.51.68.120:8181/3dconnexion/nlproxy'

describe('SpaceMouse certificate pinning', () => {
  it('accepts the exact installed certificate at the driver endpoint', () => {
    expect(
      matchesInstalledDriverCertificate(endpoint, pem, pem, duringValidity)
    ).toBe(true)
    expect(
      matchesInstalledDriverCertificate(
        'wss://127.51.68.120:1234',
        pem,
        pem,
        duringValidity
      )
    ).toBe(true)
  })

  it('rejects a different certificate even on the correct host', () => {
    const different = Buffer.from(certificate.raw)
    different[different.length - 1] ^= 1
    expect(
      matchesInstalledDriverCertificate(
        endpoint,
        pem,
        new X509Certificate(different).toString(),
        duringValidity
      )
    ).toBe(false)
  })

  it('rejects other origins, expired certificates, and invalid certificate files', () => {
    expect(
      matchesInstalledDriverCertificate(
        'https://example.com',
        pem,
        pem,
        duringValidity
      )
    ).toBe(false)
    expect(
      matchesInstalledDriverCertificate(
        'http://127.51.68.120',
        pem,
        pem,
        duringValidity
      )
    ).toBe(false)
    expect(
      matchesInstalledDriverCertificate(
        endpoint,
        pem,
        pem,
        Date.parse(certificate.validTo) + 1
      )
    ).toBe(false)
    expect(
      matchesInstalledDriverCertificate(
        endpoint,
        pem,
        'invalid',
        duringValidity
      )
    ).toBe(false)
  })
})

it('uses each window’s current plugin activation for IPC and certificate requests', async () => {
  const handlers = new Map<string, PluginIpcHandler>()
  const ipc = registerElectronPluginIpc({
    handle: (channel: string, handler: PluginIpcHandler) =>
      handlers.set(channel, handler),
  })
  function invoke(contents: WebContents, channel: string, ...args: unknown[]) {
    const handle = handlers.get(channel)
    if (!handle) throw new Error(`Expected handler for ${channel}`)
    return handle({ sender: contents } as IpcMainInvokeEvent, ...args)
  }
  const platform = process.platform
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  try {
    register(ipc)
  } finally {
    Object.defineProperty(process, 'platform', { value: platform })
  }
  const handleCertificateError = on.mock.lastCall?.[1]
  if (!handleCertificateError)
    throw new Error('Expected a certificate listener')
  const checkCertificate = (
    contents: WebContents,
    error = 'net::ERR_CERT_AUTHORITY_INVALID'
  ) => {
    return new Promise<boolean>((resolve) => {
      handleCertificateError(
        { preventDefault: vi.fn() },
        contents,
        endpoint,
        error,
        { data: pem },
        resolve
      )
    })
  }

  const modelingWindow = {} as WebContents
  const slicerWindow = {} as WebContents
  const slicerChannel = 'plugin:test-slicer'
  const launchSlicer = vi.fn(() => ({ ok: true }))
  ipc.handlePluginInvoke('test-slicer', slicerChannel, launchSlicer)
  const now = vi.spyOn(Date, 'now').mockReturnValue(duringValidity)
  readFile.mockResolvedValue(pem)

  try {
    invoke(modelingWindow, PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL, [
      'spacemouse',
    ])
    invoke(slicerWindow, PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL, [
      'test-slicer',
    ])
    await expect(
      invoke(slicerWindow, PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL, [123])
    ).rejects.toThrow('Invalid Electron plugin activation list')

    await expect(checkCertificate(modelingWindow)).resolves.toBe(true)
    await expect(
      checkCertificate(modelingWindow, 'net::ERR_CERT_REVOKED')
    ).resolves.toBe(false)
    await expect(checkCertificate(slicerWindow)).resolves.toBe(false)
    expect(invoke(modelingWindow, slicerChannel)).toMatchObject({ ok: false })
    expect(invoke(slicerWindow, slicerChannel)).toEqual({ ok: true })
    expect(launchSlicer).toHaveBeenCalledOnce()

    const installedCertificate = Promise.withResolvers<string>()
    readFile.mockReturnValueOnce(installedCertificate.promise)
    const pendingCheck = checkCertificate(modelingWindow)
    invoke(modelingWindow, PLUGIN_IPC_SYNC_ACTIVE_PLUGINS_CHANNEL, [])
    installedCertificate.resolve(pem)
    await expect(pendingCheck).resolves.toBe(false)
  } finally {
    now.mockRestore()
    readFile.mockReset()
    on.mockClear()
  }
})
