import { Module } from '@nestjs/common'
import { AlbumsController, PublicAlbumsController } from './albums/albums.controller'
import { AlbumsService } from './albums/albums.service'
import { CreditsController, InvoicesController, PlansController } from './billing/billing.controller'
import { BookingInvoicesController } from './billing/booking-invoices.controller'
import { BookingInvoicesService } from './billing/booking-invoices.service'
import { InvoicesService } from './billing/invoices.service'
import { SubscriptionsService } from './billing/subscriptions.service'
import { BannersController, HelpController } from './business/banners-help.controller'
import { PublicSitesController, ReferralsController, WebsiteController } from './business/referrals-website.controller'
import { AdminController, SupportController, SupportService } from './business/support.controller'
import { DashboardController } from './dashboard/dashboard.controller'
import { ClientsController, EventsController } from './events/clients-events.controller'
import { ExpensesController } from './expenses/expenses.controller'
import { ExpensesService } from './expenses/expenses.service'
import { NotificationsController, SearchController } from './notifications/notifications.controller'
import { ReminderContextService } from './reminders/reminder-context'
import { ReminderSenderService } from './reminders/reminder-sender.service'
import { BookingsController, PhotoSelectionRemindersController, RemindersController, ReminderTemplatesController, StaffController } from './reminders/reminders.controller'
import { RemindersService } from './reminders/reminders.service'
import { SettingsController } from './settings/settings.controller'
import { FestivalGreetingsController } from './festivals/festival-greetings.controller'
import { FestivalGreetingsService } from './festivals/festival-greetings.service'
import { AdminFaceController, FaceController, PublicFaceController, PublicFaceGalleryController } from './face-recognition/face.controller'
import { FaceJobsService } from './face-recognition/face-jobs.service'
import { FacePeopleController } from './face-recognition/face-people.controller'
import { FacePeopleService } from './face-recognition/face-people.service'
import { FacePublicService } from './face-recognition/face-public.service'
import { FaceService } from './face-recognition/face.service'
import { BoothController, PublicBoothController, PublicBoothPhotoController } from './booth/booth.controller'
import { BoothService } from './booth/booth.service'
import { AdminAppReviewsController, ClientReviewController, PublicReviewsController, StudioReviewsController } from './reviews/reviews.controller'
import { ReviewsService } from './reviews/reviews.service'
import { ReportsController } from './reports/reports.controller'
import { ReportsService } from './reports/reports.service'
import { AdminDefaultTemplatesController, StudioDefaultTemplatesController } from './default-templates/default-templates.controller'
import { DefaultTemplatesJobsService } from './default-templates/default-templates-jobs.service'
import { DefaultTemplatesService } from './default-templates/default-templates.service'
import { AdminTeamTemplatesController, BookingTeamController, TeamCategoriesController, TeamController } from './assign-team/assign-team.controller'
import { AssignTeamService } from './assign-team/assign-team.service'
import { StudioCategoriesController } from './shared-categories/shared-categories.controller'
import { SharedCategoriesService } from './shared-categories/shared-categories.service'
import { PublicQuotationsController, QuotationResponsesController, QuotationsController } from './quotations/quotations.controller'
import { QuotationsService } from './quotations/quotations.service'
import { CqFilesController, CustomerQuotationsController } from './customer-quotations/customer-quotations.controller'
import { CustomerQuotationsService } from './customer-quotations/customer-quotations.service'
import { PhotoPreviewService } from './selections/previews.service'
import { EventSettingsService } from './selections/event-settings.service'
import { SelectionRemindersService } from './selections/selection-reminders.service'
import { SelectionWorkflowService } from './selections/selection-workflow.service'
import { ClientSelectionController, PublicSelectionsController, SelectionDefaultsController, SelectionsController } from './selections/selections.controller'
import { ClientSelectionService } from './selections/client-selection.service'
import { SelectionsService } from './selections/selections.service'
import { UploadsController, UploadsService } from './selections/uploads'
import { PreviewCleanupService } from './selections/preview-cleanup.service'
import { SharePreviewController, SharePreviewService } from './selections/share-preview'
import { UploadLimitsController, UploadLimitsService } from './selections/upload-limits'
import { PlatformWhatsAppService } from './infra/platform-whatsapp.service'
import { AdminStudiosController } from './subscriptions/admin-studios.controller'
import { AdminPlanPaymentsService } from './subscriptions/admin-plan-payments.service'
import { AdminStudiosService } from './subscriptions/admin-studios.service'
import { AdminSubscriptionsController } from './subscriptions/admin-subscriptions.controller'
import { AdminSubscriptionsService } from './subscriptions/admin-subscriptions.service'
import { AlertsService } from './subscriptions/alerts.service'
import { SubscriptionJobsService } from './subscriptions/jobs.service'
import { SubscriptionLifecycleService } from './subscriptions/lifecycle.service'
import { WebhooksController } from './subscriptions/webhooks.controller'

