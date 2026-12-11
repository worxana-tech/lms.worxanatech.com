# Worxana LMS design guide (Liquid Glass)

All visual styling lives in `app/styles.css`. Pages use plain semantic markup and a small set of classes, so most new screens look right without new CSS. **Do not add inline styles, new colour values, or a second stylesheet.** Reuse the tokens and classes below.

## Look and feel
- **Light pages:** frosted glass over a soft aurora background, which is drawn once on `body`.
- **Midnight stages:** deep navy with a slowly drifting aurora, used for three places only:
  - the home hero (`.training-hero`);
  - the sign-in art (`.auth-art`);
  - the dashboard banner (`.workspace-banner`).
- **Type:** Inter for everything. Instrument Serif italic is only for the highlighted words in large headlines: wrap them in `<span>` inside `.training-hero h1` or `.auth-headline`.
- **Colours:** ink `#0b1324` for text, indigo `#4338ca` for links, and the indigo → violet → teal gradient (`--grad`) for accents. Never use colour alone to carry meaning.

## Building blocks
| Need | Use |
|---|---|
| Card or section | `<section className="panel">` |
| Grid of cards | a plain `<ul>`. Each `<li>` becomes a glass card. Inside a `.panel`, items become quiet rows. |
| Numbered rows | `<ol>` inside a `.panel` or `<details>` |
| Primary action | `<button className="button">`, a dark pill |
| Secondary action | `className="button secondary"`, a white glass pill |
| Back link at the top of a page | `<p className="crumbs"><Link href="…">Back to …</Link></p>` (the arrow is added by CSS) |
| Row of links | `<div className="account-links">` (renders as glass chips) |
| Message or warning | `<p className="notice">` |
| Big numbers | `<dl className="workspace-metrics">` with `<div><dt/><dd/></div>` |
| Records (orders, learners) | `<ul className="record-list">` |
| Filters | `<form className="panel staff-filter">` |
| Long reading text (lessons, policies) | `.lesson-content`, `.course-copy`, `.policy-page`. Lists inside keep normal bullets. |
| Order or course status | `<span className="status-chip" data-status={order.status}>` (orders) or `<p className="course-state" data-state={course.status}>` (courses). Colour comes from the data attribute. |
| Money breakdown | `<dl className="order-summary">` with `<div><dt/><dd/></div>` rows; add `className="order-total"` to the total row. |
| Staff shortcuts | `<nav className="tool-grid">` of `<Link className="tool-card">` with `.tool-icon`, `.tool-text` and an arrow icon (see `app/dashboard/page.js`). |
| People | `<ul className="record-list people-list">` with a `<span className="avatar">` initial before the text. |
| Lessons on a course | `<ul className="lesson-grid">` with `data-state="done"` or `"locked"` and `data-special` on each `<li>`. |
| Icons | `<Icon name="…" />` from `app/icons.js`. Add new icons there as 24×24 stroke paths; never use emoji. |
| Not found and error screens | `app/not-found.js` and `app/error.js` use `.status-page` and `.status-card`. |
| Download a file | `<a className="button invoice-button" href="…" download><Icon name="download" />…</a>`; in a list row use the small chip `className="order-invoice"`. |

## Rules
- Body text must keep at least 4.5:1 contrast. Glass panels are mostly white for this reason, so don't make them more transparent.
- Tap targets must be at least 44 px tall. Buttons, chips and nav links already are.
- Every animation is switched off under `prefers-reduced-motion`. Keep it that way for anything new.
- Use `backdrop-filter` without the `-webkit-` copy. The CSS compiler adds the prefix itself, and writing both makes it drop the rule.
- Decorative graphics such as the hero card, orbs and icons are `aria-hidden`. Icons come from `app/icons.js`.
- Check every change at 375 px (phone) and 1440 px (desktop).

## PDF documents
Invoices and certificates are drawn on the server with `pdf-lib`. No headless browser and no font files are needed.
- `lib/invoice.js` builds the A4 invoice, served from `/dashboard/orders/[order]/invoice` for orders with a verified payment.
- `lib/certificate.js` builds the landscape A4 certificate, served from `/dashboard/certificates/[certificate]/pdf`. Its QR code opens the public `/certificates/[id]` verification page on `APP_URL`.
- Both use the PDF standard fonts, which only draw Latin text. Always pass text through `pdfSafe()` from `lib/pdf-text.js`. When `printableName()` returns null (for example a name in Telugu script), the invoice prints the email instead and the certificate page offers "Print or save as PDF" instead of the download.
- Business details come from `INVOICE_BUSINESS_NAME`, `INVOICE_ADDRESS`, `INVOICE_EMAIL` and `INVOICE_GSTIN`. They default to the details on the policy pages. The invoice is titled "Invoice", not "Tax invoice": a GST tax invoice also needs a place of supply and a CGST/SGST/IGST split.
- Both routes rely on row-level security like the pages around them, and respond with `Cache-Control: private, no-store`.
