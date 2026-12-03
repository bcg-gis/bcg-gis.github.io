# BCG GIS — Impeccable Design System (`DESIGN.md`)

> Precision Enterprise GIS & Field Operations Interface Standard

## 1. Design Philosophy
- **Map-First Clarity:** The satellite/vector map is the primary canvas. UI chrome must be calm, legible, and subordinate to spatial data.
- **Zero Visual Clutter (Anti-Slop):** No decorative neon glows, no competing gradients, no bounce animations, and no nested boxes-inside-boxes.
- **Operational Ergonomics:** Field engineers use the app outdoors on phones/tablets; office admins monitor live telemetry on desktop. Every target must be crisp, predictable, and fast.

## 2. Color Tokens (Tinted Neutrals — Never Pure Gray)
### Dark Obsidian (Default)
- `--imp-bg`: `#090e18` (deep slate-obsidian base)
- `--imp-surface-1`: `rgba(12, 18, 31, 0.90)` (top bars, drawers, sidebars)
- `--imp-surface-2`: `#121a2c` (cards, modals, elevated panels)
- `--imp-surface-3`: `#19243b` (interactive hover, inputs, subtle pills)
- `--imp-border`: `rgba(226, 232, 240, 0.09)` (hairline structural divider)
- `--imp-border-strong`: `rgba(226, 232, 240, 0.17)` (input & active control border)
- `--imp-ink-1`: `#f1f5f9` (primary text)
- `--imp-ink-2`: `#94a3b8` (secondary metadata)
- `--imp-ink-3`: `#64748b` (timestamps, subtle hints)

### Semantic Accents (Functional Only)
- **Primary / Active:** `#2563eb` (hover `#1d4ed8`)
- **Survey / Nöqtə Təyini:** `#0e7490` / `#22d3ee`
- **Fault / Critical:** `#dc2626` / `#f87171`
- **Pending / Warning:** `#d97706` / `#fbbf24`
- **Verified / Done:** `#16a34a` / `#4ade80`

### Daylight / Sun Mode (`body.saha-sun-mode`)
- High-contrast paper surfaces (`#ffffff`, `#f8fafc`), deep slate ink (`#0f172a`), and crisp `#cbd5e1` hairlines for outdoor legibility.

## 3. Typography & Rhythm
- **Tabular Numerics:** All coordinates, lengths (`m`), areas (`m²`), badge counts, and material quantities MUST use `font-variant-numeric: tabular-nums`.
- **Spacing Scale:** `4px / 6px / 8px / 12px / 16px`.
- **Border Radii:** `6px` small controls & chips, `8px` inputs/rows/cards, `12px` modals & floating containers.
- **Anti-Nested-Card Rule:** Never stack bordered cards inside bordered cards; use hairline dividers (`1px solid var(--imp-border)`) and left `3px` semantic accent bars instead.

## 4. Motion & Focus
- **Easing:** `cubic-bezier(0.2, 0, 0, 1)` at `140ms` (no bounce/spring gimmicks).
- **Focus:** Accessible `2px` ring on `:focus-visible` only.
- **Reduced Motion:** Honor `@media (prefers-reduced-motion: reduce)`.
