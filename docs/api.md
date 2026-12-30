# HTTP API

The browser UI and API are versioned together. This document describes the current supported web contract for operators and contributors. It is not a promise of a stable third-party SDK.

## Authentication and request verification

All knowledge and administrator routes require the signed administrator session cookie. Login, logout, and session discovery are handled without requiring an existing session. Login returns an `HttpOnly`, `SameSite=Strict` cookie. With HTTPS, configure `SECURE_COOKIE=true` so it also has the `Secure` attribute.

Every non-GET API request must include:

```http
X-VaultMind-Request: 1
Content-Type: application/json
```

`X-VaultMind-Request` and the `vaultmind_session` cookie name are compatibility wire identifiers. They do not change the visible product name. When the browser sends an `Origin`, its host must equal the request `Host`. A reverse proxy must therefore preserve the public host and replace untrusted forwarding headers.

| Method and route | Purpose |
|---|---|
| `POST /api/login` | Authenticate `{ "username": "admin", "password": "..." }` |
| `POST /api/logout` | Clear the session cookie |
| `GET /api/session` | Return authentication state, administrator identity, and feature permissions |

Authentication errors use `401`; missing request verification or a rejected origin uses `403`. Login throttling is process-local.

## Knowledge-base selection

`GET /api/knowledge/bases` returns the public registry status:

```json
{
  "revision": "registry-revision",
  "stale": false,
  "defaultKnowledgeBaseId": "research",
  "readyCount": 2,
  "enabledCount": 2,
  "knowledgeBases": [
    {
      "knowledgeBaseId": "research",
      "name": "Research",
      "enabled": true,
      "default": true,
      "revision": "entry-revision",
      "status": "ready",
      "retrieval": { "ready": true, "mode": "keyword", "documentCount": 12 }
    }
  ]
}
```

Every route under `/api/knowledge/` uses one knowledge-base context. Supply `knowledgeBaseId` as a query parameter. JSON creation/save routes may instead include it in the body. If query and body both provide different values, the server returns `KNOWLEDGE_BASE_SELECTION_CONFLICT`. Omitting it selects the current default for compatibility, but clients should always send it explicitly.

Selected-context JSON responses add:

```json
{
  "knowledgeBaseId": "research",
  "knowledgeBaseRevision": "entry-revision",
  "knowledgeBaseName": "Research"
}
```

Task events also contain the ID and revision. Task, conversation, and draft identifiers are scoped to the selected base. Supplying an identifier from another base returns not found.

## Health and retrieval

Health routes do not require authentication:

| Method and route | Purpose |
|---|---|
| `GET /health/live` | Process liveness; returns `200` while the HTTP process responds |
| `GET /health/ready` | Returns `200` when at least one enabled base is ready, otherwise `503` |

Authenticated retrieval routes:

| Method and route | Purpose |
|---|---|
| `GET /api/knowledge/status?knowledgeBaseId=ID` | Selected base, model catalog, retrieval, WebSearch, modes, and active task |
| `GET /api/knowledge/search?knowledgeBaseId=ID&q=TEXT&mode=keyword&limit=30` | Search with `keyword`, `semantic`, or `hybrid` route. Keyword and hybrid results may include `basis: "ocr"` passages with image and note line. Keyword results may set `imagesPending` during indexing. |
| `GET /api/knowledge/search?knowledgeBaseId=ID&q=TEXT&mode=image-clues` | Local OCR candidates for up to 200 characters, with matching fragments, note paths and lines. At most six distinct images. Check `imagesPending` before assuming the list is complete. Returns 409 if image search is disabled. |
| `GET /api/knowledge/image-text?knowledgeBaseId=ID` | Local image index progress and counts, without recognized text |
| `POST /api/knowledge/image-text?knowledgeBaseId=ID` | Administrator action `{"action":"refresh"}`, `enable` or `disable`. Disabling removes this Vault's OCR cache. |
| `GET /api/knowledge/image-source?knowledgeBaseId=ID&note=PATH&line=N&image=PATH&hash=HASH` | Read a cited embedded raster after checking the current allowed note, line and file hash |
| `GET /api/knowledge/file?knowledgeBaseId=ID&path=RELATIVE_PATH` | Read an allowed Vault file |
| `HEAD /api/knowledge/file?...` | Read file metadata without the body |

