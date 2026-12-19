# ADR 0004: Custom CSS for chat UI, Tailwind only for error pages

## Status

Accepted

## Context

The project started with a full shadcn/ui + Tailwind CSS setup (46 UI
components, 26 Radix packages). However, the actual chat UI uses a custom
Windows 98 / MSN Messenger aesthetic with pixel-perfect styling that doesn't
map well to Tailwind utility classes.

## Decision

Remove all shadcn/ui components and their dependencies. Keep Tailwind CSS
only for the error and 404 pages (which use utility classes). The main chat
UI uses custom CSS in `src/styles.css`.

## Consequences

- **~5,500 lines of dead code removed** (46 unused UI components).
- **71 → 29 declared dependencies** — significant reduction in install time,
  bundle size, and maintenance burden.
- **Custom CSS is maintained** in `src/styles.css` (1,720 lines) — this is
  the single source of styling truth for the chat UI.
- **Tailwind remains available** for any future utility-class needs but is
  not used by the main application components.

## Alternatives Considered

- **Keep shadcn/ui and use it**: Rejected — none of the 46 components were
  imported by any app code. They were scaffolded by the shadcn CLI but never
  used.
- **Fully remove Tailwind**: Rejected — the error/404 pages use Tailwind
  classes and rewriting them in custom CSS would add work without benefit.
