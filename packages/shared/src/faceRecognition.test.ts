import { describe, expect, it } from 'vitest'
import { consentText, FACE_DEFAULT_RETENTION, FACE_RETENTION_NEVER, faceDeletionText, faceEventStatus, faceGuestDeleteOn, faceRegisterSchema, faceRetentionIsNever, faceSetupSchema, faceWindowState, renderFaceMessage } from './faceRecognition'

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
    const base = { enabled: true, closed: false, guests: 0, scanned: 0, toReview: 0, sent: 0 }
    expect(faceEventStatus(base)).toBe('WAITING_GUESTS')
    expect(faceEventStatus({ ...base, guests: 3 })).toBe('WAITING_PHOTOS')
    expect(faceEventStatus({ ...base, guests: 3, scanned: 10, toReview: 2 })).toBe('READY_TO_REVIEW')
    expect(faceEventStatus({ ...base, guests: 3, scanned: 10 })).toBe('ACTIVE')
    expect(faceEventStatus({ ...base, closed: true })).toBe('CLOSED')
  })

  it('new events delete 30 days after a guest’s photos are sent; 60, 90 and Never stay selectable', () => {
    expect(FACE_DEFAULT_RETENTION).toBe(30)
    for (const retentionDays of [30, 60, 90, FACE_RETENTION_NEVER]) expect(faceSetupSchema.safeParse({ ...setup, retentionDays }).success).toBe(true)
    expect(faceSetupSchema.safeParse({ ...setup, retentionDays: 45 }).success).toBe(false)
  })

  it('each guest has their own deletion day, counted from the day their photos were sent (India)', () => {
    // Sent 1 Dec evening (India): 30 days later, deleted at the start of the day after 31 Dec, as the event-wide date was.
    expect(faceGuestDeleteOn('2026-12-01T14:00:00Z', '2026-11-20', 30)?.toISOString()).toBe('2026-12-31T18:30:00.000Z')
    // 00:30 in India on 2 Dec (19:00 UTC on 1 Dec) counts as sent on 2 Dec.
    expect(faceGuestDeleteOn('2026-12-01T19:00:00Z', '2026-11-20', 30)?.toISOString()).toBe('2027-01-01T18:30:00.000Z')
    // Two guests of one event, sent on different days, get different dates.
    const a = faceGuestDeleteOn('2026-12-01T10:00:00Z', '2026-11-20', 60)
    const b = faceGuestDeleteOn('2026-12-10T10:00:00Z', '2026-11-20', 60)
    expect((b as Date).getTime() - (a as Date).getTime()).toBe(9 * 86_400_000)
    // Not sent yet: no date.
    expect(faceGuestDeleteOn(null, '2026-11-20', 30)).toBeNull()
    expect(faceGuestDeleteOn(undefined, '2026-11-20', 30)).toBeNull()
    // Sent before the event date: never earlier than the event-wide date used before.
    expect(faceGuestDeleteOn('2026-11-01T10:00:00Z', '2026-12-01', 30)?.toISOString()).toBe('2026-12-31T18:30:00.000Z')
    // The event date can also arrive as a date (the database's date column).
    expect(faceGuestDeleteOn('2026-11-01T10:00:00Z', new Date('2026-12-01T00:00:00Z'), 30)?.toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  it('"Never": accepted by the setup, no deletion date even once sent, and the texts say it is kept', () => {
    expect(faceSetupSchema.safeParse({ ...setup, retentionDays: FACE_RETENTION_NEVER }).success).toBe(true)
    // The form sends the choice as text.
    expect(faceSetupSchema.safeParse({ ...setup, retentionDays: String(FACE_RETENTION_NEVER) }).success).toBe(true)
    expect(faceSetupSchema.safeParse({ ...setup, retentionDays: FACE_RETENTION_NEVER + 1 }).success).toBe(false)
    expect(faceRetentionIsNever(FACE_RETENTION_NEVER)).toBe(true)
    expect([30, 60, 90].some(faceRetentionIsNever)).toBe(false)
    expect(faceGuestDeleteOn('2020-01-01T00:00:00Z', '2020-01-01', FACE_RETENTION_NEVER)).toBeNull()
    expect(consentText(30)).toBe('I agree that my selfie and phone number are used only to find and send my photos from this event. They will be deleted 30 days after your photos are sent to you.')
    expect(consentText(FACE_RETENTION_NEVER)).toContain('kept until the studio deletes them')
    expect(consentText(FACE_RETENTION_NEVER)).not.toMatch(/deleted|days/)
  })

  it('what a guest row says: the rule before sending, the date after, "kept" for Never', () => {
    expect(faceDeletionText(null, 30)).toBe('Deletes 30 days after photos are sent')
    expect(faceDeletionText(null, 60)).toBe('Deletes 60 days after photos are sent')
    expect(faceDeletionText('2026-12-31T18:30:00.000Z', 30)).toBe('Guest data is deleted on 1 Jan 2027')
    expect(faceDeletionText(null, FACE_RETENTION_NEVER)).toBe('Guest data is kept indefinitely.')
    expect(faceDeletionText('2026-12-31T18:30:00.000Z', FACE_RETENTION_NEVER)).toBe('Guest data is kept indefinitely.')
  })

  it('fills the WhatsApp message', () => {
    expect(renderFaceMessage('Hi {name}, {event}: {gallery_link} – {studio} {x}', { name: 'Priya', event: 'Wedding', gallery_link: 'https://w/p/abc', studio: 'Golden' })).toBe('Hi Priya, Wedding: https://w/p/abc – Golden {x}')
  })
})
