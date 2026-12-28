# Accessibility statement

CASEFILE aims to make investigative research, evidence review, and collaboration usable by people with different access needs. Accessibility is an ongoing engineering requirement, not a claim that every part of the product is already conformant.

## Commitment

Our target is **WCAG 2.2 Level AA** for user-facing web interfaces. We will:
- Prefer semantic HTML and correctly labelled controls.
- Support keyboard navigation and visible focus indicators.
- Preserve meaningful heading order, landmarks, and link names.
- Provide text alternatives for informative images and avoid conveying meaning through colour alone.
- Maintain readable contrast, zoom/reflow, and reduced-motion support.
- Associate form fields with labels and expose validation errors to assistive technology.
- Avoid time limits where practical and provide clear recovery from errors.

## Supported environments

CASEFILE is developed as a web application. The intended baseline is a current stable release of a major browser (Chromium-based browsers, Firefox, or Safari) on a supported desktop or mobile operating system.

Keyboard-only use and common screen-reader/browser combinations are design and test considerations. Exact browser, operating-system, and assistive-technology coverage varies by release. We do not currently claim complete certification or exhaustive compatibility across every combination.

## Known limitations

- Some investigative visualisations, maps, dense data tables, and dynamically updated review states may not yet expose every relationship or status optimally to assistive technology.
- Third-party identity, map, and embedded services may have accessibility behaviour outside CASEFILE's direct control.
- Accessibility testing coverage is evolving; automated checks cannot identify every usability barrier.

The automated checks and manual assistive-technology protocol are documented in [Accessibility testing](archive/ACCESSIBILITY-TESTING.md). Confirmed barriers, evidence, remediation owners and verification are tracked in the [Accessibility issue register](ACCESSIBILITY-ISSUES.md). Automated checks do not replace manual screen-reader testing or establish full WCAG conformance.

## Report an accessibility barrier

Open a GitHub issue using the [bug report template](https://github.com/virtuewise/CASEFILE/issues/new?template=bug_report.yml) and select an accessibility-related description, or contact the maintainers through the repository's support guidance.

Please include:
- The page or workflow and the action you were trying to complete.
- Browser, operating system, and assistive technology (if applicable).
- What you expected and what happened.
- A minimal reproduction or screenshot where safe.

Do not include credentials, private personal information, confidential source identities, or unpublished investigative evidence. If the barrier involves a security or privacy vulnerability, use the private reporting process in [SECURITY.md](SECURITY.md) instead.

We welcome reports and will prioritise barriers that block essential workflows. Response and remediation times are best-effort; please check the issue for current status.

## Review

This statement is reviewed as CASEFILE's interface, supported environments, and testing coverage evolve. The presence of this statement does not itself certify WCAG conformance.
