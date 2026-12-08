---
name: "Eventify — Campus Notice Board"
description: "Strict 60-30-10 campus event discovery design system pairing soft grey-white paper gradients and 160-degree charcoal-black bands with structured off-white cards and highlighter yellow primary CTAs."
---

## Overview

Eventify is a campus-only event discovery and ticketing platform where college students find, register, and pay for hackathons, cultural fests, workshops, sports tournaments, and tech talks across campuses. The visual language follows a strict 60-30-10 system: 60% neutral cool-grey page gradients (`#F4F5F8` to `#E4E7ED`) and 160-degree dark charcoal-black bands (`#0B0D12` to `#1C1F2A`) for top bars, heroes, and footers; 30% structured `#F7F8FA` cards with `1px #D5D9E2` borders and soft shadows (plus `#141720` dark cards on dark bands); and 10% highlighter yellow (`#FFD84D` with `#0B0D12` ink) reserved exclusively for the single primary call-to-action button on each screen. Pure white is avoided throughout.

## Colors

- **60% Neutral (`#F4F5F8` → `#E4E7ED` & `#0B0D12` → `#1C1F2A`):** Soft grey-white gradient for page backgrounds; 160-degree deep black gradient for top bars, heroes, bands, and footers.
- **30% Structure (`#F7F8FA` / `#D5D9E2` & `#141720`):** Crisp off-white cards with `1px #D5D9E2` borders and soft shadows on light backgrounds, and `#141720` dark cards with `#2B3040` borders on dark bands.
- **10% Accent (`#FFD84D`):** Highlighter yellow with `#0B0D12` text, used strictly for the single primary call-to-action button on each screen.
- **Secondary & Links:** Secondary buttons use `#0B0D12` with `#F4F5F8` text or plain `#F7F8FA` outlined styles. Links and active tabs use dark ink with an underline.
- **Semantic (`#0E7A56` / `#BA1A1A`):** Green is used only for verified states and red only for errors, in small badges and alerts.

```yaml
colors:
  primary: "#FFD84D"
  on-primary: "#0B0D12"
  primary-deep: "#0B0D12"
  on-primary-deep: "#F4F5F8"
  primary-mid: "#1C1F2A"
  on-primary-mid: "#F4F5F8"
  primary-tint: "#E4E7ED"
  on-primary-tint: "#0B0D12"
  highlighter: "#FFD84D"
  on-highlighter: "#0B0D12"
  highlighter-tint: "#F4F5F8"
  on-highlighter-tint: "#0B0D12"
  ink: "#0B0D12"
  paper: "#F4F5F8"
  paper-end: "#E4E7ED"
  on-paper: "#0B0D12"
  surface: "#F7F8FA"
  on-surface: "#0B0D12"
  surface-dark: "#141720"
  on-surface-dark: "#F4F5F8"
  outline-dark: "#2B3040"
  surface-container: "#E4E7ED"
  on-surface-variant: "#3E434D"
  outline: "#6B7280"
  outline-variant: "#D5D9E2"
  success: "#0E7A56"
  on-success: "#F7F8FA"
  success-tint: "#D8F3E8"
  on-success-tint: "#002114"
  error: "#BA1A1A"
  on-error: "#F7F8FA"
```

## Typography

Eventify pairs **Bricolage Grotesque** (bold, tight tracking) for expressive display and section headings with **Instrument Sans** for clean, legible body copy, metadata, and UI controls. Every heading larger than `32px` defines a corresponding `-mobile` level.

```yaml
typography:
  display-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 56px
    fontWeight: 700
    lineHeight: 60px
    letterSpacing: -1.5px
  display-lg-mobile:
    fontFamily: "Bricolage Grotesque"
    fontSize: 32px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.75px
  headline-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.75px
  headline-lg-mobile:
    fontFamily: "Bricolage Grotesque"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 32px
    letterSpacing: -0.5px
  headline-md:
    fontFamily: "Bricolage Grotesque"
    fontSize: 24px
    fontWeight: 700
    lineHeight: 30px
    letterSpacing: -0.4px
  title-lg:
    fontFamily: "Bricolage Grotesque"
    fontSize: 20px
    fontWeight: 700
    lineHeight: 26px
    letterSpacing: -0.25px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Instrument Sans"
    fontSize: 18px
    fontWeight: 400
    lineHeight: 26px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
```

## Layout & Spacing

Desktop layouts use a centered 12-column grid up to `1280px` max width with `24px` horizontal page margins and generous `64px` vertical section rhythm. Mobile viewports collapse multi-column grids to single-column stacks with `16px` gutters. An 8px base spacing unit (with a 4px half-step) governs all padding and gaps.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 64px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy relies on tonal contrast between the `#F4F5F8` to `#E4E7ED` paper gradient and `#F7F8FA` cards, reinforced by crisp `1px` `#D5D9E2` borders and soft ambient shadows. Dark bands use a 160-degree `#0B0D12` to `#1C1F2A` gradient with `#141720` dark cards and `#2B3040` borders.

## Shapes

Cards and photo tiles use a friendly `12px` (`md`) corner radius. Buttons, search bars, and sticker-style category badges use `full` (`9999px`) pill radii or `8px` (`DEFAULT`) for compact rectangular controls.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Transitions are crisp and tactile, never sluggish. Hover states on event cards and sticker chips respond within `120ms`, while hero tile spotlights transition smoothly over `250ms`. All animations respect `prefers-reduced-motion` and animate only `transform` and `opacity`.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 250ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

Copy is direct, student-friendly, and grounded in real campus life—never corporate or buzzword-heavy. Headings use sentence case with tight punctuation. Action labels name the outcome ("Find events", "Register your college", "Get ticket"). Event cards show concise, scannable facts: event title, college name, date, and entry price in `₹` (or `Free`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
