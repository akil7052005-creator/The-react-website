import { features } from './lib/env'

/** The sidebar's names for the pages made of tabs (Sections.tsx), in one place. */
export const NAV_LABELS = { bookingQuotation: 'Booking & Quotation', reminders: 'Reminders', teamMembers: 'Team members' } as const
/** Each tab's address. Reminders → Customer keeps its old address (/reminders/customers). */
export const BOOKING_QUOTATION = { quotation: '/booking-quotation/quotation', booking: '/booking-quotation/booking' } as const
export const REMINDERS = { customer: '/reminders/customers', photoSelection: '/reminders/photo-selection', team: '/reminders/team' } as const
export const TEAM_MEMBERS = '/team-members'

// Sidebar menu: Dashboard on its own, then three collapsible groups (Services, Business, Plans & Wallet) with the links
// nested under them, then My Profile, Help Center, Support Tickets and Settings as single links of their own (the old
// Account group). Add a page here and in main.tsx.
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
}

/** Dashboard stands alone at the top of the sidebar: one row, no sub-options. */
export const navDashboard: NavItem = { to: '/', label: 'Dashboard', icon: 'grid-1x2', featureKey: 'dashboard' }

/** One collapsible main item of the sidebar and the links nested under it. Only one group is open at a time. */
export interface NavGroupDef {
  key: string
  label: string
  /** The Bootstrap Icons name shown on the main item's row. */
  icon: string
  items: NavItem[]
}

const allSections: NavGroupDef[] = [
  {
    key: 'services',
    label: 'Services',
    icon: 'collection',
    items: [
      { to: '/photo-selection', label: 'Photo Selection', icon: 'images', featureKey: 'photoSelection' },
      { to: '/face-recognition', label: 'Face Recognition', icon: 'person-bounding-box', featureKey: 'faceRecognitionLive', serverFlag: 'faceRecognitionLive', vipBadge: true },
      { to: '/face-recognition', label: 'AI Face Recognition', icon: 'person-bounding-box', featureKey: 'faceRecognition', flag: 'faceRecognition', hiddenByServerFlag: 'faceRecognitionLive' },
    ],
  },
  {
    key: 'business',
    label: 'Business',
    icon: 'briefcase',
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
    key: 'plans-wallet',
    label: 'Plans & Wallet',
    icon: 'wallet',
    items: [
      { to: '/subscriptions', label: 'All Subscriptions', icon: 'box-seam', featureKey: 'subscriptions' },
      { to: '/my-subscription', label: 'My Subscription', icon: 'patch-check', featureKey: 'mySubscription' },
      { to: '/all-access', label: 'VIP', icon: 'stars', badge: 'New', featureKey: 'allAccess' },
      { to: '/refer-and-earn', label: 'Refer & Earn', icon: 'wallet2', featureKey: 'referAndEarn', serverFlag: 'referrals' },
      { to: '/whatsapp-credit', label: 'WhatsApp Credit', icon: 'whatsapp', featureKey: 'whatsappCredit' },
    ],
  },
]

/** The account links, each a single row after the groups (no group around them, no sub-options). */
const allAccountLinks: NavItem[] = [
  { to: '/profile', label: 'My Profile', icon: 'person-circle', featureKey: 'profile' },
  { to: '/help', label: 'Help Center', icon: 'question-circle', featureKey: 'help' },
  { to: '/support', label: 'Support Tickets', icon: 'headset', featureKey: 'support' },
  { to: '/settings', label: 'Settings', icon: 'gear', featureKey: 'settings' },
]

export const navSections = allSections.map((s) => ({
  ...s,
  items: s.items.filter((i) => !i.flag || features[i.flag]),
}))

export const navAccountLinks = allAccountLinks.filter((i) => !i.flag || features[i.flag])
