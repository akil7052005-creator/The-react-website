import './quotations-flag-on'
import './cq-flag-on'
import type { INestApplication } from '@nestjs/common'
import type { PrismaClient } from '@prisma/client'
import { restoreCqFlag } from './cq-flag'
import { createTestApp, resetDb, signup, type SignedUp } from './helpers'
import { restoreQuotationsFlag } from './quotations-flag'

// Quotations and Customer quotations on, ENQUIRY_FORMS_UI_HIDDEN unset (on by default): /auth/me tells the app
// to hide "My quotations". Only the page changes: the enquiry forms themselves keep working.

describe('Enquiry forms UI hidden (default)', () => {
  let app: INestApplication
  let prisma: PrismaClient
  let A: SignedUp

  beforeAll(async () => {
    ;({ app, prisma } = await createTestApp())
    await resetDb(prisma)
    A = await signup(app)
  })
  afterAll(async () => {
    restoreCqFlag()
    restoreQuotationsFlag()
    await app?.close()
  })

  it('/auth/me says hide; the enquiry-form addresses still answer', async () => {
    expect((await A.agent.get('/api/v1/auth/me').expect(200)).body.features).toMatchObject({ quotations: true, customerQuotations: true, enquiryFormsUiHidden: true })
    await A.agent.get('/api/v1/quotations').expect(200)
    await A.agent.get('/api/v1/customer-quotations').expect(200)
  })
})
