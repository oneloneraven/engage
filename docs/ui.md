# Engage UI direction: Ember

**Subject:** One Lone Raven's control centre. One person runs a small set of products and opens Engage to find out what needs them, then deal with it. It should read as a professional internal tool: dense, scannable and fast, with the action on the row it acts on.

**The idea:** monochrome with fire. Neutral greys carry everything that's just information. Fire colours, from ember red through flame orange to gold, mark only what matters: something needs you, a product's identity, the one thing to press.

Engage shares its look with the other Core Suite tools. The tokens, fonts, shell and components come from the `@oneloneraven/core-suite-ui` package, and its README is the markup contract. This document records the direction and what Engage builds on top; where the two disagree, the package is the source for tokens and components, and this document is the source for Engage's pages.

**Rules:**

- **No blue, ever.** No navy, blue-black, cyan, petrol or teal, and no violet. Check every new colour's hue before using it.
- Fire means something. Never use a fire colour as decoration on something that isn't asking for attention, isn't a product's identity, and isn't the primary action.
- No drop shadows. Depth comes from stepped greys and a 1px light border.
- Colour is never the only signal: a status always has a word, and a check always has a mark and a name.

## What comes from the package

- **Tokens:** surfaces (`--ink`, `--surface`, `--raised`, `--line`), text (`--text`, `--muted`), `--accent`, the attention set, `--danger`, `--primary`, `--fire` and the four product colours with their `-text` pairs, in both themes. Dark is used when the system asks for it, light otherwise. Both themes are first-class: the axe checks run in both.
- **Type:** a display face for titles and a text face for everything else, both bundled by the build so the CSP stays `style-src 'self'` and `font-src 'self'`.

  | Role | Size |
  |---|---|
  | Page title (`cs-title`) | 20px |
  | Section heading (`cs-heading`) | 14px |
  | Body | 14px |
  | Tables and metadata | 13px |
  | Small labels | 12px |

  Sentence case everywhere. No all-caps and no eyebrow labels.
- **Shell:** the top bar, the left navigation, the page header and the main area.
- **Components:** panels, tables, stat tiles, buttons, the segmented control, tabs, status pills and dots, check cells with a legend, the split layout with its side panel, key-value lists, and form fields.
- **Marks:** the E mark is the top-bar logo and the favicon set, served from fixed paths under `/marks/`.
- **Controls** are 32px tall (28px for row actions), and 44px on a coarse pointer or below 768px. Both pass WCAG 2.2 AA's 24px minimum target.
- **Focus** is a 2px `--accent` outline with a 2px offset on everything focusable. It is never removed.

No hostname is written into the UI's code: the links to the other tools come from server configuration.

### Product colours

Each product has one of four named fire colours, stored with the product and returned by the admin API, so the UI never hard-codes a product. A product's colour is never the only way to tell it apart: its name is always beside it. A product with no colour, or one the UI doesn't know, shows `--muted`.

A product's elements read its colour through `--product` and `--product-text`, which Engage sets from the product's colour name. They colour the swatch shown where a product has no icon, the inbox avatar tint, sparklines and the bars on a product's own pages. A further colour is measured for contrast against every surface in both themes before it is added to the package.

### What Engage adds

Only what the package lacks: the product colour pair, sparklines, the inbox rows, the thread and composer, and a few page-specific layouts. Everything else uses a `cs-` class.

## The shell

- **Top bar** (48px): the Engage mark and name, which lead to Home, then when the page last updated at the far end. A page that doesn't refresh itself shows no time.
- **Sidebar:** Home, each product (Core Suite, Deaftly, Climbing Logbook, Beyond Borders, One Lone Raven, then any other), Other repositories, then at the foot, plainer than the products and lined up with them, Settings and a link out to Guardian when its address is configured. Choosing a product opens its Overview and shows its pages beneath it; the chevron at the end of its row opens or closes them without leaving the page. Every product is closed when Engage opens, even on one of its pages, and moving to a product opens it. The current page has `aria-current="page"`, and so does a closed product when you're on one of its pages.
  - **A page shows only when the product can use it.** In order: Overview, Inbox (it takes feedback or email), Releases, Health, Usage (it has a usage figure configured), its own pages, then Repositories (Guardian checks at least one). An address for a page a product can't use is Not found.
  - **Three counts.** Red is what has gone wrong: failing parts, failed releases and overdue promotions. Orange is what needs you: replies owed, releases waiting, promotions ready but not overdue, degraded parts and failing repository checks. Grey is unread mail that isn't owed a reply. Nothing is in two counts, and a screen reader hears what each number counts. Every count ends at the same place, whether or not its row has a chevron. A closed product shows its totals and an open one shows none, because its pages do. Home's red and orange counts are everything red and orange.
  - **A promotion** is a part's newest version ready to go to Alpha or to Production, and counts until it's started. One Google is reviewing doesn't count, nor one already counted as a release. It's overdue once the part's pre-release has waited longer than the product's amber days; with no pre-release it never is.
