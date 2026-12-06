// "Hide paid" on Bill Pay is remembered in a cookie (not localStorage) so the
// server can read it and the page never flashes the paid bills before hiding
// them. Kept here, not in BillsClient, because a server page can't import a
// plain value out of a "use client" file.
export const HIDE_PAID_COOKIE = "billpay_hide_paid";
