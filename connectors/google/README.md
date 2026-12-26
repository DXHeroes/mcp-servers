# Google connector

Independent HTTP service endpoints using the user's access token supplied by a gateway.
Google Tasks uses `/tasks/mcp`, Contacts uses `/contacts/mcp`, and the separate Workspace
directory offer uses `/directory/mcp`. Gmail's send-only offer uses `/gmail/mcp`; the separate read-only offer uses `/gmail-read/mcp`.
Search Console uses `/search-console/mcp`. `/mcp` and stdio are deliberately not exposed for this
multi-service package. Source is MIT; the shared kit retains its license.

## Authentication and setup

Enable the Google Tasks API and/or People API in the operator's Google Cloud project for the
services being offered. Register a Web OAuth
client, configure an External consent audience for personal accounts, and register the exact
gateway callback `https://<gateway-host>/api/oauth/callback`. Configure that client on a
per-user managed preset, request offline access for refresh, and let the gateway store and
renew credentials. The connector does not receive the client secret or refresh token.

The Tasks write scope is `https://www.googleapis.com/auth/tasks`; it covers reads as well.
It is a **sensitive** scope, as confirmed in Google Auth Platform's Data Access page on
2026-11-07; it is not a restricted scope. Complete the applicable sensitive-scope verification
before public rollout. Recheck the classification in the operator's project when configuring
it: Google's [scope documentation](https://developers.google.com/identity/protocols/oauth2/scopes)
identifies the console as the source of sensitive-scope indicators. Tasks alone does not add a
restricted-scope CASA requirement; other grants in the same app need their own assessment.
This package does not claim that registration or verification has been completed.
Google's official Workspace MCP services do not currently offer a Tasks endpoint; this package
implements the Tasks REST API directly, without an integration aggregator.

The runtime requires its service bearer in `Authorization`, explicit `per_user` mode and a
canonical base64url access token in `X-MCP-Upstream-Credential`. It never uses a shared token.
See [runtime authentication](../../docs/runtime.md).

## Tools

`tasks_list_tasklists`, `tasks_get_tasklist`, `tasks_create_tasklist`,
`tasks_rename_tasklist`, `tasks_delete_tasklist`, `tasks_list_tasks`, `tasks_get_task`,
`tasks_create_task`, `tasks_update_task`, `tasks_complete_task`, `tasks_move_task`,
`tasks_delete_task`, `tasks_clear_completed`.

List tools return one page, preserving Google's `nextPageToken`. Pass it back as `pageToken`.
Task lists and tasks use explicit IDs; `@default` can address the default task list.
Task due dates use RFC3339 input but Google stores the date, without time-of-day semantics.
Updates patch supplied fields only. `tasks_clear_completed` hides completed tasks as the
provider's clear endpoint specifies; it does not delete the list. Deletes and clear are marked
destructive. Integrator writes still need the gateway preset's write permission.

Each tool call has one 20-second deadline, including non-cancellable DNS preparation. Provider redirects are refused. Safe reads retry bounded 429/5xx responses; writes retry
only an explicit 429 refusal. A long throttle returns `RATE_LIMITED` and `retryAfterMs` instead
of waiting. A definite HTTP 401 throws the runtime's upstream credential signal. Insufficient
scope (403), network failures and uncertain write outcomes never trigger that signal.

From the workspace root, run `bun run build` and `bun run --filter @dxheroes/mcp-google test`.
The independent image tag is `google-v<package-version>`; publishing uses the repository's
normal signed, native multiarch release workflow. No image is published by local tests.

## Validation status

Automated tests use synthetic provider responses, actual HTTP listeners and official MCP SDK
clients in both protocol eras. Live personal/Workspace accounts, gateway managed-preset setup,
image publication and the end-to-end integrator acceptance remain required before rollout.
Generate an OAuth offer with `node scripts/catalog-manifest.mjs deployment.json`, where the
explicit deployment map contains `{"google-tasks":"https://<connector-host>/tasks/mcp"}`.
The package ID `google` is not a catalog offer alias. Only enable that source after the consuming
gateway supports connector OAuth and managed presets; do not substitute an API-key offer.

API reference: <https://developers.google.com/workspace/tasks/reference/rest>.

## Gmail: Wave 1, send only