Search results intentionally omit indexed chunk content, token lists, and vectors. A semantic-only request returns `503 SEMANTIC_SEARCH_UNAVAILABLE` when no active semantic index exists. Hybrid search may explicitly report a lexical fallback.

File paths are Vault-relative and pass the same excluded-path and symbolic-link policy used by indexing. Binary content may be returned as an attachment. Responses use `Cache-Control: no-store`.

## Conversations

| Method and route | Purpose |
|---|---|
| `GET /api/knowledge/conversations?knowledgeBaseId=ID` | List conversations for the selected base |
| `GET /api/knowledge/conversations/CONVERSATION_ID?knowledgeBaseId=ID` | Read one conversation with messages |
| `DELETE /api/knowledge/conversations/CONVERSATION_ID?knowledgeBaseId=ID` | Delete one idle conversation |
| `DELETE /api/knowledge/conversations?knowledgeBaseId=ID&kind=qa` | Clear idle conversations, optionally filtered by kind |

A conversation with an active task cannot be deleted. Q&A conversation settings are fixed to model binding, requested effort, and WebSearch binding. To change them, start a new conversation by omitting `conversationId`. There is no Pi fork API in the current knowledge workflow.

## Tasks and SSE

Create a task with `POST /api/knowledge/tasks`. Example:

```json
{
  "knowledgeBaseId": "research",
  "kind": "qa",
  "prompt": "Summarize the supported evidence.",
  "taskMode": "normal",
  "model": "main",
  "effort": "medium",
  "modelCatalogRevision": "catalog-revision",
  "webSearch": false,
  "attachments": []
}
```

Supported `kind` values are `qa`, `diary`, `plan`, `scratch`, and `video`. `taskMode` is `normal` or, for Q&A when enabled, `deep`. Diary and plan requests may add a date. Attachments use `{name,type,data}` where `data` is the base64 payload without a data-URL prefix. Q&A and note modes accept text, with image/PDF support restricted by the selected model; Qwen 3.8 Max retains the original image/PDF capability. Note attachments are persisted only with the confirmed draft. Server-configured count and byte limits always apply.

Creation returns `201` with a task ID, conversation ID, status, task mode, and knowledge-base identity. Task options and model bindings are fixed on the server. Generation without a model returns `503 LLM_NOT_CONFIGURED`. Keyword search and file inventories remain available.

To request an explicit metadata listing, send `{"kind":"qa","prompt":"列出上周修改的笔记","requireInventory":true}` to `POST /api/knowledge/tasks` with the selected knowledge base. The boolean guard rejects unrecognized or incompatible requests with `400 KNOWLEDGE_INVENTORY_ERROR` before dispatch, even when a provider is available. The response includes an `inventoryId` for accepted listings. Inventory results are retained in local conversation history. Modification time describes a file change and does not establish completion.

The manual review UI reuses the authenticated keyword search, source resolution and file routes. It holds excerpts, annotations and selected previous tasks in page memory and creates Markdown in the client. It does not submit a draft, make a model request or save the review to a server. See the [review workflow](review-workflow.md).

| Method and route | Purpose |
|---|---|
| `GET /api/knowledge/tasks/TASK_ID?knowledgeBaseId=ID` | Read current task state |
| `GET /api/knowledge/tasks/TASK_ID/events?knowledgeBaseId=ID` | Subscribe to SSE events |
| `POST /api/knowledge/tasks/TASK_ID/cancel?knowledgeBaseId=ID` | Request cancellation |

SSE frames contain monotonically increasing numeric IDs. `Last-Event-ID` resumes buffered events. The server sends heartbeat comments; clients close the stream after terminal `done`. Current event names include:

