import { features } from './lib/env'

/** The sidebar's names for the pages made of tabs (Sections.tsx), in one place. */
export const NAV_LABELS = { bookingQuotation: 'Booking & Quotation', reminders: 'Reminders', teamMembers: 'Team members' } as const
/** Each tab's address. Reminders → Customer keeps its old address (/reminders/customers). */
export const BOOKING_QUOTATION = { quotation: '/booking-quotation/quotation', booking: '/booking-quotation/booking' } as const
export const REMINDERS = { customer: '/reminders/customers', photoSelection: '/reminders/photo-selection', team: '/reminders/team' } as const
export const TEAM_MEMBERS = '/team-members'

// Sidebar menu, grouped into sections. Add a page here and in main.tsx.
// Icons are Bootstrap Icons names: https://icons.getbootstrap.com
export interface NavItem {
  to: string
  label: string
  icon: string
  featureKey: string
  badge?: string
  /** Only shown when this feature flag is on. */
  flag?: keyof typeof features
  /** Only shown when the server turns this feature on (/auth/me → features). */
  serverFlag?: 'faceRecognitionLive' | 'reviews' | 'quotations' | 'referrals'
  /** Hidden when the server turns this feature on (the item it replaces). */
  hiddenByServerFlag?: 'faceRecognitionLive'
  /** Shows a "VIP" badge to studios not on VIP. */
  vipBadge?: boolean
  /** A collapsible group: the item expands to these sub-items (its own `to` is the group's path prefix). */
  children?: NavItem[]
}

const allSections: { label: string; items: NavItem[] }[] = [
  {
    label: 'Services',
    items: [
      { to: '/', label: 'Dashboard', icon: 'grid-1x2', featureKey: 'dashboard' },
      { to: '/photo-selection', label: 'Photo Selection', icon: 'images', featureKey: 'photoSelection' },
      { to: '/face-recognition', label: 'Face Recognition', icon: 'person-bounding-box', featureKey: 'faceRecognitionLive', serverFlag: 'faceRecognitionLive', vipBadge: true },
      { to: '/face-recognition', label: 'AI Face Recognition', icon: 'person-bounding-box', featureKey: 'faceRecognition', flag: 'faceRecognition', hiddenByServerFlag: 'faceRecognitionLive' },
    ],
  },
  {
    label: 'Business',
    items: [
      // Quotation and Booking tabs (the Quotation tab only while Quotations is on).
      { to: '/booking-quotation', label: NAV_LABELS.bookingQuotation, icon: 'journal-bookmark', featureKey: 'bookingQuotation' },
      { to: '/billing', label: 'Billing', icon: 'receipt', featureKey: 'billing' },
      { to: '/expenses', label: 'Expenses', icon: 'wallet2', featureKey: 'expenses' },
      // Customer, Photo Selection and Team tabs.
      { to: '/reminders', label: NAV_LABELS.reminders, icon: 'bell', featureKey: 'reminders' },
      // What "Staff reminders" was: the studio's staff and their duty reminders.
      { to: TEAM_MEMBERS, label: NAV_LABELS.teamMembers, icon: 'people', featureKey: 'staffReminders' },
      // Money in, money out and profit for a period (read only).
      { to: '/reports', label: 'Reports', icon: 'bar-chart-line', featureKey: 'reports' },
      { to: '/reviews', label: 'Reviews', icon: 'star', featureKey: 'reviews', serverFlag: 'reviews' },
      { to: '/my-website', label: 'My Website', icon: 'globe2', featureKey: 'myWebsite' },
    ],
  },
  {
    label: 'Plans & Wallet',
    items: [
      { to: '/subscriptions', label: 'All Subscriptions', icon: 'box-seam', featureKey: 'subscriptions' },
      { to: '/my-subscription', label: 'My Subscription', icon: 'patch-check', featureKey: 'mySubscription' },
      { to: '/all-access', label: 'VIP', icon: 'stars', badge: 'New', featureKey: 'allAccess' },
      { to: '/refer-and-earn', label: 'Refer & Earn', icon: 'wallet2', featureKey: 'referAndEarn', serverFlag: 'referrals' },
      { to: '/whatsapp-credit', label: 'WhatsApp Credit', icon: 'whatsapp', featureKey: 'whatsappCredit' },
    ],
  },
  {
    label: 'Account',
    items: [
      { to: '/profile', label: 'My Profile', icon: 'person-circle', featureKey: 'profile' },
      { to: '/help', label: 'Help Center', icon: 'question-circle', featureKey: 'help' },
      { to: '/support', label: 'Support Tickets', icon: 'headset', featureKey: 'support' },
      { to: '/settings', label: 'Settings', icon: 'gear', featureKey: 'settings' },
    ],
  },
]

export const navSections = allSections.map((s) => ({
  ...s,
  items: s.items.filter((i) => !i.flag || features[i.flag]),
}))
