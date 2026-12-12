import { fireEvent, render, screen, within } from '@testing-library/react'
import { ZookeeperAttachment } from '@src/lib/zookeeper/components/ZookeeperAttachment'
import { ZookeeperAttachmentPreview } from '@src/lib/zookeeper/components/ZookeeperAttachmentPreview'
import { afterEach, describe, expect, test, vi } from 'vitest'

describe('attachment preview dialogs', () => {
  afterEach(() => vi.restoreAllMocks())

  test.each([
    ['README', ''],
    ['reference.custom', 'application/octet-stream'],
  ])('previews %s (%s) lazily', async (name, type) => {
    const content = `First line\n\n  ${'long reference '.repeat(1000)}\nLast line`
    const file = new File([content], name, { type })
    const read = vi.spyOn(file, 'arrayBuffer')
    render(
      <ZookeeperAttachment file={file} className="">
        {file.name}
      </ZookeeperAttachment>
    )

    const trigger = screen.getByRole('button', { name: file.name })
    expect(read).not.toHaveBeenCalled()
    fireEvent.click(trigger)

    const dialog = screen.getByRole('dialog', { name: 'Text preview' })
    await within(dialog).findByText(/Last line/)
    expect(dialog.querySelector('pre')?.textContent).toBe(content)
    expect(read).toHaveBeenCalledOnce()
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close preview' })
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  test('allows text previews exactly at 1 MiB', async () => {
    const file = new File(['é'.repeat(512 * 1024)], 'reference.txt', {
      type: 'text/plain',
    })
    const read = vi
      .spyOn(file, 'arrayBuffer')
      .mockResolvedValue(
        new TextEncoder().encode('At the preview limit').buffer
      )
    render(
      <ZookeeperAttachment file={file} className="">
        {file.name}
      </ZookeeperAttachment>
    )
    fireEvent.click(screen.getByRole('button', { name: file.name }))
    expect(await screen.findByText('At the preview limit')).toBeInTheDocument()
    expect(read).toHaveBeenCalledOnce()
  })

  test.each(['local', 'replayed'])(
    'rejects oversized %s text before reading it',
    (source) => {
      const content = `${'é'.repeat(512 * 1024)}a`
      const file =
        source === 'local'
          ? new File([content], 'reference.txt', { type: 'text/plain' })
          : {
              name: 'reference.txt',
              mimetype: 'text/plain',
              data: Array.from(new TextEncoder().encode(content)),
            }
      const read = vi.spyOn(Blob.prototype, 'arrayBuffer')
      render(
        <ZookeeperAttachment file={file} className="">
          {file.name}
        </ZookeeperAttachment>
      )
      fireEvent.click(screen.getByRole('button', { name: file.name }))
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Text files larger than 1 MiB cannot be previewed.'
      )
      expect(read).not.toHaveBeenCalled()
    }
  )

  test.each([[0xff], [0], [0x1b]])(
    'rejects binary or invalid UTF-8 bytes %j',
    async (byte) => {
      const file = new File([new Uint8Array([byte])], 'reference.txt', {
        type: 'text/plain',
      })
      render(
        <ZookeeperAttachment file={file} className="">
          {file.name}
        </ZookeeperAttachment>
      )
      fireEvent.click(screen.getByRole('button', { name: file.name }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This file is binary or is not UTF-8 text.'
      )
    }
  )

  test.each(['thumbnail', 'enlarged'])(
    'copies only the full-size PNG from the %s preview',
    async (view) => {
      const file = new File(['image'], 'photo.jpg', { type: 'image/jpeg' })
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo')
      const drawImage = vi.fn()
      vi.spyOn(OffscreenCanvas.prototype, 'getContext').mockReturnValue({
        drawImage,
      } as unknown as OffscreenCanvasRenderingContext2D)
      const encode = vi
        .spyOn(OffscreenCanvas.prototype, 'convertToBlob')
        .mockResolvedValue(new Blob(['pixels'], { type: 'image/png' }))
      const write = vi.spyOn(navigator.clipboard, 'write').mockResolvedValue()
      render(
        <ZookeeperAttachment file={file} className="">
          <ZookeeperAttachmentPreview file={file} />
        </ZookeeperAttachment>
      )

      const thumbnail = screen.getByRole('img')
      let dialog = null
      if (view === 'enlarged') {
        fireEvent.click(thumbnail)
        dialog = await screen.findByRole('dialog', { name: 'Image preview' })
      }
      const image = dialog ? within(dialog).getByRole('img') : thumbnail
      Object.defineProperties(image, {
        naturalWidth: { value: 1200 },
        naturalHeight: { value: 800 },
      })
      fireEvent.contextMenu(image)
      expect(write).not.toHaveBeenCalled()
      fireEvent.click(await screen.findByRole('button', { name: /Copy image/ }))

      expect(drawImage).toHaveBeenCalledWith(image, 0, 0)
      expect(encode.mock.contexts[0]).toMatchObject({
        width: 1200,
        height: 800,
      })
      const [item] = write.mock.calls[0][0]
      expect(item.types).toEqual(['image/png'])
      const png = await item.getType('image/png')
      expect(await png.text()).toBe('pixels')
      expect(screen.queryByRole('dialog', { name: 'Image preview' })).toBe(
        dialog
      )
    }
  )

  test('handles image errors and releases the preview URL on close', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview')
    const revokeObjectURL = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    const file = new File(['image'], 'image-reference.png', {
      type: 'image/png',
    })
    render(
      <ZookeeperAttachment file={file} className="">
        {file.name}
      </ZookeeperAttachment>
    )

    fireEvent.click(screen.getByRole('button', { name: file.name }))
    const dialog = screen.getByRole('dialog', { name: 'Image preview' })
    const image = within(dialog).getByRole('img', {
      name: 'Attachment preview',
    })
    expect(image).toHaveAttribute('src', 'blob:preview')
    fireEvent.error(image)
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Could not preview this attachment.'
    )
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close preview' })
    )
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  })

  test('ignores a text read that finishes after the selected file changes', async () => {
    let finishRead: (value: ArrayBuffer) => void = () => {}
    const first = new File(['old'], 'first.txt', { type: 'text/plain' })
    vi.spyOn(first, 'arrayBuffer').mockReturnValue(
      new Promise((resolve) => {
        finishRead = resolve
      })
    )
    const second = new File(['Current text'], 'second.txt', {
      type: 'text/plain',
    })
    const { rerender } = render(
      <ZookeeperAttachment file={first} className="">
        {first.name}
      </ZookeeperAttachment>
    )
    fireEvent.click(screen.getByRole('button', { name: /first\.txt/ }))
    rerender(
      <ZookeeperAttachment file={second} className="">
        {second.name}
      </ZookeeperAttachment>
    )

    const dialog = screen.getByRole('dialog', { name: 'Text preview' })
    await within(dialog).findByText('Current text')
    finishRead(new TextEncoder().encode('Stale text').buffer)
    await Promise.resolve()
    expect(dialog.querySelector('pre')?.textContent).toBe('Current text')
  })
})
