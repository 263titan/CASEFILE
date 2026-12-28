# Private workspace URL configuration

The public GitHub Pages site and private Auth0 application are separate deployments.

1. Deploy the private Auth0 application and confirm its HTTPS origin.
2. Open repository **Settings → Secrets and variables → Actions → Variables**.
3. Create the repository variable `CASEFILE_WORKSPACE_URL` with the private application's origin, without a trailing slash.
4. Confirm Auth0 callback, logout and allowed web origins match the deployed application.
5. Run the GitHub Pages workflow and verify the public **Sign in / Register** menu opens the private account page.

This is a public URL, not a credential. Never place Auth0 client secrets, database
URLs, session secrets or API tokens in this variable. If it is unset, the public page
shows a configuration notice instead of a fake or non-functional login form.

The public archive never receives private dossiers, evidence or workspace records.
Only explicitly approved publication material may be built into GitHub Pages.
