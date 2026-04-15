# Bead Studio

Monorepo for a production-focused bead pattern workflow: project creation, brand-based quantization, pattern editing, inventory tracking, and portable pattern exchange.

## Layout

- `apps/web`: Next.js application for the main product UI, local persistence, editor, import/export, and backup tools
- `services/compute`: Python FastAPI service for heavier compute pipelines and future server-side generation work
- `packages/shared`: shared types and utilities for cross-service reuse
- `infra`: local and deployment assets
- `docs`: product and technical notes

## Quick Start

From the repo root:

1. `npm install`
2. `npm run dev`

Or run the web app directly:

1. `cd apps/web`
2. `npm install`
3. `npm run dev`

## Current Product Scope

The current web app is centered around a full local workflow for bead pattern work:

- Create and manage projects
- Import a source image, quantize it to a selected brand/color set, and save the generated pattern
- Open the saved pattern in an editor for manual adjustments
- Track inventory with low-stock reminders
- Export patterns for sharing, printing, and later re-import
- Perform full local backup/restore for advanced cases

All application data is currently stored locally in the browser via Dexie/IndexedDB. This keeps iteration fast and makes the app usable without a backend dependency for day-to-day editing.

## Implemented Features

### Projects

- Project list with status filtering
- Create project flow with Chinese UI copy aligned for daily use
- Project detail page for the latest saved pattern
- Per-project status management and quick actions
- Pattern generation flow based on imported source images

### Pattern Generation and Detail View

- Import image, crop, and generate bead charts
- Brand-aware quantization pipeline
- Support for brand/color-set selections
- Saved pattern metadata, counts, and color legends
- Project detail preview with export entry points and advanced export settings

### Pattern Editor

- Canvas-based editor for saved patterns
- Brush, eraser, region erase, region replace, eyedropper, and pan tools
- Palette search by color code
- Full-pattern replace by source and target code
- Zoom and viewport controls
- Live usage counts
- Local edit persistence back into saved pattern data

### Inventory

- Inventory list with quantity editing
- Add and remove inventory items
- Low-stock threshold configuration
- Low-stock highlighting for faster replenishment checks
- Inventory rows linked to color information where available

### Pattern Import / Export

The main exchange flow has been refocused around the pattern itself rather than system-level backup.

- Pattern ZIP export from project detail
- Standalone PNG export
- Standalone PDF export
- Pattern ZIP import and JSON import from the projects page
- PNG/PDF detection with clear read-only messaging

Current ZIP bundle contents:

- `pattern.json`: editable exchange payload
- `preview.png`: high-resolution printable chart image
- `print.pdf`: A4 printable pattern PDF
- `readme.txt`: Chinese import instructions

Current exchange payload design:

- Stable schema/versioned JSON format
- Canonical color IDs for reliable round-trip editing
- Per-pattern color snapshot for cross-environment recovery
- Legend data including preferred brand display and counts
- RLE encoding support for compact storage

### High-Resolution Print Export

The current export pipeline is designed around printable pattern sheets rather than raw preview images.

- High-resolution chart rendering with grid lines
- Four-side coordinates
- In-cell color code labels
- Bottom legend/count strip
- Brand and size information included in the print layout
- PDF pagination for larger charts
- Export downgrade warnings when clarity has to be reduced for very large patterns

### Backup

Advanced backup remains available as a separate tool and is intentionally decoupled from the main pattern exchange flow.

- Full export of projects, patterns, inventory, and saved generation settings
- Full import with merge mode
- Full import with replace mode
- JSON-based recovery workflow for advanced users

## Current UX Direction

Recent work has focused on making the app feel more coherent for actual end users rather than internal tools:

- Navigation is simplified and localized in Chinese
- Page headers are reduced in favor of active navigation state
- Projects and Inventory are visually aligned more consistently
- Export actions are organized around real user outcomes: share, print, and re-import
- Pattern print assets are closer to the conventions used by bead-pattern users

## Technical Notes

### Web Stack

- Next.js 16
- React 19
- TypeScript
- Tailwind CSS 4
- Dexie for IndexedDB persistence
- `jszip` for ZIP bundle generation
- `pdf-lib` for printable PDF output

### Current Persistence Model

- Projects, patterns, inventory, and generation settings are stored locally
- Import/export is used as the portability layer
- Backup page handles full-dataset transfer

### Compute Architecture

- `services/compute` is scaffolded for heavier generation and quantization logic
- The current product already works locally, while the compute service remains the path for scaling heavier processing and shared execution later

## What Is Working Today

The current app already supports an end-to-end local workflow:

1. Create a project
2. Import an image and generate a pattern
3. Save and reopen the pattern
4. Edit colors and regions in the editor
5. Review counts and inventory
6. Export a printable/shareable/editable bundle
7. Re-import the bundle as a new project when needed

## Next Planned Work

The next layer of work is focused on product depth rather than basic scaffolding.

### Pattern and Editor

- More robust large-pattern editing ergonomics
- Better selection tools and batch editing workflows
- Additional replacement and cleanup operations
- Stronger validation around editable pattern payloads

### Export and Printing

- More layout presets for printing
- Better handling for very large charts
- Additional export controls for legend density and page layout
- Further refinement of PDF page slicing and print readability

### Inventory and Workflow Integration

- Tighter linkage between pattern counts and inventory consumption
- Shortage estimation against a selected pattern
- Project-level material planning views

### Product and Data

- More polished backup and restore safeguards
- Stronger schema compatibility handling for imported pattern files
- Potential account/cloud synchronization once the local workflow is fully stable

### Compute Service

- Migration of heavier image/palette work into `services/compute`
- Better reproducibility for generation pipelines
- Clear separation between UI storage and compute execution

## Current State

- The web app is beyond scaffold stage and now covers the main local workflow
- Pattern exchange has been upgraded into a proper user-facing feature
- Print-oriented export quality has been significantly improved
- Backup remains available as an advanced tool rather than the primary sharing path
- Compute service and shared packages remain in place for the next phase of architecture work