// Feature controllers/services are registered here as each phase lands.
@Module({
  controllers: [
    NotificationsController,
    SearchController,
    ClientsController,
    EventsController,
    DashboardController,
    SelectionsController,
    PublicSelectionsController,
    ClientSelectionController,
    SharePreviewController,
    SelectionDefaultsController,
    UploadLimitsController,
    UploadsController,
    AlbumsController,
    PublicAlbumsController,
    PlansController,
    CreditsController,
    InvoicesController,
    BookingInvoicesController,
    ExpensesController,
    ReportsController,
    ReminderTemplatesController,
    BookingsController,
    StaffController,
    PhotoSelectionRemindersController,
    RemindersController,
    SettingsController,
    FestivalGreetingsController,
    FaceController,
    PublicFaceController,
    PublicFaceGalleryController,
    AdminFaceController,
    FacePeopleController,
    BoothController,
    PublicBoothController,
    PublicBoothPhotoController,
    ClientReviewController,
    StudioReviewsController,
    AdminAppReviewsController,
    PublicReviewsController,
    StudioDefaultTemplatesController,
    AdminDefaultTemplatesController,
    BookingTeamController,
    TeamCategoriesController,
    TeamController,
    AdminTeamTemplatesController,
    StudioCategoriesController,
    QuotationsController,
    QuotationResponsesController,
    PublicQuotationsController,
    CustomerQuotationsController,
    CqFilesController,
    ReferralsController,
    WebsiteController,
    PublicSitesController,
    BannersController,
    HelpController,
    SupportController,
    AdminController,
    AdminSubscriptionsController,
    AdminStudiosController,
    WebhooksController,
  ],
  providers: [
    SelectionsService,
    UploadLimitsService,
    UploadsService,
    PreviewCleanupService,
    SelectionWorkflowService,
    SelectionRemindersService,
    EventSettingsService,
    ClientSelectionService,
    PhotoPreviewService,
    SharePreviewService,
    AlbumsService,
    SubscriptionsService,
    InvoicesService,
    BookingInvoicesService,
    ExpensesService,
    ReportsService,
    ReminderContextService,
    ReminderSenderService,
    RemindersService,
    FestivalGreetingsService,
    FaceService,
    FaceJobsService,
    FacePublicService,
    FacePeopleService,
    BoothService,
    ReviewsService,
    DefaultTemplatesService,
    DefaultTemplatesJobsService,
    AssignTeamService,
    SharedCategoriesService,
    QuotationsService,
    CustomerQuotationsService,
    SupportService,
    PlatformWhatsAppService,
    AlertsService,
    SubscriptionLifecycleService,
    SubscriptionJobsService,
    AdminSubscriptionsService,
    AdminStudiosService,
    AdminPlanPaymentsService,
  ],
  exports: [SubscriptionJobsService, SubscriptionLifecycleService],
})
export class FeatureModules {}