- **Below 768px** a menu button opens the sidebar's list, with larger icons, in place of the page; choosing something or pressing the button again closes it. The top bar is 72px, with Engage's name in the fire colours over a faint flock, and the name leads to Home from anywhere. There's no bar at the bottom. The menu button is the size of the product icons and lines up with them. A product page's title opens a sheet of that product's other pages, marked by an expander whose top is on the top baseline of the product's name.
- **Content** is full width with 20 to 24px of padding. Nothing is centred except empty states.
- **Page header:** the title, then a muted context line (such as counts) beside it. On a product's pages the title is the product's icon and name, with the page's name below it.

## Pages

### Home

Home says what's going on in a few lines, the same at every width. Each part is a large heading over a plain ruled list, and shows only when there's something in it:

1. **"Things are on fire."**, in the fire colours: each failing or degraded part, overdue promotion, failed release and repository with failing checks.
2. **"A fledgling is ready to leave the nest."**: releases waiting, with Approve on the row, those on their way out with the step they've reached, then promotions ready, with Promote on the row. Each kind is oldest first across every product. The heading counts those waiting or ready, or says what has left when none is.
3. **"There is post waiting for you."**: a row per product, with how many messages are owed a reply, how long the oldest has waited and how many are unread. It opens the product's inbox, filtered to the replies owed when there are any. Products owed a reply come first.

With nothing in any of them it says "All quiet in the nest." A row opens what it names from anywhere on it: the product's Health, the release, its Releases page for a promotion, or the repository on its Repositories page. Approving comes back here. A release or repository is matched to a part by the part's repositories, and named by its product alone when none matches. What else can be done about something, such as Guardian's buttons, is in its product's Needs you.

### Product hub

`/<route>` is a product's Overview, and its other pages are at `/<route>/<page>`. Each is titled with the product's icon (or its swatch when it has none) and name, with the page's name below. The sidebar moves between them.

