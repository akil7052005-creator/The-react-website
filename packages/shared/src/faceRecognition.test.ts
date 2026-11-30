import { describe, expect, it } from 'vitest'
import { faceEventStatus, faceRegisterSchema, faceRetentionEnd, faceSetupSchema, faceWindowState, renderFaceMessage } from './faceRecognition'

const setup = { enabled: true, welcomeMessage: '', scanFolderIds: [], autoScan: false, threshold: 90, watermark: true, retentionDays: 90, messageTemplate: 'Hi {name}: {gallery_link}' }

describe('face recognition rules', () => {
  it('guest form: name, Indian mobile stored with +91, consent required', () => {
    const ok = faceRegisterSchema.parse({ name: '  Priya <b>K</b> ', phone: '98400 12345', side: 'BRIDE', consent: 'true', deviceId: 'device-aaaaaaaaaaaaaaaa' })
    expect(ok).toMatchObject({ name: 'Priya bKb', phone: '+919840012345', side: 'BRIDE', consent: true })
    expect(faceRegisterSchema.safeParse({ name: 'Priya', phone: '98400 12345', consent: false, deviceId: 'device-aaaaaaaaaaaaaaaa' }).success).toBe(false)
    expect(faceRegisterSchema.safeParse({ name: 'Priya', phone: '12345', consent: true, deviceId: 'device-aaaaaaaaaaaaaaaa' }).success).toBe(false)
    expect(faceRegisterSchema.safeParse({ name: '', phone: '9840012345', consent: true, deviceId: 'device-aaaaaaaaaaaaaaaa' }).success).toBe(false)
  })

  it('setup: threshold 80–99, retention 30/60/90, the message needs {gallery_link}, window in order', () => {
    expect(faceSetupSchema.safeParse(setup).success).toBe(true)
    expect(faceSetupSchema.safeParse({ ...setup, threshold: 79 }).success).toBe(false)
    expect(faceSetupSchema.safeParse({ ...setup, retentionDays: 45 }).success).toBe(false)
    expect(faceSetupSchema.safeParse({ ...setup, messageTemplate: 'Hi {name}' }).success).toBe(false)
    expect(faceSetupSchema.safeParse({ ...setup, openFromDate: '2026-12-01', openFromTime: '18:00', openTillDate: '2026-12-01', openTillTime: '09:00' }).success).toBe(false)
  })

  it('window, status and retention', () => {
    const now = new Date('2026-12-01T10:00:00Z')
    expect(faceWindowState({ enabled: false, openFrom: null, openTill: null }, now)).toBe('off')
    expect(faceWindowState({ enabled: true, openFrom: '2026-12-02T00:00:00Z', openTill: null }, now)).toBe('not_started')
    expect(faceWindowState({ enabled: true, openFrom: null, openTill: '2026-12-01T09:00:00Z' }, now)).toBe('closed')
    const base = { enabled: true, closed: false, guests: 0, scanned: 0, scanning: false, toReview: 0, sent: 0 }
    expect(faceEventStatus(base)).toBe('WAITING_GUESTS')
    expect(faceEventStatus({ ...base, guests: 3 })).toBe('WAITING_PHOTOS')
    expect(faceEventStatus({ ...base, guests: 3, scanned: 10, scanning: true })).toBe('SCANNING')
    expect(faceEventStatus({ ...base, guests: 3, scanned: 10, toReview: 2 })).toBe('READY_TO_REVIEW')
    expect(faceEventStatus({ ...base, guests: 3, scanned: 10 })).toBe('ACTIVE')
    expect(faceEventStatus({ ...base, closed: true })).toBe('CLOSED')
    expect(faceRetentionEnd('2026-12-01', 30).toISOString()).toBe('2026-12-31T18:30:00.000Z')
  })

  it('fills the WhatsApp message', () => {
    expect(renderFaceMessage('Hi {name}, {event}: {gallery_link} – {studio} {x}', { name: 'Priya', event: 'Wedding', gallery_link: 'https://w/p/abc', studio: 'Golden' })).toBe('Hi Priya, Wedding: https://w/p/abc – Golden {x}')
  })
})
