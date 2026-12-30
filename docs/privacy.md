# Privacy

Rules for handling personal data in this project. The record of what is
processed, and by whom, is in [data protection](data-protection.md).

- **Collect the minimum.** Every piece of personal data has a stated
  purpose in the record of processing before it's collected.
- **No personal data in logs**, URLs or query strings, analytics events,
  error reports, test fixtures or the repository.
- **No email addresses published** in the repository, the site or DNS
  records. Scrapers harvest them.
- **No provider or supplier names, and no detailed architecture, in
  user-facing copy.** Name what a feature does, not what it runs on.
- **One person's raw data is never exposed to another.** Features that
  combine data across people use anonymised aggregates only.
- **Test setup never reaches real external services.** Local secrets files
  can hold real keys, so bulk test setup uses fakes or test modes.
- **Telemetry is aggregate and minimal.** Prefer approaches that need no
  consent banner because they collect nothing personal.
- **A new processor** (any third party that receives personal data) is
  added to the record of processing and the threat model in the same PR.

## Operational telemetry

What the project's own code may write to logs and metrics. They exist to run
the service and keep it secure, and the lawful basis is Legitimate interests,
backed by keeping them minimal. A product can tighten these rules, never
loosen them.

- **Allowed:** the request's ray id, method, route template (`/:id/edit`,
  never the raw path), status, duration, release version and environment;
  the country, and nothing finer; for an error, its error class and stack;
  whether the request came from a signed-in account, one that exists to run
  the service, or neither, but never which account.
- **Never logged:** request or response bodies; credentials, tokens and
  cookies, including `Authorization` and `Cookie` headers; email addresses
  and names; IP addresses; raw paths and query strings; user ids or any
  other identifier for a person; error messages, unless the message is a
  fixed string the code wrote; and anything the product treats as sensitive.
- **The host's request logs:** the hosting platform keeps its own record of
  each request, including the full URL, within the same short window. That
  is part of hosting the service rather than something the code writes, so
  the rules above don't cover it; it is why a URL never carries a secret.
- **Retention:** per-request logs stay within the platform's own short
  window. Anything kept longer is aggregate only: counts and rates, never a
  row per request or per person.
- **Enforced in code:** logs go through the logging module's allowlist, which
  drops any field not on it, and a test fails if a sensitive key reaches the
  log. To find one person's error, give them the error's reference id rather
  than logging who they are.

## In Engage

- **Notifications carry no content.** One says what happened, the product, a
  version where there is one, and the page to open. Nothing a person wrote,
  and nothing that identifies them, goes in it (ADR-0005 (in the vault)).
  Each is encrypted so that only the browser it's for can read it, or goes
  straight to the owner's phone over its own connection, and Engage's own
  record of it is deleted after 30 days.
- **GitHub issues are written by hand.** A draft never pre-fills contact
  details, names or product-specific context, and the owner edits and
  redacts it before it's created, because product repositories are public.
- **Testimonials need recorded consent**, are trimmed only, never reworded,
  and can be withdrawn at any time. The published feed carries no
  identifiers.
- **Inbound email HTML is never rendered in the admin shell.** It's shown
  only on request, in a sandbox that runs no script and loads nothing
  (ADR-0007 (in the vault)).
- **A tester's links carry their token after the `#`**, on a page of the
  product's own site, so it never reaches a server's request logs. The page
  posts it when they press a button, because mail scanners open links.
- **Leaving deletes a tester's sign-up.** If they had been added to the
  store's list, only their Google address stays, until the owner has taken
  it off that list. The audit log keeps only that it
  happened and the sign-up's id. Any other sign-up for the same Google
  account that was sent to a different address and never confirmed goes
  after 7 days.
- **Signing up never says who is a tester.** The answer and the email are
  the same either way.
- **Each tester gets their own email about a new version**, so nobody sees
  anyone else's address, and at most one for each version. It goes once
  Google Play has the version in the closed test, and only if they would
  notice a change.
- **The events feed names nobody.** `/v1/events` tells a watcher what has
  changed: a type, product, version, time, short code and link. Events are
  deleted after 30 days.
- **Deleting an item deletes everything about it**: the thread,
  attachments and any testimonials. The audit log keeps only that a
  deletion happened and the item's id.