- **Overview** is the product's Needs you table (each row stacks where it's too narrow for columns; most urgent first: failing or degraded parts, overdue promotions, releases, promotions ready, messages owed a reply, then failing repositories, each with its actions), an Inbox card with its counts by status (new, open, reply owed), each linking to the inbox filtered to it, then a panel for each of the product's parts: each headline usage figure with its sparkline, its health, its production version, its pre-release (how far ahead it is and what its Alpha testers have) and its latest release. It links to where things are done: versions lead to Releases.
- Releases and Health show for every product. One that isn't set up says what it would show and links to the runbook that turns it on.
- **Health** is a table of the product's monitors with a status dot and word each, then a panel per Worker with its production requests, availability and server-error rate over 30 days and its latest day's p95, each with a 90-day line and a link to the Cloudflare saved query that breaks it down, with a button to the Cloudflare dashboard above them. A product that doesn't record its requests says they aren't measured yet. Below them, Cloudflare usage lists the product's Workers and D1 usage over the last 30 days, read hourly, beside the whole account's and what the Workers Paid plan includes each month, because the allowance is shared. **Usage** is a panel per engagement figure with its 30-day number, its change and a 90-day sparkline.
- **Every usage figure says how far it goes.** The 30-day number, its change and its line cover finished days, and today's count so far, read hourly, sits beside them ("12 so far today"). A figure that is a level rather than a count per day, such as active climbers, shows its latest reading instead ("Up to date today"). One with no reading in the last two hours says "Up to yesterday". GitHub's downloads have no count for today until the 03:17 UTC job has stored the total they're counted from.
- **A usage figure leads to its details** wherever it's shown. Web Analytics visits open the site's page in Cloudflare Web Analytics, with bots excluded, in a new tab. Analytics Engine and GitHub download figures open `/<route>/usage/<metric>`: a table per dimension, largest first, over the last 30 days (GitHub's by release, over all time). Engage builds only these, because nothing else shows them in detail.
- **A product's own pages** are registered against its route in `src/ui/products/registry.js`. They show figures and link out to the product's admin for anything that acts on its data. An own page can never take another page's path.
- **Testers** is Deaftly's own page, and the one that acts on data, because Engage itself keeps the testers. **To add** lists people who have confirmed and aren't on Google Play's list yet: copy their addresses into Play Console, then press Added, which emails each their invitation. **To take off** lists people who left after being added, until you press Taken off. Neither shows when it's empty. **Testers** lists everyone added. The page also says how many sign-ups haven't been confirmed, and can send you each email or delete every tester, which confirms inline.
- `/items/<id>` opens the item inside its product's inbox. The old `/inbox?product=<slug>` goes to that product's inbox. Any other `/inbox`, `/search` and `/releases` go to Home, and `/repositories` goes to the first product with a failing repository, or to Other repositories.
- A route nobody has shows "Not found" as a page title, inside the shell.

### Inbox and item

- **Edge to edge.** The inbox fills the page with no panels (`.cs-main:has(.split, .junk)`). From 768px the list and the open message sit side by side and each scrolls by itself. Below that there's one at a time, and an open message takes the whole screen: its own bar replaces the top bar.
- **The list** is search, with the filter button (kind, starred, archived) inside it, then All, Reply owed with its count, and Junk. Every filter keeps its address. Rows are grouped under Today, Yesterday and Earlier by UK date.
- **A row** (`src/ui/message-row.js`) has who it's from, the time with a star if it's starred, the subject, and one line of the message. Who is the name they gave, or the address they wrote from, or "No name given". Unread is bold with a small square, and said to screen readers. Reply owed, and Issue report or Feedback, show underneath only when they apply; an email has no label.
- **The message:** the bar has Archive, Star, GitHub issue, Quote, and Delete at the far end as a destructive outline. Each is an icon with its name as its accessible name and tooltip. An unavailable action is disabled in place, with the reason beside it. Delete confirms inline. On a phone the bar is Back, Archive, Star and More, a sheet of the rest and the product's admin links.
- Under the bar: the subject as the title, who sent it and when, then the message as plain text on the page, in a column of at most 72 characters. Later messages follow with a rule between them, and yours are on an `--accent` tint. Formatted views of inbound HTML stay in a sandboxed frame. The source, app version and other details are one line that opens.
- **The reply box** is always at the bottom. It's one line until it's used, then grows and says who the reply goes to and which address it's from (`replyFrom`, from the server). A half-written reply survives a refresh. With no address to reply to, it says so instead.
- **Product admin:** one outlined button per link template whose field the item holds, each naming what it opens.
- **Junk** is the same rows at `?state=junk`, with a link back, and Not junk and Delete for good on each.
- **Search** is the field at the top of the list, and covers that inbox only. Nothing searches across products.

### Releases

**What's in each environment** is a row per part: Production, Alpha (only if a part has one), Next and Action. Next is the release waiting or going out, then the newest pre-release, then None. Every waiting release has a row, so infrastructure, a part's second release and a repository that matches no part get their own (`environmentRows` in `src/ui/environments.js`). Below 768px each row stacks, with full-width buttons.

**Promote** is here and nowhere else: a Promote link on Home or in Needs you leads to this page. Its button opens a dialog with a section for each place the version can go, Alpha (a closed test) or Production, listing what changes on GitHub, Google Play and the website, and a Release to Alpha or Release to Production button that starts that workflow on the version's tag.

- The wording is in `src/ui/promotions.js` and must match what the product's workflows do.
- The Alpha section says which version testers have, read from Google Play every 15 minutes, and offers a release only when Google could take it: not when testers already have that version, or while Google is reviewing one. When Google Play hasn't been read for an hour, Engage says it can't tell rather than guessing.
- Releasing to Production a version testers haven't had opens a second step with a warning and a box to tick; the server refuses it without that.
- With no pre-release ahead of production, the newest release can still go to Alpha, and Next says which version that is.
- Starting one closes the dialog, and the part's row says it's starting, with no button, until GitHub asks for the approval. The page checks every 3 seconds. After 2 minutes it says GitHub hasn't asked yet and links to the workflow's runs, and after 10 minutes the button returns.
- Once a promotion is waiting or going out, its release takes the button's place. Engage never approves it itself.

**History** is everything decided, newest first, with how it ended and when.

The open release shows its facts, the PRs included and CI status with a link to the run, with Approve in Coraxia (the attention fill, used only here) and Reject (a destructive outline). Below 768px both are docked at the bottom.

**Approving** returns you to the page you left. Before opening Coraxia, Engage remembers that page and the release in the tab (`sessionStorage`). Coraxia always comes back to `/releases/<id>`, which goes straight to the remembered page if it's for that release, is one of Engage's own, and is under 30 minutes old; otherwise it opens the release. It's used once. Engage finishes the approval on that page, in the release's own row: if Coraxia hasn't recorded it after three tries, the row says so, with Check again.

**How a release is going** shows in its row, in place: Confirming, Approved, Deploying, then Live, or Failed with its GitHub run. Infrastructure says Applied and an Alpha says Sent to Google, because Google still reviews it.

- The GitHub run is the evidence. Its result is stored on the release (`outcome`, `ended_at`) once it finishes, by whichever asks first: the page, every five seconds for up to 30 minutes, or the five-minute job, for up to a week. Releases from before this have no outcome and say Approved.
- A live release stays in Needs you and on Home until you leave the page, and isn't counted.
- A failed release needs you, and is counted, until a later one to the same place goes live or you dismiss it. Dismissing only hides it, and is recorded in the audit log.
- Each step is announced once, and focus doesn't move. `src/ui/release-progress.js` holds all of this for every page.

### Settings

`/settings`, opened from the top bar, where the same icon then closes it, back to the page before. The old `/notifications` goes there.

- **This browser** turns notifications on or off here. Only Firefox can get them: Engage sends through its push service and no other. If Firefox is blocking them, the page says how to allow them.
- **What to send** has a tick box for each kind: releases waiting, something going down, new messages, and testers. Each applies to every device, and saves as you tick it.
- **Devices** lists each one with when it was added and last reached, a Test button and Remove. A removed device gets nothing more. One whose browser has ended its registration removes itself.
- A notification says what happened and to which product, never who or what they wrote. Choosing it opens its page in a new tab, so a half-written reply is never lost.

### Repositories

`/<route>/repositories` shows a product's repositories against the checks Guardian runs, and `/other-repositories` shows those no product owns, with the checks on the organisation, the Cloudflare account and Coraxia. Engage doesn't check or fix anything itself.

- The first line says when Engage last read Guardian's results and which standard they were checked against. It says when that is over 30 minutes old, or when the last read failed and why. Until Guardian is connected, the page says so and nothing else.
- **A panel per repository with something failing or unknown**, failing ones first. Each check has its mark, name and state, then the reason with quoted names as code. Unknown checks follow the failing ones and aren't counted.
- **Every check's buttons open Guardian**, never a file on GitHub. The first is named for the fix: Review and accept, Allow the app, or Open in Guardian when there's no more exact name. The second is Add exception. Opening one saves nothing. Guardian sends each as a path, and Engage drops anything that isn't a path on Guardian's page.
- **Passing every check** is a line per repository, linking to it on GitHub.
- Only Fail needs you: each failing repository is a row in its product's Needs you and under Home's fire heading, and so is each unrecognised app.

## Components and conventions

- **Buttons:** primary, secondary (outline), destructive (a `--danger` outline) and attention (the approve action only). Labels say what happens: "Send reply", "Approve in Coraxia", "Delete for good".
- **Status pill:** a dot and a word, never colour alone. Dot: neutral for Healthy, `--attention` for Degraded, `--danger` for Failing. Not monitored and Unknown are never shown as Healthy.
- **Tables:** a wide table scrolls inside its panel and never scrolls the page sideways. Below 768px a table with more than a name and a number (`stackedTable`) becomes a block per row, each cell under its column's name. Long subjects and names truncate in the cell and keep their actions in view.
- **Sparklines** are a line in the product colour with a fill below, and each has `role="img"` and a label saying what it shows and which way it's going.
- **Empty states** are one sentence and the next action, if there is one. They are never styled as errors.
- **Fire:** the mark, Engage's name on a phone, Home's fire heading, and the attention fill on a product's approve actions. Nothing else.
- **Copy:** second person, plain verbs, sentence case. Errors say what happened and what to do.
- **Live updates:** every minute while the page is visible, at once when you come back to it, and after a decision made in Engage, the open page checks for changes: the navigation counts, Home, a product's header and Overview, its Inbox list, Releases (the lists, and the open release when it was decided elsewhere), Health, Usage and Repositories. A request with no answer after 10 seconds is given up, and a check that fails is tried again 5 seconds later, up to three times, before the next minute's. Only what changed is redrawn. Focus stays on the same control, or the same link in the same panel; a redraw waits while you're typing in a field it would replace, and the open release waits while a note is written or a decision is settling. The open message doesn't refresh, so a reply being written is never disturbed, and nor does a figure's breakdown, which is daily data read from outside Engage on each request. Home and the product header say "Updated" with the time every part of the page last refreshed; views that don't refresh (a breakdown, the junk view, a product's own pages) don't show it.
- **An expired sign-in** (a 401, which Access gives Engage's requests) puts a notice at the top of the content, under the top bar, that stays in view as the page scrolls and is announced once. The counts in the navigation are hidden, and quick retries stop. **Sign in again** reloads the page, or, while something is half-written, opens it in a new tab so nothing is lost. The notice goes with the next answer. Being offline doesn't show it.
- **Motion:** responses to actions only (a short fade when a row leaves a list, the composer expanding). `prefers-reduced-motion` removes it.

## Building it

- The UI is vanilla JavaScript modules in `src/ui/`, built with Vite. The package's `index.css` loads first, then `src/ui/styles.css` for what is Engage's own. No inline `style` attributes: the CSP forbids them.
- Engage keeps only the styles the package doesn't cover, and a rule no page uses is deleted.
- **Tests:** the end-to-end and axe suites cover every page in both themes at phone and desktop widths, as the [coding standards](coding-standards.md#web-app) require.
