import { lazy, StrictMode, Suspense, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, Navigate, Outlet, RouterProvider, useLocation, useMatches, type RouteObject } from 'react-router-dom'
import { Toaster } from 'sonner'
import './index.css'
import './styles/tokens.css'
import './additions.css'
import './styles/client-pages.css'
import './styles/billing.css'
import './styles/expenses.css'
import './styles/reports.css'
import './styles/reminders.css'
import './styles/settings.css'
import './styles/face.css'
import { FaceRoute } from './pages/face/FaceRoute'
import './styles/reviews.css'
import './styles/quotations.css'
import './styles/customerQuotations.css'
import './styles/defaultTemplates.css'
import './styles/assignTeam.css'
import './styles/categories.css'
import './styles/business.css'
import './styles/admin.css'
import './styles/workflow.css'
import './styles/client-portal.css'
import './styles/selection-flow.css'
import './styles/selection-list.css'
import './styles/dashboard-layout.css'
import './styles/public-site.css'
import './styles/floating-contact.css'
import { queryClient } from './lib/query'
import { features } from './lib/env'
import { RedirectIfAuthed, RequireAdmin, RequireAuth, useMeQuery } from './auth/AuthProvider'
import { ConfirmProvider } from './components/Modal'
import { FloatingContactButtons } from './components/FloatingContactButtons'
import { PageSkeleton } from './components/ui'
import AppLayout from './layout/AppLayout'
import AdminLayout from './layout/AdminLayout'
import RouteError from './pages/RouteError'
import { reloadForNewVersion } from './lib/staleVersion'
// Pages made of other pages under shared tabs (small: loaded with the app).
import { BookingQuotationIndex, BookingQuotationSection, MovedTo, QuotationTab, RemindersSection } from './pages/Sections'
import { BOOKING_QUOTATION, REMINDERS, TEAM_MEMBERS } from './nav'

// A tab opened before a deploy can't load a page's code (the file was replaced): get the newest version, once.
// (The error is not swallowed: the page that asked shows "A new version is available" until the reload lands.)
window.addEventListener('vite:preloadError', () => {
  reloadForNewVersion()
})