- `state`, `session`, and `activity` for observable execution state;
- `thinking` and `diagnostic` for bounded, user-visible status, not hidden chain of thought;
- `text` for incremental answer content;
- `warning` for retry or configuration information; usage is included in `done` when available;
- `draft_ready` for a generated note draft;
- `task_error` followed by terminal `done` on failure;
- `done` with `completed`, `failed`, `cancelled`, or `timed_out` status.

## Note and diary templates

All writing routes require an authenticated workspace session. Pass `knowledgeBaseId` to select the Vault. Paired devices do not use these authenticated HTTP routes. Their separate encrypted channel at `/link/channel` defaults to search. An explicit writing and media grant enables templates, draft preview, confirmed saves and recording uploads for the current Vault. AI is a separate grant. Video notes require both grants and an eligible model. A permission change invalidates the previous grant's transfer and draft handles. See [device permissions](device-link.md).

| Request | Result |
| --- | --- |
| `GET /api/knowledge/writing-templates?kind=diary&date=2026-04-05` | `templates`, `defaultId`, normalized `date` and whether a diary `exists` |
| `GET /api/knowledge/writing-templates?kind=scratch` | Personal and built-in note outlines, without file contents |
| `POST /api/knowledge/writing-drafts` | Fill a private Markdown draft from the input and selected template without a model |
| `POST /api/knowledge/drafts/DRAFT_ID/refresh-diary` | Refresh the protected original for an existing append draft. Keep unsaved edits in the editor and confirm separately. |

Both direct drafts and `POST /api/knowledge/tasks` support `kind` (`diary` or `scratch`), `prompt`, optional `attachments` and `templateId`. Include `date` for a diary. Choose an ID returned for that Vault and mode or omit it for the default. A transient template uses `"templateId":"local"` and `"localTemplate":{"name":"Lab.md","content":"## Observations\n\n{{content}}"}`. Only submit a local file the user chose. The server resolves Vault templates from its own catalog. A stale selection returns `409 TEMPLATE_UNAVAILABLE`.

The catalog accepts UTF-8 Markdown templates up to 64 KiB. `DIARY_TEMPLATE` and `SCRATCH_TEMPLATE` can set preferred Vault-relative files. The built-in defaults are `daily` and `free`. Existing `模板 1.md` files in the corresponding record folder take priority over the built-ins. A `模板/` subfolder, `模板/日记/`, `模板/笔记/`, `Templates/日记/` and `Templates/笔记/` also work. Date placeholders include `{{date}}` and `YYYY-MM-DD`. Direct edits fill `{{content}}` or place the input after the first section heading. Scratch templates can use `{{title}}`.

## Draft confirmation

| Method and route | Purpose |
|---|---|
| `GET /api/knowledge/drafts/DRAFT_ID?knowledgeBaseId=ID` | Read the editable private draft |
| `POST /api/knowledge/drafts/DRAFT_ID/save` | Confirm and save changes to the selected Vault |
| `DELETE /api/knowledge/drafts/DRAFT_ID?knowledgeBaseId=ID` | Discard a draft |

The save JSON body carries `knowledgeBaseId`, edited Markdown `content`, and an optional scratch/video `title`. The server does not trust the client path blindly. It rechecks ownership, expiry, destination policy, symbolic links, target hash, attachment names, and concurrent changes.

When `writeMode` is `append`, show the protected prefix of `content` as read-only and edit `content.slice(appendOffset)` (JavaScript UTF-16 offsets). Send only `appendContent` for this save. Older clients may submit `content` including the exact unchanged prefix. The server verifies the original against the file again before the final rename. Existing UTF-8 diaries up to 8 MiB are supported. Duplicate date filenames or changed files require review. A changed original produces `409 DRAFT_CONFLICT`. Refresh the private preview and ask for confirmation again.

A successful save returns the relative path plus any warnings. `AUDIT_WRITE_FAILED` can be returned as a post-commit warning when the note write succeeded but the audit append failed. Clients must not blindly repeat that save.

## Administrator knowledge-base registry

