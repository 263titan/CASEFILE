# Public archive accessibility testing

## Automated CI gate

The `CASEFILE archive accessibility` workflow builds the production static archive with the same `/CASEFILE` deployment base path, validates generated HTML and local links, then runs Playwright with axe-core against the public archive routes and the interactive search dialog.

Pinned audit tools:
- `@playwright/test@1.66.1`
- `@axe-core/playwright@4.14.1`
- Chromium installed by the matching Playwright release.

The suite checks:
- axe-core WCAG 2.2 A/AA and best-practice rules, including colour contrast, names/roles/values, landmarks and link names.
- Keyboard access to skip navigation, visible focus, dialog opening/dismissal and focus return.
- Accessible names for form controls and live announcements when archive filters change.
- Reflow at 320, 375, 768 and 1280 CSS-pixel viewport widths.
- Text enlargement to 200% without page-level horizontal scrolling.

## Run locally

From the repository root:

```sh
cd archive
npm ci --no-audit --no-fund
npm install --no-save --package-lock=false --ignore-scripts --no-audit --no-fund @playwright/test@1.66.1 @axe-core/playwright@4.14.1
npx playwright install chromium
ASTRO_TELEMETRY_DISABLED=1 ASTRO_SITE=https://virtuewise.github.io ASTRO_BASE=/CASEFILE npm run build
ASTRO_BASE=/CASEFILE npm run validate:build
npx playwright test --config=playwright.a11y.config.mjs
```

The browser suite serves the built files locally and strips the GitHub Pages `/CASEFILE` prefix when resolving requests. It does not contact production services or submit user data.

## Manual assistive-technology checks

Automated checks cannot establish usability with a screen reader. Before claiming broad screen-reader support, record hands-on checks for at least:
- NVDA with Firefox and Chromium on Windows.
- VoiceOver with Safari on macOS and iOS.
- TalkBack with Chrome on Android.

For each session, verify page title and landmark navigation, heading hierarchy, link purpose, form labels and errors, dialog name/description, focus order and restoration, and announcements after filtering/search results update. Check the relationship graph and dense evidence tables separately; provide an equivalent text representation wherever the visual structure conveys information.

## Keyboard and zoom checklist

- Complete the primary navigation, filters, search dialog, dossier links and interactive controls using only the keyboard.
- Confirm focus is visible and never hidden behind sticky or fixed content.
- Confirm Escape closes dismissible dialogs and returns focus to the invoking control.
- Test browser zoom at 200% and 400%, and verify that content reflows without loss of information or functionality. Horizontal scrolling may remain inside genuinely two-dimensional data tables or diagrams, but not across the page as a whole.
- Test reduced-motion preferences and ensure no essential information depends on animation or hover.

## Defect management

Record confirmed findings in the repository-root `ACCESSIBILITY-ISSUES.md`. Do not turn an unverified suspicion into a confirmed defect, and do not close a finding until the fix has been retested against the original reproduction and relevant manual assistive-technology checks.