// Each page is its own chunk, downloaded the first time it is opened. The layouts show a
// skeleton (<Suspense> in Root and AppLayout) while a page's code loads.
const page = <T extends { default: ComponentType }>(load: () => Promise<T>) => lazy(load)
const ForgotPassword = page(() => import('./pages/auth/Passwords').then((m) => ({ default: m.ForgotPassword })))
const ResetPassword = page(() => import('./pages/auth/Passwords').then((m) => ({ default: m.ResetPassword })))
const Dashboard = page(() => import('./pages/Dashboard'))
const PhotoSelection = page(() => import('./pages/PhotoSelection'))
const SelectionEvent = page(() => import('./pages/SelectionEvent'))
const SelectionSettings = page(() => import('./pages/SelectionSettings'))
const FaceRecognition = page(() => import('./pages/FaceRecognition'))
const FaceEvents = page(() => import('./pages/face/FaceEvents'))
const FaceEventPage = page(() => import('./pages/face/FaceEventPage'))
const FaceRegister = page(() => import('./pages/public/FaceRegister'))
const FaceGallery = page(() => import('./pages/public/FaceGallery'))
const Booth = page(() => import('./pages/public/Booth'))
const BoothPhoto = page(() => import('./pages/public/BoothPhoto'))
const AllSubscription = page(() => import('./pages/AllSubscription'))
const MySubscription = page(() => import('./pages/MySubscription'))
const AllAccess = page(() => import('./pages/AllAccess'))
const ReferAndEarn = page(() => import('./pages/ReferAndEarn'))
const WhatsAppCredit = page(() => import('./pages/WhatsAppCredit'))
const Billing = page(() => import('./pages/Billing'))
const Expenses = page(() => import('./pages/Expenses'))
const CustomerReminders = page(() => import('./pages/CustomerReminders'))
const StaffReminders = page(() => import('./pages/StaffReminders'))
const PhotoSelectionReminders = page(() => import('./pages/reminders/PhotoSelectionReminders'))
const TeamReminders = page(() => import('./pages/reminders/TeamReminders'))
const Settings = page(() => import('./pages/Settings'))
const Reviews = page(() => import('./pages/Reviews'))
const Quotations = page(() => import('./pages/Quotations'))
const QuotationPublic = page(() => import('./pages/public/QuotationPublic'))
const QuotationResponsePrint = page(() => import('./pages/QuotationResponsePrint'))
const ExpenseCustomer = page(() => import('./pages/ExpenseCustomer'))
const Reports = page(() => import('./pages/Reports'))
const MyWebsite = page(() => import('./pages/MyWebsite'))
const GalleryBanner = page(() => import('./pages/GalleryBanner'))
const MyProfile = page(() => import('./pages/MyProfile'))
const HelpCenter = page(() => import('./pages/HelpCenter'))
const SupportTickets = page(() => import('./pages/SupportTickets'))
const Logout = page(() => import('./pages/Logout'))
// Takes the words on its button (a signed-out visitor goes "home"), so plain lazy().
const NotFound = lazy(() => import('./pages/NotFound'))
const PublicSelection = page(() => import('./pages/public/PublicSelection'))
const PublicAlbum = page(() => import('./pages/public/PublicAlbum'))
const ClientAuth = page(() => import('./pages/public/client/ClientAuth'))
const ClientEvent = page(() => import('./pages/public/client/ClientEvent'))
const ClientFolder = page(() => import('./pages/public/client/ClientFolder'))
const ClientSelected = page(() => import('./pages/public/client/ClientSelected'))
const SelectVerify = page(() => import('./pages/public/client/SelectVerify'))
const InvoicePrint = page(() => import('./pages/InvoicePrint'))
const PublicSite = page(() => import('./pages/public/PublicSite'))
// Takes a panel prop (/login, /about… open Home with that menu panel), so plain lazy().
const Home = lazy(() => import('./pages/public/site/Home'))
const AdminTickets = page(() => import('./pages/admin/AdminTickets'))
const AdminFaqs = page(() => import('./pages/admin/AdminFaqs'))
const AdminPlans = page(() => import('./pages/admin/AdminPlans'))
const AdminDashboard = page(() => import('./pages/admin/AdminDashboard'))
const AdminSubscriptions = page(() => import('./pages/admin/AdminSubscriptions'))
const AdminStudios = page(() => import('./pages/admin/AdminStudios'))
const AdminSubscriptionDetail = page(() => import('./pages/admin/AdminSubscriptionDetail'))
const AdminAlerts = page(() => import('./pages/admin/AdminAlerts'))
const AdminSettings = page(() => import('./pages/admin/AdminSettings'))
const AdminFestivals = page(() => import('./pages/admin/AdminFestivals'))
const AdminAppReviews = page(() => import('./pages/admin/AdminAppReviews'))
const AdminReminderTemplates = page(() => import('./pages/admin/AdminReminderTemplates'))
const PlanInvoice = page(() => import('./pages/PlanInvoice'))
const AdminPlanInvoice = page(() => import('./pages/PlanInvoice').then((m) => ({ default: m.AdminPlanInvoice })))

// Root element: things every route needs (confirm dialogs use the router for "leave page?" prompts).
function Root() {
  return (
    <ConfirmProvider>
      <Suspense fallback={<PageSkeleton />}>
        <Outlet />
      </Suspense>
      <FloatingContactButtons />
    </ConfirmProvider>
  )
}

