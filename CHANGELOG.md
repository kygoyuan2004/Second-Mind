# Changelog

This project follows [Semantic Versioning](https://semver.org/) after its first
tagged release. Until then, `main` is the source of truth.

## [Unreleased]

### Changed

- First launch can create an independent three-note sample vault in a directory
  the user chooses. The workbench offers a keyword search without model setup.
  Matching note bodies take precedence over headings in keyword excerpts.
- Linux packages identify their desktop entry and use the project icon.
  The Electron save dialog sets the selected file path inside `will-download`,
  including when the user cancels and tries again.

- Learning reviews can use technical and organized notes directly, with their
  stated dates and source citations, without a separate diary or plan entry.
  Resumed conversations receive the same policy; date windows, read-only tools,
  completion distinctions, and retrieval budgets remain in place.

### Added

- Manual reviews with source rechecks, user-selected progress labels, a personal
  Markdown export, a brief without automatic excerpts and a picker for open tasks
  from a previous review. The new `requireInventory` guard prevents explicit
  listing requests from reaching a model.
- A temporary, model-free sample workspace with `npm run demo:review`.
- A bilingual, browser-only review trial, downloadable offline HTML, sample vaults,
  chaptered product recordings and device-aware installer guidance on Pages.
- Provider-neutral OpenAI-compatible and Anthropic chat adapters.
- BM25/CJK retrieval with optional embeddings and RRF hybrid fusion.
- Atomic, incremental index generations with fallback and reconciliation.
- Authenticated Q&A, diary, plan, and evergreen-note workflows over SSE.
- Review-before-write drafts, attachment staging, target-hash conflict checks,
  write allowlists, hidden-path denial, and metadata-only audit events.
- Responsive local-asset web UI, Docker Compose, optional locally built
  Obsidian Headless sidecar, systemd examples, and private/cloud networking
  guidance.
- Unit, integration, retrieval-evaluation, syntax, dependency, and secret-scan
  release gates.
