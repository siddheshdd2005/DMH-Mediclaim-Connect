# DMH WhatsApp Communication Bridge

WhatsApp and the staff dashboard are live on the VPS. Outlook is disconnected and can be linked again from System Settings.

## Live architecture

```mermaid
flowchart LR
    Patient["Patient on WhatsApp"] <--> Meta["Meta Cloud API"]
    Meta -->|Webhooks| HTTPS["Nginx · HTTPS"]
    Staff["Staff dashboard"] <-->|API and live updates| HTTPS
    HTTPS <--> Bridge["One Express process on the VPS"]
    Bridge -->|Replies and media requests| Meta
    Bridge <--> DB[("SQLite · inbox, replies, history")]
    Bridge <--> Media[("Private media archive")]
    Bridge --- Config["JSON settings"]
    Bridge -.->|Integration on hold| Outlook["Microsoft Graph and Outlook"]
```

## Incoming WhatsApp messages

```mermaid
flowchart TD
    Meta["Meta sends a signed webhook"] --> Check["Verify signature and receiving number"]
    Check --> Inbox{"Save the batch in SQLite"}
    Inbox -->|Saved or already recorded| Ack["Return HTTP 200"]
    Inbox -->|Busy or write failed| Retry["Return HTTP 503 so Meta can retry"]
    Ack --> Workers["Up to 4 workers · oldest pending message per sender"]
    Restart["Process restarts"] --> Workers
    Workers --> File{"Has an attachment?"}
    File -->|Yes| Stream["Stream to disk · up to 2 downloads at once"]
    Stream -->|Temporary failure| Delay["Retry after 2, 10, then 30 seconds"]
    Delay --> Stream
    Stream -->|Saved or retries exhausted| Commit["Batch the final SQLite writes"]
    File -->|No| Commit
    Commit -->|Write failed| Workers
    Commit -->|Committed| Done["Message and conversation saved · inbox item complete"]
    Done --> UI["Push a live update to the dashboard"]
```

SQLite deduplicates by **Phone Number ID + WhatsApp message ID**. Failed attachments leave the message and caption in the dashboard. The server accepts up to **24 concurrent webhook requests** and honors valid provider retry hints.

## Staff replies

```mermaid
flowchart TD
    Staff["Staff hits Send"] --> Draft["Save reply ID and draft in SQLite"]
    Draft --> Send["Send through WhatsApp · up to 4 in flight"]
    Send -->|Confirmed| Chat["Save the sent reply and show it in the conversation"]
    Send -->|Rate limited| Retry["Retry once if Meta allows a short delay"]
    Retry -->|Confirmed| Chat
    Retry -->|Still rejected| Rejected["Show error · staff can retry"]
    Retry -->|Outcome uncertain| Review
    Send -->|Rejected| Rejected
    Send -->|Timeout or interrupted send| Review["Keep draft · check WhatsApp before resending"]
    Same["Same reply ID retried"] --> Saved{"Previously confirmed?"}
    Saved -->|Yes| Chat
    Saved -->|Outcome uncertain| Review
```

## Storage and recovery

```mermaid
flowchart LR
    Commit["SQLite commits in batches"] --> Data["Message history and queue state"]
    Data --> Cache["In-memory dashboard history"]
    Cache --> SSE["Server-sent events"]
    SSE --> Browser["Staff browser"]
    Browser -->|Reconnect| Reload["Reload dashboard history"]
    Cache --> Reload
    Reload --> Browser
    Data --> Export["Consistent SQLite export"]
    Media["Media files"] --> Backup["Keep database, settings, and files together in backups"]
    Export --> Backup
    Settings["JSON settings"] --> Backup
```

- SQLite uses WAL with full disk sync. The bridge streams media and saves settings separately from clinical history.
- Staff permissions protect dashboard data and media. Admin diagnostics show the pending inbox count, oldest pending message, and uncertain reply count.

## Outlook when reconnected

