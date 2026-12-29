# CASEFILE Toolchain

The repository uses exact toolchain releases to keep local work and GitHub
Actions reproducible.

## Pinned versions

- Node.js 26.15.1 — `.nvmrc` and `.tool-versions`.
- Git 2.56.1 — `.git-version` and `.tool-versions`.
- Astro 7.5.3 — `archive/package.json` and `archive/package-lock.json`.
- Rust 1.101.0 — `rust-toolchain.toml` and `.tool-versions`.
- Go 1.27.5 — `.tool-versions`.
- Python 3.15.3 — `.python-version` and `.tool-versions`.

The archive also carries its own `archive/.nvmrc` so developers entering that
directory can run `nvm use`.

Rust, Go and Python are pinned for reproducible future native and worker
tooling. They are not yet production services, and CI does not install
toolchains that have no executable package.

## Local setup

Install the pinned Node.js release with your Node version manager. Install Git
2.56.1 from the official Git source release for your operating system, then
verify:

```sh
node --version
git --version
```

Expected output:

```text
v26.15.1
git version 2.56.1
```

For the archive:

```sh
cd archive
nvm use
npm ci
npm test
npm run validate:publication
npm run build
```

GitHub Actions builds Git 2.56.1 from the official kernel.org source tarball,
verifies the version, configures the repository's SHA-256 Git object format,
and installs Node.js from the pinned version file. Archive dependencies are
installed with `npm ci` from the committed lockfile.

See the [polyglot engineering strategy](docs/engineering/POLYGLOT_ENGINEERING_STRATEGY.md)
for workload boundaries and production adoption gates.

Rust components must use the committed toolchain and lockfile. Go services
must declare the matching Go version in `go.mod` and commit `go.sum).
Python tooling must use a locked environment with hashes. Add language-specific
CI, static analysis and dependency auditing when the first package in that
language is introduced. Do not add placeholder CI jobs for languages with no
executable source.

Do not silently update these pins. Update the version files, CI workflows,
dependency compatibility checks and this document together.
