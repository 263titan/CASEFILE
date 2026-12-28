# Accessibility issue register

This is the source of truth for confirmed accessibility defects found in CASEFILE's public archive. A reported or suspected barrier is not labelled confirmed until it is reproduced and assessed. Automated scans are useful evidence, not a complete WCAG conformance audit.

## Confirmed defects

| ID | Page / component | Barrier and user impact | WCAG criterion | Evidence / reproduction | Status | Fix / verification |
| --- | --- | --- | --- | --- | --- | --- |
| — | — | No confirmed defect has been entered in this register yet. The new browser audit must run before this can be treated as a clean baseline. | — | Initial register created 2026-12-29. | Baseline pending | Record every confirmed finding below. |

## Reporting and triage

For each confirmed issue, add a stable ID (CF-A11Y-NNN) and record:
- The affected route and component.
- The barrier, who is affected, and the practical impact.
- The relevant WCAG 2.2 criterion and level, where established.
- Browser, operating system, assistive technology and viewport.
- Reproduction steps, screenshots or trace evidence (with sensitive data removed).
- Severity, owner, status, linked issue/PR and the exact fix.
- Verification performed after the fix, including manual testing where needed.

Use these statuses: **Open**, **In progress**, **Fixed — awaiting verification**, **Verified fixed**, or **Accepted limitation**. Accepted limitations require a rationale, owner and review date; they must not silently disappear from the register.

## Automated coverage

The archive build includes structural HTML checks. The browser suite at archive/tests/accessibility/archive.spec.mjs adds axe-core WCAG 2.2 AA scans, keyboard/focus checks, accessible-name and live-region checks, and viewport/text-enlargement reflow checks. A passing automated suite does not prove full WCAG conformance: screen-reader usability, meaningful focus order, cognitive accessibility and complex interactive visualisations still require human testing.

## Manual test record

Record manual screen-reader and keyboard sessions here or link to a dated test report. Do not claim a browser/assistive-technology combination is supported until it has been exercised and material findings have been addressed.