```mermaid
flowchart LR
    WA["Patient WhatsApp message"] --> Mail["Plain-text email in the active Outlook thread"]
    Staff["Staff replies or emails the number in the subject"] --> Filter["Skip patient echoes and duplicate Outlook items"]
    Filter --> Send["Send to WhatsApp"]
    Send -->|Staff started a new email and send succeeded| New["Use the new Outlook thread for later patient messages"]
```

## Verification and limits

| Check | Result |
| --- | --- |
| Isolated VPS burst on one CPU with a 192 MiB Node heap cap | 600 text messages drained in **1.7 s**, down from **7.8 s** before batching |
| Webhook acknowledgement and memory | **69 ms p95** · **77 MiB** resident memory before the burst and **81 MiB** after |
| Recovery and dashboard tests | Replay after restart, duplicate suppression, busy database, media retry, reply retry, and dashboard reconnect passed |
| Production checks | Dashboard, API, SQLite integrity, and Meta webhook challenge passed. Delivery tests used synthetic messages. |

Run `node scripts/verify_message_reliability.mjs` to reproduce the isolated tests.

```mermaid
flowchart LR
    Today["Today · one process, local disk, full-history dashboard"] --> Watch["Monitor queue age, RAM, and disk"]
    Watch -->|If history grows| Page["Page dashboard history"]
    Watch -->|If one host reaches capacity| Scale["Share database, media, and event state before adding replicas"]
```

Recovery from disk loss requires backups.

## Employee logins and reply attribution

SQLite enforces unique employee IDs, including IDs reserved by removed accounts. The server checks permissions for every registry action. A Mediclaim Administrator manages Staff accounts. A Super Administrator can also manage Mediclaim Administrator accounts. The existing Super Administrator uses their saved login and can access the registry through **System Settings → Staff Registry**. A Mediclaim Administrator opens **Staff Registry** from the sidebar.

The first production startup clears the old configuration list and retires employee logins that lack a DMH employee ID. It preserves existing Super Administrator logins and patient history. Prior messages retain whatever sender information was recorded at the time. Synthetic messaging and data reset appear only in the local preview. Operational logs, connection checks, and integration settings remain available in production.

**Attachment printing.** The Print action opens a tab containing only the selected received attachment. The tab uses the same authenticated media access as View and Download. It prepares the pages and opens Chrome’s default print preview. PDF, image, TXT, and CSV printing use the application and browser. Office documents use LibreOffice to convert the file in a temporary directory before printing. [Chrome print dialog API](https://developer.mozilla.org/en-US/docs/Web/API/Window/print) · [LibreOffice conversion options](https://help.libreoffice.org/latest/en-GB/text/shared/guide/start_parameters.html)

**Deployment.** Run `npm ci` and `npm run build`, and include the full `dist` directory, including the print worker and fonts. Keep the existing SQLite database and media archive in place. On the Ubuntu VPS, build the Office converter with `docker build -t dmh-document-print -f scripts/document-print.Dockerfile scripts`. Save its immutable image ID from `docker image inspect dmh-document-print --format '{{.Id}}'` in `.dmh-deploy/document-print.image`. The bridge service account uses the existing Docker daemon. Each conversion runs with no network, a read-only container filesystem, bounded resources, and access to one attachment in a private temporary directory. [Docker run options](https://docs.docker.com/reference/cli/docker/container/run/)

Run `node scripts/verify_staff_accounts.mjs` and `node scripts/verify_message_reliability.mjs` with isolated fixtures. The staff test exercises Office conversion when the converter is installed. It can also run Chrome checks against the built dashboard when `DMH_PLAYWRIGHT_MODULE` points to a Playwright installation and `DMH_CHROME_BINARY` points to Chrome. Set `DMH_NATIVE_PRINT=1` to verify that Chrome opens its own preview.

```mermaid
flowchart LR
    A[Super Administrator] -->|Manage| S[Staff logins]
    A -->|Manage| M[Mediclaim Administrator logins]
    M -->|Manage| S
    S -->|Send from signed-in account| R[Reply stores sender name, account ID, and DMH employee ID]
    M -->|Send from signed-in account| R
    A -->|Send from signed-in account| R
    A --> X[Remove eligible login and end access]
    M --> X
    R --> H[Attribution stays in conversation history]
```
