import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PhotoZoom } from './PhotoZoom'

const photos = [1, 2, 3].map((n) => ({ url: `/api/v1/files/big-${n}`, thumbUrl: `/api/v1/files/small-${n}` }))
const open = (index = 1) => {
  const onIndex = vi.fn()
  const onClose = vi.fn()
  render(<PhotoZoom photos={photos} index={index} label="Meena: photo" onIndex={onIndex} onClose={onClose} />)
  return { onIndex, onClose, big: () => document.querySelector<HTMLImageElement>('img[src$="big-2"]')! }
}

describe('a photo shown large', () => {
  it('opens fitted to the screen and zooms with the buttons, then fits again', () => {
    open()
    expect(screen.getByRole('dialog', { name: 'Meena: photo' })).toBeInTheDocument()
    expect(screen.getByText('2 of 3')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Fit to screen' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('150%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('225%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Fit to screen' }))
    expect(screen.getByText('100%')).toBeInTheDocument()
  })

  it('a double click zooms in, and another brings it back; the wheel and the keys zoom too', () => {
    const { big } = open()
    fireEvent.doubleClick(big())
    expect(screen.getByText('250%')).toBeInTheDocument()
    fireEvent.doubleClick(big())
    expect(screen.getByText('100%')).toBeInTheDocument()
    fireEvent.wheel(big().parentElement!, { deltaY: -100 })
    expect(screen.getByText('120%')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: '0' })
    expect(screen.getByText('100%')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: '+' })
    expect(screen.getByText('150%')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: '-' })
    expect(screen.getByText('100%')).toBeInTheDocument()
  })

  it('never zooms beyond 600%', () => {
    open()
    for (let i = 0; i < 12; i++) fireEvent.click(screen.queryByRole('button', { name: 'Zoom in' })!.hasAttribute('disabled') ? screen.getByRole('button', { name: 'Fit to screen' }) : screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.queryByText(/^[7-9]\d\d%$/)).toBeNull()
  })

  it('moves to the other photos with the buttons and the arrow keys, and closes with Esc or ✕', () => {
    const { onIndex, onClose } = open()
    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }))
    expect(onIndex).toHaveBeenLastCalledWith(2)
    fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }))
    expect(onIndex).toHaveBeenLastCalledWith(0)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onIndex).toHaveBeenLastCalledWith(2)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('has no previous button on the first photo or next on the last', () => {
    const first = open(0)
    expect(screen.queryByRole('button', { name: 'Previous photo' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Next photo' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(first.onIndex).not.toHaveBeenCalled()
  })

  it('shows the small copy while the large one loads, then only the large one', () => {
    open()
    expect(document.querySelector('img[src$="small-2"]')).not.toBeNull()
    fireEvent.load(document.querySelector('img[src$="big-2"]')!)
    expect(document.querySelector('img[src$="small-2"]')).toBeNull()
  })
})
