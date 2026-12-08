-- Photo selection automatic reminders: one per project and default template (like the booking ones).
CREATE UNIQUE INDEX "reminders_auto_selection_template_key" ON "reminders"("selection_id", "default_template_id") WHERE "source" = 'auto';
