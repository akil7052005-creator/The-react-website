import { REMINDER_CREDIT_COST } from '@weddyzone/shared'
import { Link } from 'react-router-dom'
import { useRemindersStatus } from './remindersApi'

/** Out of WhatsApp credit (or reminders failed for it): a banner with a link to WhatsApp Credit. */
export function RemindersBanner() {
  const status = useRemindersStatus()
  const s = status.data
  if (!s) return null
  const noCredit = s.creditBalance < REMINDER_CREDIT_COST
  return (
    <>
      {(noCredit || s.noCreditFailures > 0) && (
        <div className="rm-banner warn" role="alert" data-testid="credit-banner">
          <i className="bi bi-exclamation-triangle" aria-hidden="true" />
          <p>
            {noCredit ? 'You have no WhatsApp credit left, so reminders can’t be sent.' : `${s.noCreditFailures} reminder${s.noCreditFailures === 1 ? '' : 's'} failed: no WhatsApp credit.`} Each reminder uses{' '}
            {REMINDER_CREDIT_COST} credit.
          </p>
          <Link className="btn btn-sm btn-primary" to="/whatsapp-credit">
            Buy WhatsApp credit
          </Link>
        </div>
      )}
      {s.ready > 0 && (
        <div className="rm-banner info" role="status">
          <i className="bi bi-whatsapp" aria-hidden="true" />
          <p>
            {s.ready} reminder{s.ready === 1 ? ' is' : 's are'} ready to send. Open the booking’s, staff member’s or project’s Reminders and tap <strong>Send on WhatsApp</strong>.
          </p>
        </div>
      )}
    </>
  )
}