The official Gmail MCP server admitted both personal and Workspace test accounts on
2026-11-08, but its 23 advertised tools included no sending operation. That live
inventory satisfies [issue #6](https://github.com/DXHeroes/mcp-servers/issues/6)'s
missing-sending prerequisite. This implementation adds that capability as a separate
`google-gmail-send` catalog offer at `/gmail/mcp`. It is shared connector infrastructure,
with no gateway edition restriction. Existing official read connections remain available.

Enable the Gmail API and use the common per-user Web OAuth setup above. The offer
requests **only** `https://www.googleapis.com/auth/gmail.send`, a **sensitive** scope.
Both tools use that grant:

| Tool | Behavior | Scope / class |
| --- | --- | --- |
| `gmail_send_message` | Send a new message, with To, Cc, Bcc, plain text, HTML and base64 attachments | `gmail.send` / sensitive |
| `gmail_reply_message` | Send into an existing thread using caller-supplied threading headers | `gmail.send` / sensitive |

Both tools change external state and are non-idempotent. The gateway's approval and
integrator write policy still apply. This scope does not itself introduce restricted-scope
CASA requirements. The app still needs applicable sensitive-scope verification for public
rollout; the operator's shared app must separately assess its other grants.
[Google's scope classification](https://developers.google.com/workspace/gmail/api/auth/scopes)
lists `gmail.readonly` and `gmail.compose` as restricted. Mailbox reads are available only through the separate read offer below; draft
management is not implemented. Public release of restricted-scope functionality remains dependent on the requesting app's restricted-scope review and,
where required, security assessment. Internal testing consent does not satisfy that gate.

Address fields use bare ASCII email addresses. Optional `senderDisplayName` is separately
encoded into From using RFC 2047; optional `replyTo` is one bare address. Optional `messageId`
is a stable RFC Message-ID including angle brackets, e.g. `<job.123@example.test>`.
Omitting these fields preserves the previous generated Message-ID and From behavior. A stable
Message-ID supports reconciliation, but Google does not promise send deduplication. Supply `from`
as the authenticated mailbox or an authorized send-as alias; Google enforces sender
permission. At least one of `to`, `cc`, `bcc` must contain a recipient (100 total maximum),
and at least one of `text` or `html` must be supplied. Both bodies produce MIME alternatives.
Up to ten attachments use `filename`, `contentType` and canonical padded `contentBase64`.
The combined UTF-8 body and decoded attachment content is limited to **1 MiB** for this
interactive endpoint. The shared runtime separately caps the entire incoming JSON request
at 2 MiB. Filenames are UTF-8 RFC 2231 parameters; subjects are RFC 2047 encoded words.
Header controls, malformed base64, extra fields and over-limit content are refused before
any send. Attachments are bytes supplied by the caller; the connector reads no local files
or remote attachment URLs.

For a reply supply `threadId` (Gmail's opaque thread ID), `inReplyTo` (the original
**RFC Message-ID header**, including angle brackets), and `references` (the existing chain
followed by that same original Message-ID). These are different identifiers. Set `subject`
to the original thread subject; this endpoint does not fetch, infer or change it. Google
requires matching subjects and compliant References/In-Reply-To headers to thread replies.
Only ordinary dot-atom Message-ID forms are accepted, not quoted local parts. Example:

```json
{"from":"sender@example.test","to":["recipient@example.test"],"subject":"Fixture thread","text":"Synthetic reply","threadId":"abc123","inReplyTo":"<original@example.test>","references":["<original@example.test>"]}
```

The only provider call is `POST /gmail/v1/users/me/messages/send` with base64url MIME
and, for replies, `threadId`. A definite HTTP 401 signals reconnect. HTTP 403 remains a
permission/provider error. Only definite short HTTP 429 refusals are retried; a long throttle
returns `RATE_LIMITED`. Network errors, deadlines, malformed success responses and 5xx can
mean that mail **was already sent**: they return `SEND_OUTCOME_UNKNOWN`. Do not automatically
retry that outcome; reconcile using the mailbox/product before deciding to send again.
The connector cannot perform that readback under `gmail.send`. No automatic resend follows
an uncertain outcome.

Catalog deployment map entry:

```json
{"google-gmail-send":"https://<connector-host>/gmail/mcp"}
```

Gmail tests use synthetic/adapted provider responses, not recordings of a live send.
They cover MIME, validation, threading, retry/error behavior and two isolated credentials
over actual MCP HTTP in both protocol eras. Live send/reply on both account kinds,
gateway approvals, refresh/revocation, preview acceptance, image publication and p95
acceptance remain open. No real email is sent by these tests.

Primary references: [send endpoint](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send),
[MIME message creation](https://developers.google.com/workspace/gmail/api/guides/sending),
[threading requirements](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages#Message).

## Google Contacts and Workspace directory

Contacts is implemented from scratch because the required product route includes
writes. The official People MCP route's read-only coverage does not meet that
requirement. This does not decide the pending official-route verification for
Gmail, Calendar or Drive, and is not a hybrid official/custom Contacts endpoint.

| Offer | Endpoint | Scope | Rollout class / capability |
| --- | --- | --- | --- |
| `google-contacts` | `/contacts/mcp` | `https://www.googleapis.com/auth/contacts` | Sensitive; personal and Workspace contact read/write |
| Read-only alternative, not a separate deployed offer | Same People read APIs | `https://www.googleapis.com/auth/contacts.readonly` | Sensitive; insufficient for this offer's writes |
| `google-directory` | `/directory/mcp` | `https://www.googleapis.com/auth/directory.readonly` | Sensitive (confirmed in Data Access on 2026-11-07); Workspace domain directory only |

The full `contacts` grant already covers reads, so the write offer does not request
the redundant `contacts.readonly` grant. It never adds directory permissions to a
personal Contacts connection. The directory route exposes only `directory_search`,
requests only `directory.readonly`, and does not expose contact mutation tools.
Directory access requires a Workspace account, domain administrator-enabled
external contact/profile sharing and any tenant app approval. Google enforces that
account/domain restriction; this connector does not infer account type from an
opaque access token or label a 403 as an empty directory. These routes do not
request Gmail or Drive restricted scopes. No restricted-scope CASA requirement is
introduced by Contacts itself; other grants on the operator's shared app still
need their own review. Verify current classifications in that app's Google Cloud
Data Access page and finish the applicable consent verification before rollout.

Use the common Web OAuth setup above, an External consent audience for personal
Contacts users, the exact gateway callback, offline consent and gateway-owned
refresh. Register a separate managed preset for each offer, keeping the directory
offer available only for the Workspace use case. No client secret or refresh token
reaches the connector. This package claims neither app registration nor consent
approval. See [scope definitions](https://developers.google.com/identity/protocols/oauth2/scopes#people),
[consent setup](https://developers.google.com/workspace/guides/configure-oauth-consent),
and [domain directory requirements](https://developers.google.com/people/v1/directory).

### Contact tools and data

| Tool | Behavior |
| --- | --- |
| `contacts_search` | Prefix search with cache warmup, up to 30 matches |
| `contacts_get` | Contact-only Person read, including source metadata |
| `contacts_list_groups` | One group page, preserving `nextPageToken` |
| `contacts_create` | Create native People contact data |
| `contacts_update` | Replace supplied field arrays with source-etag protection |
| `contacts_delete` | Permanently delete contact data; marked destructive |
| `contacts_add_to_group` | Add one contact to a user group or supported system group |

`contacts_search` first makes the provider's prescribed empty-query warmup request
under the same user's credential, then performs the real search. Both requests
share one 20-second budget; the warmup result is not returned. This search API has
no page token and returns at most 30 matches; do not infer that it enumerates all
contacts. Group lists default to 100, maximum 1,000. Directory search returns one
page (default 100, maximum 500), preserving `nextPageToken`; keep other query fields
unchanged between pages. All pagination values are opaque query parameters,
never provider URLs. Directory sources are explicit repeated query parameters.

Contact reads request `READ_SOURCE_TYPE_CONTACT`, without merging profile or
directory data. Optional `fields` chooses the returned native Person fields;
`metadata` is always added so callers can obtain the source version. The default
mask is `names,emailAddresses,phoneNumbers,memberships,metadata`. Read-only Person
fields can be requested in reads, but cannot be supplied as writable top-level data.

Create and update accept `person`, an object containing native People API field
arrays. Supported writable fields are `addresses`, `biographies`, `birthdays`,
`calendarUrls`, `clientData`, `emailAddresses`, `events`, `externalIds`, `genders`,
`imClients`, `interests`, `locales`, `locations`, `memberships`, `miscKeywords`,
`names`, `nicknames`, `occupations`, `organizations`, `phoneNumbers`, `relations`,
`sipAddresses`, `urls` and `userDefined`. Field entries are bounded JSON objects;
Google validates field-specific formats and semantics. No arbitrary top-level
Person property is forwarded. The connector caps complete input at 64 KiB and
ten nesting levels, field arrays at 100 entries, and provider-singleton fields
(`names`, `birthdays`, `genders`, `biographies`) at one entry.

Example creation arguments:

```json
{"person":{"names":[{"givenName":"Alex","familyName":"Fixture"}],"emailAddresses":[{"value":"alex@example.test","type":"work"}]}}
```

For updates, first read the same contact and select its `metadata.sources` entry
with `type: "CONTACT"`. Supply that entry's `id` and `etag` as `source`. The connector
puts them in the People update body, derives `updatePersonFields` only from the
supplied arrays, and preserves every omitted field. An empty array explicitly
clears a field; an empty `memberships` update is refused as Google requires a
contact group membership. Example:

```json
{"resourceName":"people/c123","source":{"id":"123","etag":"etag-from-read"},"person":{"names":[{"givenName":"Updated"}],"emailAddresses":[]}}
```

A stale source version remains a provider error: the connector does not fetch a
new etag and overwrite a concurrent change. After a successful update use the new
source etag in its response. Profile resources such as `people/me` cannot be
mutated. Delete has no documented source-etag argument; it deletes contact data,
without deleting associated non-contact profile data. Group member addition checks
`notFoundResourceNames` even at HTTP 200 and returns `CONTACT_NOT_FOUND` instead of
claiming success. Most system groups do not allow additions; `myContacts`, `starred`
and user groups are the supported provider targets.

Mutations sharing the same credential are queued sequentially across instances
inside one connector process. The wait shares the call's deadline/cancellation;
an abandoned queued call never dispatches later. This is not a cross-replica or
cross-token user lock. Google recommends sequential user mutations; source-etag
checks still enforce update conflicts at the provider. Coordinate product writes
accordingly. Reads and other credentials can proceed independently.

The shared Google transport pins the service origin, refuses redirects, caps
responses at 2 MiB and cancels its owned body reader on abort. All requests,
including warmup and mutation queueing, fit the same 20-second logical budget.
Reads retry bounded 429/transient 5xx; writes retry definite 429 only. Permission
errors and stale-version errors do not become reconnect. A definite HTTP 401 uses
the existing upstream credential signal. Error details are fixed and never echo
provider bodies. The managed-preset integrator write policy remains authoritative.

### Contacts validation status

Automated tests use synthetic/adapted People responses, including source-version
conflicts, partial group failures, two accounts and real MCP HTTP in both eras.
They do not replace recordings or real personal/Workspace read/create/update
acceptance. Provider app setup, consent, directory sharing, revoked-token/refresh,
preview acceptance, publication and p95 measurement remain open.

The explicit catalog deployment map can contain the separate offers:

```json
{"google-tasks":"https://<connector-host>/tasks/mcp","google-contacts":"https://<connector-host>/contacts/mcp","google-directory":"https://<connector-host>/directory/mcp"}
```

Primary references: [contact search](https://developers.google.com/people/api/rest/v1/people/searchContacts),
[create](https://developers.google.com/people/api/rest/v1/people/createContact),
[update](https://developers.google.com/people/api/rest/v1/people/updateContact),
[delete](https://developers.google.com/people/api/rest/v1/people/deleteContact),
[group members](https://developers.google.com/people/api/rest/v1/contactGroups.members/modify),
[directory search](https://developers.google.com/people/api/rest/v1/people/searchDirectoryPeople).


## Read-only Gmail contract (0.3.0)

`google-gmail-read` is a separate catalog offer at `/gmail-read/mcp`. Its only scope is
`https://www.googleapis.com/auth/gmail.readonly`; it exposes no send, update, label or draft
operation. This is a restricted scope. The operator owns app verification and any applicable
security assessment before public rollout. Google credentials stay in the gateway and every
request requires the existing service bearer plus explicit `per_user` credential delivery.

Every successful tool result returns `structuredContent.mailbox` as
`{emailAddress, verified: true, source: "users.getProfile"}`. The profile is fetched with the
same delegated token on every logical call, within the same 20-second deadline. It proves
mailbox identity, not authorized send-as aliases. The send-only grant cannot call getProfile
or enumerate settings.sendAs; alias authorization remains Google's send-side check.

| Tool | Arguments | Result fields besides mailbox |
| --- | --- | --- |
| `gmail_list_messages` | `q?` (max 1024 chars), `maxResults?` (1–100, default 50), `pageToken?`, `includeSpamTrash?` (default false) | `messages: [{id, threadId}]`, `resultSizeEstimate?`, `nextPageToken`, `complete` |
| `gmail_find_sent_message` | `messageId` (RFC Message-ID), `maxResults?` (1–100, default 10), `pageToken?` | Same reference page; query is always `in:sent rfc822msgid:<caller-id>` |
| `gmail_get_message` | `id` (Gmail opaque ID), `maxBodyChars?` (1–65536, default 32768), `cursor?` | `message`, `nextCursor`, `complete` |
| `gmail_get_thread` | `id` (Gmail opaque thread ID), `maxResults?` (1–20, default 10), `maxBodyChars?` (per message), `cursor?` | `id`, `historyId?`, `messages`, `totalMessages`, `nextCursor`, `complete` |
| `gmail_get_attachment` | `messageId`, exactly one of `attachmentId` or inline `partId`, `maxBytes?` (1–1048576, default 262144) | Requested IDs, `size`, canonical padded `contentBase64`, `complete: true` |

List/search reads return one provider page. `nextPageToken: null` means no remaining provider
page. A search can return zero, one or multiple candidates; callers must exhaust pagination
before inferring absence or uniqueness. No read automatically replays a send.

Ordinary message reads first request a finite MIME metadata projection using Google's
`fields` parameter, excluding **every body.data field**. Attachment boundaries include
filename and `Content-Disposition: attachment`, including unnamed text attachments and
whole nested attachment containers. Non-text parts are never downloaded by ordinary reads.
Headers and references remain available when an inline attachment is larger than 2 MiB.

For attachment-free, fully expanded MIME structures with at most 1 MiB of declared body
bytes, get_message then retrieves and decodes text/plain and text/html using the declared
charset (UTF-8 by default). No HTML is executed and no URLs are followed. Header values
remain original, including encoded words. Text output has `text`, `textOffset`, `totalChars`
and `complete`; cursors page Unicode code points across decoded parts.

When a message includes attachments, body bytes remain explicit references, including text
siblings: Google's fields selectors apply to arrays as a whole and cannot select one MIME
array element by index. Each deferred text part has `complete:false`, an actionable
`bodyReference` to `gmail_get_attachment`, and an official `providerReference` with method,
Google API path, query and `supportsRange:false`. Attachments expose metadata (partId,
mimeType, filename, size, optional attachmentId) and explicit attachment/provider references.
The existing attachment operation preflights inline metadata and declared size before any
body download. Its decoded size maximum remains 1 MiB and transport response maximum 2 MiB.
A trusted host requiring larger parts must use the providerReference under its own approved
size policy; Gmail's documented message/attachment APIs provide no body range or offset API.
These provider references contain no credential or invented range/cursor parameter.

**Thread behavior:** get_thread always requests `format:minimal` and a small ID/history
projection. Its messages are references with `complete:false` and
`bodyReference:{tool:"gmail_get_message",arguments:{id,maxBodyChars}}`. Follow each reference
to read that message's headers and parts. Thread cursors page only this ID list; they never
repeat an oversized full-thread request. Gmail threads.get has **no provider pageToken**.
For a nonempty thread, complete remains false even on the last ID page, because message
reads are still pending. nextCursor=null means the ID traversal ended, not that content
was read. Consumers must track completion of referenced messages separately.

**Message completion:** message.complete/top-level complete covers decoded text, headers
and attachment references. Attachment-only messages can therefore be complete while their
attachment bytes are still explicitly unread. A deferred text part keeps the message
incomplete, including oversized inline bodies and text stored behind an attachmentId.
message.bodyReference points to the first deferred text read, or to an actual continuation
cursor when decoded text has another page; it never points back to the same ordinary read
without progression. Inspect every part's reference to cover all deferred content.
For reconciliation, the host must explicitly fetch and validate all parts/attachments
required by its decision; it must not infer content completeness from nextCursor alone.

Oversized inline text is returned as metadata plus explicit body/provider references and
complete=false, with no fake retry cursor. If even the bounded MIME/header projection exceeds
the transport's unchanged 2 MiB cap, get_message falls back to a minimal ID projection with
complete=false, `reason:"METADATA_EXCEEDS_RESPONSE_LIMIT"`, and a provider metadata reference.
Unexpected oversize bounded body downloads retain the previously fetched metadata and
references. A failed explicit part read returns RESPONSE_TOO_LARGE or ATTACHMENT_TOO_LARGE;
it never turns into a successful empty body. Extremely large minimal ID projections still
fail at the transport limit. No automatic send retry follows any read result.

List/find validation rejects unrecognizable objects and empty transport responses, including
empty 200/204/205 bodies. Recognizable empty provider lists `{resultSizeEstimate:0}` and
`{messages:[]}` remain supported. In particular, an invalid response cannot establish absence
of a sent message. Invalid provider shapes/encoding/size return INVALID_PROVIDER_RESPONSE;
unsupported declared charsets return UNSUPPORTED_CHARSET. Other fixed codes include
INVALID_ARGUMENTS, UNKNOWN_TOOL, STALE_CURSOR, ATTACHMENT_NOT_FOUND, ATTACHMENT_TOO_LARGE,
RESPONSE_TOO_LARGE, READ_FAILED, PROVIDER_ERROR and RATE_LIMITED (with status/retryAfterMs
when applicable). A definite 401 uses the existing upstream reconnect signal. Error results
never expose token values or provider bodies.

First-party host imports are available from `@dxheroes/mcp-google/gmail-message`:
`buildGmailMessage(input: unknown, reply?: boolean): {raw: string; threadId?: string}`,
`gmailSendSchema`, `gmailReplySchema`, `rfcMessageIdSchema` and type `GmailMessageArgs`.
The helper validates the same strict bounded inputs as the send tools and performs no I/O.
`GoogleGmailReadServer` is also exported from the package root and `./gmail-read`.
The source package stays `private: true`; these workspace exports do not imply npm publication.

Deployment map example:

```json
{"google-gmail-read":"https://<connector-host>/gmail-read/mcp","google-gmail-send":"https://<connector-host>/gmail/mcp"}
```

Release preparation targets `google-v0.4.0` → `ghcr.io/dxheroes/mcp-google:v0.4.0` through the
existing signed native amd64/arm64 image workflow. The opt-in principal contract requires a
separately verified 0.4.0 artifact before it can be relied on; this source preparation does not
publish or install that artifact. The controller owns the tag, publication, immutable image
digest, signature verification and deployed endpoint proof. Local build/tests publish nothing.
Read/send live acceptance, actual alias behavior and the deployed artifact remain unverified;
use an immutable verified image before connecting an action adapter.

Primary references: [profile identity](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile),
[message listing/search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list),
[message structure/thread criteria](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages),
[partial response fields](https://developers.google.com/workspace/gmail/api/guides/performance#partial-response),
[message get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get),
[thread get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/get),
[attachment get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages.attachments/get).

## Sender-bound action adapter

The host-only `./action-adapter` export integrates with an existing durable action broker.
See [installation, authorization and recovery contract](./ACTION-ADAPTER.md).

## Opt-in independently pinned Google mail principal

The HTTP runtime can require Gateway `google-principal/v2` evidence for the paired
`/gmail-read/mcp` and `/gmail/mcp` routes. Configure `MCP_GOOGLE_PRINCIPAL_BINDING`
as strict JSON (or use the existing mutually exclusive `_FILE` configuration source):

```json
{
  "registryFile": "/run/mcp-principals/registry.json",
  "pairId": "technical-mail",
  "readerPath": "/gmail-read/mcp",
  "senderPath": "/gmail/mcp"
}
```

These are deployment placeholders, not enrollment instructions. No generic source
configuration contains a real address, key, account, producer URL or audience URL.
Unknown fields, duplicate/wrong routes, non-Google/non-OAuth routes and invalid JSON
are refused. One fixed pair is selected per runtime. Use a separately configured,
explicitly routed instance and distinct audience URLs for another mailbox/entity;
requests cannot select a pair, change pins or fall back to another credential.

The registry is a UTF-8 JSON regular file, at most 65,536 bytes, with strict shape
`{ "version": 1, "pairs": [...] }` and at most 32 uniquely named pairs. Each pair is
`{ "id": "technical-mail", "reader": <pin>, "sender": <pin> }`. Each strict pin has:

| Field | Contract |
| --- | --- |
| `publicKey`, `keyId` | Independently enrolled canonical base64 Ed25519 SPKI DER and SHA256 DER key ID |
| `issuer` | Exactly `https://accounts.google.com` |
| `producer` | Exact Gateway HTTP(S) origin, without credentials/query/fragment |
| `audience` | Exact connector HTTP(S) URL, with the configured route path, without credentials/query/fragment |
| `credentialId`, `credentialVersion` | Actual credential row and decimal generation string (0 or 1–20 digits, no leading zero) |
| `grantId` | Reconnect grant UUID |
| `subject`, `email` | Independently accepted Google subject and intended verified technical mailbox |
| `purpose` | `gmail_readonly` for reader; `gmail_send` for sender |

Reader and sender must share issuer, subject and email. Their row IDs, grant IDs and
audiences must be distinct; each route retains its own exact generation and purpose.
All pairs are validated, including inactive entries. An empty registry revokes all
bound requests. No incoming evidence, label, Gateway creator, service bearer,
caller JSON, embedded key ID or public key can establish or update a pin.

### Operator protection and updates

Production must run as a **non-root** UID. The file and every ancestor directory
must be root-owned. Directories and the file must not be group/world writable, and
no path component may be a symlink. Effective runtime write access (including ACLs)
is refused as well. Mount the protected directory read-only into the
runtime, without giving the runtime capabilities to change mounts or ownership.
The operator updates the file atomically by replacing it from the host's writable
side of that directory mount; do not use a single-file bind mount that retains the
old inode. The runtime must never own the file or a replaceable parent directory.
These are prerequisites for installation, which this source change does not perform.

Every bound HTTP request opens the path anew with no-follow/nonblocking flags,
checks the regular-file ownership/mode/size, verifies opened descriptor versus path
identity, reads at most 65,537 bytes, validates the whole registry and selects only
the configured pair and route. There is no pin cache, HTTP/model write API or TOFU.
A missing/revoked pair, unreadable/unsafe file or invalid update fails closed. A
request uses its own snapshot; already admitted requests are not cancelled by a
later replacement. Pause new operations and drain in-flight work for coordinated
revocation/rotation. New requests observe atomic updates before credential use.

The existing explicit `MCP_LOCAL_TEST_MODE=true` is exclusively for loopback
fixtures: it permits test-owned files/parents and requires a loopback listener
configuration. Symlink, regular-file, size, descriptor identity and file-write-mode
checks still apply. Never enable it in a deployed bound connector. No automatic
chmod, chown, key creation, enrollment or host installation is performed.

### Credential boundary and compatibility

The actual HTTP callgraph is authentication/host/origin → capacity gate → current
protected pins → credential decoding and v2 verification → body parsing → connector
creation → Google client/provider. The consumer independently implements the frozen
Gateway v2 protocol; it has no signer/private-key API and no private Gateway package
dependency. It verifies Ed25519, the domain-separated exact payload, token SHA256,
all identity/generation/audience pins, verified mailbox, actual narrow scopes,
issued/expiry times and a lifetime of at most 60 seconds. The permitted actual grant
is `openid`, `email` (or Google's userinfo.email spelling), and exactly one Gmail
read-only or send scope. It does not widen scopes or perform OAuth consent.

Both independent verifiers use the fixed exported
`GOOGLE_PRINCIPAL_CLOCK_SKEW_SECONDS = 5` and their own runtime clock. They require
`issuedAt <= now + 5`, `verifiedAt <= issuedAt + 5` and `verifiedAt <= now + 5` together.
The two proof bounds prevent stacked tolerance across replicas. Neither HTTP JSON nor operator
configuration can choose the clock or tolerance. Earliest admission can precede signed issuance
by five seconds on the consumer clock, making the earliest-admission-to-expiry window at most
65 seconds. The signed interval stays at most 60 seconds: `expiresAt > issuedAt`,
`expiresAt - issuedAt <= 60` and `expiresAt > now` remain strict. Exact expiry has no grace.
The producer still caps expiry at the known token expiry; timestamps beyond either proof bound
are refused before connector creation.

A bound route cannot downgrade to v1, shared credentials or service bearer alone.
Failures before connector creation use bounded nonsecret error codes. Verified
claims remain request-local; proof/subject/grant/row are never attached to public
results or logged. Existing v1 metadata allowlists, duplicate headers, deadlines,
body limits, pending limit, service authentication and unbound/non-Google behavior
remain. Reader still performs its same-token `users.getProfile` mailbox check;
sender makes no UserInfo/profile call. Existing sender/alias policy, prepared content
hash, deterministic Message-ID and conservative uncertain reconciliation stay in
the action adapter. Protected ActionBroker ownership and startup host composition
are separate requirements.

An ordinary refresh advances the exact credential version and requires protected
operator reconciliation; reconnect also replaces the grant ID. Registry updates
reject old proof immediately for subsequent requests, even within its remaining
60-second cryptographic lifetime. New proof is accepted only after independently
approved pins match. Source tests use actual frozen-producer vectors, the HTTP
runtime, Google clients and owned loopback providers. They do not establish a new
released artifact, installed mount, real enrollment, Google grant or mail delivery.

## Google Search Console

Enable **Google Search Console API** in the Google Cloud project for your Web OAuth
client. Register the gateway callback and map the `google-search-console` offer to the
deployed `/search-console/mcp` endpoint. Use a per-user OAuth preset and set
**Connector access** to the connector’s service bearer. The gateway requests `openid` to identify
the Google account and `https://www.googleapis.com/auth/webmasters.readonly` for
the six read tools. It requests offline access so it can refresh the user’s token.
Each account needs access to its Search Console properties.
[Google’s property permissions guide](https://support.google.com/webmasters/answer/7687615)

The catalog advertises the read-only Search Console scope. DXH Gateway adds `openid`
during authorization. Configure the connector’s `MCP_ACCESS_TOKEN` (or
`MCP_ACCESS_TOKEN_FILE`) to match the preset’s service bearer. Calls use
`Authorization` for service authentication and a separate per-user Google access token.
Management also requires the gateway’s consent confirmation bound to that token. A
Google token carrying the broader scope alone exposes only reads.
[Runtime authentication](../../docs/runtime.md)

### Tools and property identifiers

Start with `search_console_list_properties`. For an existing property, copy the exact
`siteUrl` from its result, including the prefix and trailing slash where present
(e.g. `sc-domain:example.com` or `https://example.com/blog/`).

| Read tool | Inputs and result |
| --- | --- |
| `search_console_list_properties` | No inputs. Lists properties and the connected account’s permission level for each. |
| `search_console_get_property` | `siteUrl`. Reads the account’s permission level for one property. |
| `search_console_list_sitemaps` | `siteUrl` and optional `sitemapIndex` URL. Lists submissions for the property or children of the specified index. |
| `search_console_get_sitemap` | `siteUrl` and `feedpath` (the absolute sitemap URL). Reads details of one submission. |
| `search_console_query_analytics` | `siteUrl`, `startDate` and `endDate` (inclusive Pacific dates). Returns one page of search performance data. |
| `search_console_inspect_url` | `siteUrl`, an absolute `inspectionUrl` inside that property and optional `languageCode`. Reads Google’s indexed version of that URL. |

For example, to get daily performance use
`{"siteUrl":"sc-domain:example.com","startDate":"2026-10-01","endDate":"2026-10-07","dimensions":["date"]}`.
The analytics query accepts the following optional fields.

- `dimensions` groups rows by unique dimensions, including `date`, `hour`, `query`, `page`, `country`, `device`, `searchAppearance` and `brandedClassification`.
- `type` selects the search type. The connector also accepts Google’s deprecated alias `searchType`. Use `aggregationType` to select aggregation and `dataState` to request `final`, `all` or `hourly_all` data.
- `dimensionFilterGroups` supports AND groups with `filters` by dimension, operator and expression, plus `filterLists` for country or device. Google determines which combinations apply to a report.
- `rowLimit` accepts 1–25,000 rows per call and defaults to 10. Use the zero-based `startRow` for pagination. Google can return an empty report and limits which rows are available. [Search Analytics query](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)

Each call has a 20-second deadline. The connector accepts MCP request bodies up to 2 MiB and
reads up to 2 MiB per successful Google response. An oversized response returns
`RESPONSE_TOO_LARGE` without partial rows. Retry an analytics read with a smaller
`rowLimit` or narrower query. Invalid inputs return `INVALID_ARGUMENTS`. For
`PERMISSION_DENIED`, check the property grant and API enablement. For `RATE_LIMITED`,
observe `retryAfterMs` when supplied and check the applicable site, user or project
quota. [Google’s usage limits](https://developers.google.com/webmaster-tools/limits)

### Enable property and sitemap management

In **My connections**, choose **Enable Search Console management** on the existing
Search Console connection. Select the same Google account and grant
`openid` and `https://www.googleapis.com/auth/webmasters`. Google still enforces
that account’s permissions on each property. The other connections in the profile
keep their own grants.

| Management tool | Inputs and effect |
| --- | --- |
| `search_console_add_property` | `siteUrl`. Adds the property to the connected account. |
| `search_console_delete_property` | `siteUrl`. Removes the property from the connected account. |
| `search_console_submit_sitemap` | `siteUrl` and `feedpath`. Submits the sitemap to Google. |
| `search_console_delete_sitemap` | `siteUrl` and `feedpath`. Removes the sitemap submission from Search Console. |

The gateway checks the Google account identifier on the current credential and the new
grant before accepting management consent. If you cancel, choose another account, or
Google returns insufficient permissions or unverifiable identity, the gateway keeps the
previous credential. An older grant may lack the identity information needed for this
check. Use **Reconnect** with the original account to establish a fresh read-only grant,
then choose **Enable Search Console management**. A successful ordinary **Reconnect**
also returns a management-enabled connection to read-only access.

For a shared per-user connection, the discovery identity sets the tool list available
to other members. To make management tools available to them, that identity must enable
management and record the expanded list. Use **Refresh tool set** if needed. Each
member still needs their own management consent and the relevant tool permissions.

#### Deployment and rollback

1. Deploy the updated Google connector first. Its existing read-only connections
   work without attestation configuration.
2. Configure the Gateway's protected Ed25519 private key in
   `CREDENTIAL_ATTESTATION_KEY` (base64 PKCS8 DER) and its public origin in
   `PUBLIC_URL`. Give the connector operator only the public verification material.
   Keep the connector service bearer configured on both sides.
3. Set `MCP_SEARCH_CONSOLE_TRUST_FILE` to an operator-controlled JSON file mounted
   read-only in the connector, or set `MCP_SEARCH_CONSOLE_TRUST` directly.
   Set `producer` to the Gateway origin, `audience` to the exact configured connector
   URL (including the route), and `serverIds` to the Gateway MCP server IDs permitted
   to deliver management grants to this route. Set `publicKey` to the base64 Ed25519
   SPKI DER public key and `keyId` to the lowercase SHA-256 hex digest of those DER bytes.
   Restart the connector to load the pins.
4. Deploy the updated Gateway, then enable management on the selected connection.
   Before storing the new token the Gateway lists tools with that token and its signed,
   short-lived evidence. A failed check preserves the stored credential.
5. Before rolling back either component, use the updated Gateway's **Reconnect** with
   the original Google account on each management-enabled connection to restore a
   read-only grant. Verify a property read and the absence of management tools for
   each account. Refresh shared discovery tool sets. Only then roll back the Gateway
   and connector. Older Gateways cannot decode management credential metadata.

### Reports available only in Google’s web interface

Sign in to Google Search Console with access to the property and select it before
opening either report. The connector exposes neither report through MCP, including
after management consent.

- **Exact property-wide count for “Discovered – currently not indexed”**. Open **Indexing → Pages** and read the affected page count for that reason. Example URLs can be incomplete. URL Inspection describes one URL at a time and cannot establish the property total. [Page indexing report](https://support.google.com/webmasters/answer/7440203)
- **Crawl stats**. For a root-level property, open **Settings → Crawl stats** to read total crawl requests, total download size and average response time for the displayed period. [Crawl Stats report](https://support.google.com/webmasters/answer/9679690)
