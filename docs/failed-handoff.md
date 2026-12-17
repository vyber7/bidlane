# Activating Failure declarations in #182

The deployed PATCH handler in `app/api/admin/reports/route.ts` accepts
`ordinaryReportActionSchema` only. Review, notes and ordinary Resolution stay
available. There is no standalone declaration endpoint or environment switch.

Before enabling declarations, adopt and verify the Listing and ProblemReport
validators and the recipient/event unique Notification index. Verify that all
readers, checklist writers, reminder workers and email workers recognize failed
Handoffs and still accept older Sold Listings. Finish the independent administrator
and participant views, including the separate vehicle-specific confirmation.
Exercise the transaction and privacy checks on a disposable replica set.

In the final integration change the route's import and body schema to
`reportActionSchema`. Keep the admin policy and private error handling. Replace
the disabled-route assertion with enabled-route coverage. Submit
`action: "resolve-and-declare-failure"` with the active report's `id` and
`revision`, a reporter-facing `resolution`, a Failure category key in `category`,
a private `explanation` and `confirmed: true`. On conflict or a lost response,
reload the queue and Handoff before offering further actions. Verify that the
reporter receives both notices, the other participant receives only the shared
notice and neither notice exposes the reason.

To stop new declarations, restore the ordinary schema and hide the declaration
action. Keep compatible readers, workers and checklist guards running. Preserve
committed decisions, report history, reminder cancellation and Notifications.
