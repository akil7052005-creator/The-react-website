import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { TimePicker12h } from './TimePicker12h'

function Harness({ initial, onValue }: { initial: string; onValue: (v: string) => void }) {
  const [v, setV] = useState(initial)
  return (
    <TimePicker12h
      id="t"
      value={v}
      onChange={(next) => {
        setV(next)
        onValue(next)
      }}
    />
  )
}

describe('TimePicker12h', () => {
  it('shows a stored 24-hour time as hour, minute and AM/PM', () => {
    render(<Harness initial="15:30" onValue={() => {}} />)
    expect(screen.getByLabelText('Hour')).toHaveValue('3')
    expect(screen.getByLabelText('Minute')).toHaveValue('30')
    expect(screen.getByRole('button', { name: 'PM' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'AM' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('3:30 PM is sent as 15:30, 12:00 AM as 00:00 and 12:00 PM as 12:00', async () => {
    const user = userEvent.setup()
    const onValue = vi.fn()
    render(<Harness initial="09:00" onValue={onValue} />)
    await user.selectOptions(screen.getByLabelText('Hour'), '3')
    await user.selectOptions(screen.getByLabelText('Minute'), '30')
    await user.click(screen.getByRole('button', { name: 'PM' }))
    expect(onValue).toHaveBeenLastCalledWith('15:30')
    await user.selectOptions(screen.getByLabelText('Hour'), '12')
    await user.selectOptions(screen.getByLabelText('Minute'), '0')
    expect(onValue).toHaveBeenLastCalledWith('12:00')
    await user.click(screen.getByRole('button', { name: 'AM' }))
    expect(onValue).toHaveBeenLastCalledWith('00:00')
  })

  it('keeps an existing minute that is not a 5-minute step', () => {
    render(<Harness initial="23:59" onValue={() => {}} />)
    expect(screen.getByLabelText('Hour')).toHaveValue('11')
    expect(screen.getByLabelText('Minute')).toHaveValue('59')
    expect(screen.getByRole('button', { name: 'PM' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('is empty until hour, minute and AM/PM are all chosen', async () => {
    const user = userEvent.setup()
    const onValue = vi.fn()
    render(<Harness initial="" onValue={onValue} />)
    await user.selectOptions(screen.getByLabelText('Hour'), '7')
    await user.selectOptions(screen.getByLabelText('Minute'), '5')
    expect(onValue).toHaveBeenLastCalledWith('')
    await user.click(screen.getByRole('button', { name: 'AM' }))
    expect(onValue).toHaveBeenLastCalledWith('07:05')
  })
})
