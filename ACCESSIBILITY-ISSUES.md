# Accessibility issue register

This is the source of truth for confirmed accessibility defects found in CASEFILE's public archive. Automated scans are useful evidence, not a complete WCAG conformance audit.

## Confirmed defects

| ID | Page / component | Barrier and user impact | WCAG criterion | Evidence / reproduction | Status | Fix / verification |
| --- | --- | --- | --- | --- | --- | --- |
| CF-A11Y-001 | Shared site header / brand link (all archive routes) | The brand link's explicit accessible name overrode its visible text. This can make speech-input and voice-control activation inconsistent with the words users see. | WCAG 2.2 SC 2.5.3 Label in Name (A) | axe-core 4.14.1 on the production build, workflow run 52402428921, reported serious `label-content-name-mismatch` on `.brand` on /, /breach-check/, /intelligence/ and /methodology/. | Fixed — awaiting verification | Removed the overriding `aria-label` so the link's accessible name is derived from visible content. Commit 8c8ce8e. Re-run axe before marking verified. |

## Reporting and triage

For each confirmed issue, add a stable ID (CF-A11Y-NNN), affected route/component, user impact, WCAG criterion, browser/OS/assistive technology/viewport, reproduction evidence, severity, owner, status, linked issue/PR, exact fix and post-fix verification.

Use these statuses: **Open**, **In progress**, **Fixed — awaiting verification**, **Verified fixed**, or **Accepted limitation**. Accepted limitations require a rationale, owner and review date.

## Automated coverage

The archive browser suite at archive/tests/accessibility/archive.spec.mjs adds axe-core WCAG 2.2 AA scans, keyboard/focus checks, accessible-name and live-region checks, and viewport/text-enlargement reflow checks. Passing automation does not prove full WCAG conformance: screen-reader usability, meaningful focus order, cognitive accessibility and complex interactive visualisations still require human testing.

## Manual test record

No NVDA, VoiceOver or TalkBack session has yet been performed or verified for this cycle. Record each manual session here or link to a dated test report. Do not claim a browser/assistive-technology combination is supported until it has been exercised and material findings have been addressed.