/** "/": the public home page for visitors; logged-in studios get their dashboard (and the app under it). */
function HomeOrStudio() {
  const me = useMeQuery()
  const { pathname } = useLocation()
  // A wrong address says so to a visitor too, instead of asking them to sign in first.
  const unknown = useMatches().some((m) => (m.handle as { notFound?: boolean } | undefined)?.notFound)
  if (pathname === '/' || unknown) {
    if (me.isPending) return <PageSkeleton />
    if (me.isError) return unknown ? <NotFound back="Back to home" /> : <Home />
  }
  return (
    <RequireAuth>
      <AppLayout />
    </RequireAuth>
  )
}

const studioRoutes: RouteObject[] = [
  { index: true, element: <Dashboard /> },
  { path: 'photo-selection', element: <PhotoSelection /> },
  { path: 'photo-selection/:selectionId', element: <SelectionEvent /> },
  { path: 'photo-selection/:selectionId/settings', element: <SelectionSettings /> },
  // Digital Album was removed from the studio app; old bookmarks land on the dashboard.
  { path: 'digital-album', element: <Navigate to="/" replace /> },
  // Face Recognition (FACE_RECOGNITION_ENABLED, server). With it off: as before, the demo behind
  // FEATURE_FACE_RECOGNITION, or not found.
  { path: 'face-recognition', element: <FaceRoute live={<FaceEvents />} fallback={features.faceRecognition ? <FaceRecognition /> : <NotFound />} /> },
  { path: 'face-recognition/:projectId', element: <FaceRoute live={<FaceEventPage />} fallback={<NotFound />} /> },
  { path: 'subscriptions', element: <AllSubscription /> },
  { path: 'my-subscription', element: <MySubscription /> },
  { path: 'all-access', element: <AllAccess /> },
  { path: 'refer-and-earn', element: <ReferAndEarn /> },
  { path: 'whatsapp-credit', element: <WhatsAppCredit /> },
  { path: 'billing', element: <Billing /> },
  { path: 'expenses', element: <Expenses /> },
  { path: 'expenses/customer/:customerId', element: <ExpenseCustomer /> },
  { path: 'reports', element: <Reports /> },
  // Booking & Quotation: the Quotations page and the bookings list under one set of tabs.
  {
    path: 'booking-quotation',
    element: <BookingQuotationSection />,
    children: [
      { index: true, element: <BookingQuotationIndex /> },
      { path: 'quotation', element: <QuotationTab><Quotations /></QuotationTab> },
      { path: 'booking', element: <CustomerReminders /> },
    ],
  },
  { path: 'quotations', element: <MovedTo to={BOOKING_QUOTATION.quotation} /> },
  // Reminders: Customer (its old address), Photo Selection and Team, under one set of tabs.
  {
    path: 'reminders',
    element: <RemindersSection />,
    children: [
      { index: true, element: <Navigate to={REMINDERS.customer} replace /> },
      { path: 'customers', element: <CustomerReminders /> },
      { path: 'photo-selection', element: <PhotoSelectionReminders /> },
      { path: 'team', element: <TeamReminders /> },
    ],
  },
  // Team members: what "Staff reminders" was, now its own sidebar item (the old address still opens it).
  { path: 'team-members', element: <StaffReminders /> },
  { path: 'reminders/staff', element: <MovedTo to={TEAM_MEMBERS} /> },
  { path: 'reviews', element: <Reviews /> },
  { path: 'settings', element: <Settings /> },
  { path: 'settings/:section', element: <Settings /> },
  { path: 'my-website', element: <MyWebsite /> },
  { path: 'gallery-banner', element: <GalleryBanner /> },
  { path: 'profile', element: <MyProfile /> },
  { path: 'help', element: <HelpCenter /> },
  { path: 'support', element: <SupportTickets /> },
  { path: 'logout', element: <Logout /> },
  { path: '*', element: <NotFound />, handle: { notFound: true } },
]

