---
title: Documentation
parent: Contributing
layout: default
nav_order: 10
permalink: /contributing/documentation/
---

# Documentation

The documentation site for Skylite UX is built with Jekyll and hosted on GitHub Pages. This section covers how to test and work with the documentation locally using the dev container.

## Running the Local Server

Start the Jekyll development server using the npm script:

```bash
npm run docs
```

Alternatively, you can run the command directly from the `docs/` directory:

```bash
cd docs && bundle exec jekyll serve --host 0.0.0.0
```

The `--host 0.0.0.0` flag is important in the dev container so that the server is accessible from outside the container. The documentation site will be available at `http://localhost:4000/Skylite-UX/` (port forwarding should be configured automatically). Jekyll will automatically regenerate the site when you make changes to Markdown files.

## Live demo on Pages

GitHub Pages also hosts the static app demo at [`/Skylite-UX/demo/`](https://wetzel402.github.io/Skylite-UX/demo/). The homepage, site header, and README link to it.

### Docs only or demo only

- `npm run docs` — Jekyll docs only (no demo SPA). Available at `http://localhost:4000/Skylite-UX/`.
- `npm run demo` — demo SPA only at `http://localhost:3000/` (base path `/`). Useful for iterating on fixtures or demo UI without rebuilding docs.

Details on fixtures, demo mode behavior, and the Pages workflow are in [Code → Static demo]({{ '/contributing/code/' | relative_url }}#static-demo).

### Assembled docs + demo (like GitHub Pages)

To verify production-style paths and links locally (docs at `/Skylite-UX/` and demo at `/Skylite-UX/demo/`):

```bash
npm run pages
```

That runs `pages:build` (Jekyll into `.pages-preview/Skylite-UX/`, Nuxt demo generate with `NUXT_APP_BASE_URL=/Skylite-UX/demo/`, then copies the SPA into `.pages-preview/Skylite-UX/demo/`), then serves the preview tree on port 4000:

- Docs: `http://localhost:4000/Skylite-UX/`
- Demo: `http://localhost:4000/Skylite-UX/demo/`

Use `npm run pages:build` if you only need to rebuild the artifact without starting the server. This mirrors `.github/workflows/github_pages.yaml` (assembled on pushes to `main`).

## Making Changes

1. Edit any `.md` file in the `docs/` directory
2. Save your changes
3. The site will automatically rebuild (watch for changes in the terminal)
4. Refresh your browser to see the updates

## Stopping the Server

Press `Ctrl+C` in the terminal where the server is running to stop it.