`GET /api/admin/knowledge-bases` requires the administrator session and returns public state plus allowed mount IDs/labels, relative paths, path availability, and bounded runtime status. It never returns host mount paths.

`PUT /api/admin/knowledge-bases` requires request verification and password reauthentication:

```json
{
  "adminPassword": "current-password",
  "expectedRevision": "registry-revision",
  "knowledgeBases": [
    {
      "knowledgeBaseId": "research",
      "name": "Research",
      "mountId": "vaults-1",
      "relativePath": "Research",
      "enabled": true,
      "default": true
    }
  ]
}
```

IDs are lowercase stable identifiers, and every managed path must be an actual Obsidian Vault root with a non-symlink `.obsidian` directory. The private binding ledger permanently binds each ID to the first canonical Vault path, including after deletion and restart. Re-adding the same Vault with its original ID is allowed; assigning that ID to another Vault returns `409 KNOWLEDGE_BASE_ID_REBIND_FORBIDDEN`, so use a new ID instead. Exactly one enabled base must be the default and at least one must remain enabled. A stale revision returns `409 KNOWLEDGE_BASE_REVISION_CONFLICT`. Updates affecting an active or still-admitting task return `409 KNOWLEDGE_BASE_BUSY`. Path, layout, and overlap failures return specific bounded codes and never echo a private absolute path.

## Administrator Provider configuration

The browser administrator page treats the server response as the schema source. Clients should GET before editing and preserve fields they do not change.

| Method and route | Purpose |
|---|---|
| `GET /api/admin/provider-config?knowledgeBaseId=ID` | Simplified registered model/WebSearch configuration plus selected-base embedding status |
| `POST /api/admin/provider-config/validate?knowledgeBaseId=ID` | Reauthenticate and validate a candidate without committing it |
| `PUT /api/admin/provider-config?knowledgeBaseId=ID` | Commit a validated one-time receipt, or a branding-only change |
| `GET /api/admin/runtime-config?knowledgeBaseId=ID` | Full managed configuration and selected-base embedding status |
| `PUT /api/admin/runtime-config?knowledgeBaseId=ID` | Revision-checked managed configuration update |
| `POST /api/admin/embedding-rebuild?knowledgeBaseId=ID` | `validate-and-build` or `cancel` for the selected base |

All mutations require `adminPassword` and `expectedRevision` where the returned schema provides a revision. A Provider candidate is checked before commit. The simplified validation flow issues a short-lived, one-use server-side receipt so secrets do not need to remain in browser storage. Receipts do not survive a process restart and cannot be replayed against a new revision.

Secret fields use explicit `replace`, `keep`, or `clear` actions. Responses expose only fields such as `apiKeyConfigured` or `configured`. A destination/protocol change requires replacing or clearing the credential instead of silently carrying it to another endpoint.

Embedding `validate-and-build` may probe the configured service, detect dimensions, and send all indexable text in the selected base. It returns `202` after the rebuild starts. The prior active index keeps serving until a candidate finishes and is atomically activated. Cancellation leaves the active index unchanged.

## Error contract

JSON failures use:

```json
{
  "error": "BOUNDED_MACHINE_CODE",
  "message": "Human-readable explanation"
}
```

Expected status families are `400` invalid input, `401` missing/failed authentication, `403` request/origin rejection, `404` unknown scoped resource, `409` revision or active-state conflict, `413` size limit, `422` Provider validation failure, and `503` unavailable dependency or knowledge base. Unexpected internal exceptions are replaced with a generic message. Provider response bodies, credentials, absolute Vault paths, and raw note text must not be copied into API errors or logs.

## Speech and video

`POST /api/knowledge/transcribe` accepts the original audio payload; `POST /api/knowledge/video-uploads` stages a video outside the Vault; `DELETE /api/knowledge/video-uploads/ID` removes a staged upload. Use the browser request shape as the current contract. A video task references an upload or accepted source URL and produces a normal confirmable draft. Qwen 3.8 Max is required by the original visual workflow. These routes use the same selected-knowledge-base and authentication boundary.
