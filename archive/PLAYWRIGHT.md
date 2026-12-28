# CASEFILE Playwright browser tests

The public archive browser suite lives in `tests/accessibility` and runs through
`playwright.a11y.config.mjs`. It uses the pinned Playwright and axe-core versions
installed by the archive accessibility workflow.

The browser suite covers public publication navigation, responsive layout,
keyboard operation, accessible names, dialog behaviour, and the crime-watch and
workspace-entry routes. It does not authenticate against the private application
or use production credentials.

Private authenticated-workspace browser tests must run against an isolated test
server and disposable test tenant/database. Never place Auth0 secrets, real
investigative records or production session cookies in GitHub Pages tests.
