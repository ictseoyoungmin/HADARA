# HADARA Applications

This directory contains applications maintained alongside the HADARA CLI.
Engineering guidance, implementation contracts, and historical planning live
under `docs/` at the repository root.

| Application | Purpose | Build boundary |
|---|---|---|
| [`docs/`](docs/README.md) | Public documentation reader and its authored content. | Separate Vite/React package with its own lockfile, tests, and production build. |

## Documentation Application

Run the documentation checks from the repository root:

```bash
npm --prefix apps/docs ci
npm --prefix apps/docs test
npm --prefix apps/docs run build
```

The root CLI build and test scripts do not build or test this application. The
root npm package includes only its explicit distribution files, so application
source, dependencies, and build output are not shipped with the CLI. The
documentation application reads the root `package.json` for the displayed
HADARA version.

The Pages workflow in `.github/workflows/docs-pages.yml` owns the separate site
build and deployment. Its artifact is `apps/docs/dist/`. See the
[application README](docs/README.md) for local development and Pages setup.
