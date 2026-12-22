import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CAMERA_FIELDS, CameraGuide } from './CameraGuide'

describe('the camera setup guide', () => {
  it('has a collapsible section for each step, closed to begin with', () => {
    render(<CameraGuide />)
    const sections = document.querySelectorAll('details')
    expect(sections).toHaveLength(6)
    expect([...sections].every((d) => !d.open)).toBe(true)
    for (const name of [/1\. Set up the laptop/, /2\. Tell the camera/, /3\. Point Wedmanage at the folder/, /Try it with one photo/, /My camera has no FTP/, /Good to know/]) {
      expect(screen.getByText(name).tagName).toBe('SUMMARY')
    }
  })

  it('sends people to the official FileZilla site only, in a new tab', () => {
    render(<CameraGuide />)
    const link = screen.getByRole('link', { name: 'filezilla-project.org' })
    expect(link).toHaveAttribute('href', 'https://filezilla-project.org')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('lists the camera settings with plain FTP on port 21', () => {
    render(<CameraGuide />)
    const table = screen.getByRole('table')
    expect(table).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: 'Port' }).nextElementSibling?.textContent).toBe('21')
    expect(screen.getByRole('rowheader', { name: 'Passive mode' }).nextElementSibling?.textContent).toBe('On')
    expect(CAMERA_FIELDS.map(([asks]) => asks)).toContain('Secure connection (FTPS or SFTP)')
  })
})