const router = createBrowserRouter([
  {
    element: <Root />,
    // Friendly crash screen; React Router's default one shows the stack trace even in production.
    errorElement: <RouteError />,
    children: [
      // Public website: these open Home with that menu panel. The Login panel handles an existing
      // session itself (shows who is logged in, with Go to dashboard and Log out).
      { path: '/login', element: <Home panel="login" /> },
      { path: '/about', element: <Home panel="about" /> },
      { path: '/pricing', element: <Home panel="pricing" /> },
      // /signup: Home with the Create your studio card focused (?plan=PRO&months=6 preselects a plan).
      { path: '/signup', element: <RedirectIfAuthed><Home panel="signup" /></RedirectIfAuthed> },
      { path: '/forgot-password', element: <ForgotPassword /> },
      { path: '/reset-password', element: <ResetPassword /> },
      // Client-facing pages: no login, access by unguessable token.
      { path: '/s/:token', element: <PublicSelection /> },
      // Customer portal: the share link (/select/<token>) and its 6-digit Customer Code, then that selection only.
      { path: '/select/:shareToken', element: <SelectVerify /> },
      { path: '/selection/auth', element: <ClientAuth /> },
      { path: '/selection/:eventId', element: <ClientEvent /> },
      { path: '/selection/:eventId/selected', element: <ClientSelected /> },
      { path: '/selection/:eventId/folders/:folderId', element: <ClientFolder /> },
      { path: '/a/:token', element: <PublicAlbum /> },
      { path: '/w/:slug', element: <PublicSite /> },
      // Face Recognition: a guest's registration (/f/<code>) and private gallery (/p/<token>).
      { path: '/f/:code', element: <FaceRegister /> },
      { path: '/p/:token', element: <FaceGallery /> },
      // Selfie booth: the venue's tablet (/b/<code>) and a guest's photo (/bp/<token>).
      { path: '/b/:code', element: <Booth /> },
      { path: '/bp/:token', element: <BoothPhoto /> },
      { path: '/q/:token', element: <QuotationPublic /> },
      {
        path: '/my-subscription/invoices/:id',
        element: (
          <RequireAuth>
            <PlanInvoice />
          </RequireAuth>
        ),
      },
      {
        // Printable, so outside the admin layout; still SUPER_ADMIN only.
        path: '/admin/invoices/:id',
        element: (
          <RequireAdmin>
            <AdminPlanInvoice />
          </RequireAdmin>
        ),
      },
      {
        path: '/quotations/responses/:id/print',
        element: (
          <RequireAuth>
            <QuotationResponsePrint />
          </RequireAuth>
        ),
      },
      {
        path: '/invoices/:id/print',
        element: (
          <RequireAuth>
            <InvoicePrint />
          </RequireAuth>
        ),
      },
      // Platform admin area: SUPER_ADMIN only (checked here and again by the API on every request).
      {
        path: '/admin',
        element: (
          <RequireAdmin>
            <AdminLayout />
          </RequireAdmin>
        ),
        children: [
          { index: true, element: <AdminDashboard /> },
          { path: 'studios', element: <AdminStudios /> },
          { path: 'subscriptions', element: <AdminSubscriptions /> },
          { path: 'subscriptions/:id', element: <AdminSubscriptionDetail /> },
          { path: 'alerts', element: <AdminAlerts /> },
          { path: 'settings', element: <AdminSettings /> },
          { path: 'tickets', element: <AdminTickets /> },
          { path: 'help', element: <AdminFaqs /> },
          { path: 'plans', element: <AdminPlans /> },
          { path: 'festivals', element: <AdminFestivals /> },
          { path: 'app-reviews', element: <AdminAppReviews /> },
          { path: 'reminder-templates', element: <AdminReminderTemplates /> },
          { path: 'logout', element: <Logout /> },
          { path: '*', element: <NotFound /> },
        ],
      },
      {
        path: '/',
        element: <HomeOrStudio />,
        children: studioRoutes,
      },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster position="top-right" closeButton richColors toastOptions={{ className: 'wz-toast' }} />
    </QueryClientProvider>
  </StrictMode>,
)
