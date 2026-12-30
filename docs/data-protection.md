# Data protection: record of processing

What personal data Engage processes, why, where it goes and how long it's
kept. Keep this current: a change that collects new data or adds a processor
updates it in the same PR.

## Processors

| Processor | What it receives | Purpose | Location |
|---|---|---|---|
| Cloudflare (Workers, D1, R2, Email Routing, Email Sending, Turnstile, Access) | Everything Engage stores and sends: items, messages, attachments, testimonials, testers, the blocklist, releases and the audit log; inbound and outbound mail; web submitters' IP addresses and browser signals for Turnstile; the owner's sign-in | Hosting, storage, mail in and out, bot protection, admin sign-in | Cloudflare's global network; D1 and R2 aren't pinned to a jurisdiction |
| GitHub | Only what the owner deliberately puts in an issue after editing and redacting a draft, never contact details; the issue numbers of linked items | Tracking reported problems in each product's repository | United States |
| Proton (only for a product with backup forwarding turned on; none is) | A copy of every inbound email to that product | A backup mailbox while Engage is new | Switzerland |

Discord receives what happened, the product's name and a link, and no
personal data (ADR-0005 (in the vault)), so it
isn't a processor.

Mozilla's push service carries notifications to the owner's Firefox. It sees
which browser a message is for, when it was sent and its size. The message is
encrypted so that only that browser can read it, and it holds no personal
data. Mozilla keeps one that can't be delivered for up to 24 hours. It learns
nothing about anyone but the owner.

Notifications to the owner's phone go over its own connection to Engage, so no
push service is involved.

Engage reads Better Stack (monitor status and open incidents), Cloudflare Web
Analytics (daily visits), Workers
Analytics Engine (daily counts a product's own Worker records, such as
Deaftly's downloads, and each Worker's daily requests, server errors and p95
response time, and the signed-in users' share of them, never who they are), Climbing Logbook's usage endpoint, GitHub Release
download counts and Google Play (which app versions are on its test and
production tracks, with a key that can only read). It sends them no
personal data and stores only statuses, app versions, daily counts per product and today's
count so far, which each hour's reading replaces. The daily counts are
aggregates kept indefinitely, so none of these is a processor for Engage.

Engage also reads Guardian, the Core Suite's watcher, every five minutes over
Cloudflare Access with a service token. It sends Guardian nothing and keeps
the last copy of Guardian's results: repository names, check ids and titles,
statuses, reasons and links, each refresh replacing the last. A reason can name
a GitHub account, such as an organisation member or a key's owner. Guardian is
part of the Core Suite and runs on Cloudflare, so it isn't a separate
processor.
Climbing Logbook's Climbs page in Engage reads that usage endpoint live and
keeps only climb counts by status and discipline, storing nothing.

## Processing activities

| Data | Purpose | Lawful basis | Retention | Who can see it |
|---|---|---|---|---|
| Feedback and issue reports: message, optional contact email and name, page or app section, app version, product-specific context, an opaque account reference | Understanding and fixing problems, and answering the person if they asked | Legitimate interests | 12 months after archiving, or after last activity if never archived (set per product); junk 30 days after it arrived. The account reference is cleared when the product deletes the account | The owner |
| Inbound email: sender address and name, subject, text and HTML bodies, attachments, SPF, DKIM and DMARC results | Answering people who write to a product | Legitimate interests | As above | The owner |
| Replies sent: the recipient's address and the reply text | Answering the person | Legitimate interests | Kept with the item, as above | The owner |
| Testimonials: an excerpt of the person's own words and an attribution in the form they chose (name, initials or anonymous) | Showing what people think on the product's site | Consent, recorded with the submission and withdrawable | Until withdrawn or the item is deleted | Public, on the product's site, without contact details |
| Testers: the address of the Google account they use for Google Play, another contact address if they give one, when they signed up, confirmed, were added and left, and the last version we emailed them about | Running a product's closed test: confirming the sign-up, adding them to the test and telling them about each new version | Consent, given by signing up and confirming, and withdrawn with the leave link in every email | Until they leave or the owner ends the test; 7 days if they never confirm. If they leave after being added, only the Google address stays, until the owner has taken it off the store's list | The owner |
| Web submitters' IP address and browser signals | Bot protection and rate limiting | Legitimate interests | Not stored by Engage; held by Cloudflare only as long as Turnstile and the rate limiter need | Cloudflare |
| Blocked senders: an email address or domain | Keeping repeat spam out of the inbox | Legitimate interests | Kept indefinitely: there is no way to remove an entry yet | The owner |
| Audit log: the owner's email, the action, the target's id and time | Accountability for every change | Legitimate interests | Kept indefinitely; never holds item content, and a deleted item leaves only its id | The owner |
| Product signals: daily totals per product (active users, downloads, website visits) and each monitor's up or down state | Showing how each product is doing | Legitimate interests | Kept indefinitely; totals and states only, with no personal data | The owner |
| Guardian's results: repository and service names, check results, reasons (which can name a GitHub account) and links | Showing which repositories fail Guardian's checks | Legitimate interests | Only the latest copy; each refresh replaces it, and it is never kept as history | The owner |
| Devices: a name such as "Firefox on Linux" or the phone's model, when each was added and last reached, and either the address and keys its browser gave Engage or a hash of the phone's key | Sending the owner's notifications to the browsers and phones they chose | Legitimate interests | Until the owner removes the device, or its browser ends the registration | The owner |
| Notifications: what happened, the product, a version and the page to open | Telling the owner that something needs them | Legitimate interests | 30 days; holds no personal data | The owner |
| Releases: the repository, environment, commit, run, the decision, the owner's email as the decider and an optional note | Gating deploys on the owner's approval | Legitimate interests | Kept indefinitely, like the audit log; holds no personal data about anyone but the owner | The owner |

## Gaps to settle

- **Blocklist entries have no retention.** Entries are personal data when
  they name an address, so they need a review or expiry period.
- **The audit log is kept indefinitely.** It holds only the owner's identity
  and item ids, but an indefinite period still needs a decision.
- **Data location isn't pinned.** D1 and R2 can take a jurisdiction; whether
  to pin them is open.
- **Each product's privacy page** must name Engage's processing before that
  product's forms and mail move to Engage.

## Security measures

See the threat model (in the vault) and [privacy rules](privacy.md).
