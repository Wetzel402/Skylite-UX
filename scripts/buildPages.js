import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

function normalizeBasePath(value) {
  if (value == null)
    return "/Skylite-UX";
  const raw = String(value).trim();
  if (!raw)
    return "/";
  const withLeading = raw.startsWith("/") ? raw : `/${raw}`;
  return withLeading.replace(/\/+$/, "") || "/";
}

function joinUrlPath(...parts) {
  const cleaned = parts
    .flatMap(part => String(part).split("/"))
    .filter(Boolean);
  return cleaned.length ? `/${cleaned.join("/")}/` : "/";
}

const root = process.cwd();
// eslint-disable-next-line node/no-process-env -- build-time Pages base path
const basePath = normalizeBasePath(process.env.PAGES_BASE_PATH);
const demoBaseURL = joinUrlPath(basePath, "demo");
const previewRoot = path.join(root, ".pages-preview");
const siteDir = path.join(previewRoot, ...basePath.split("/").filter(Boolean));
const demoDir = path.join(siteDir, "demo");
const pagesConfigPath = path.join(previewRoot, "_config.pages.yml");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    shell: false,
    ...options,
    env: {
      ...process.env, // eslint-disable-line node/no-process-env -- build-time demo/baseURL flags
      ...options.env,
    },
  });
  if (result.status !== 0)
    process.exit(result.status ?? 1);
}

rmSync(previewRoot, { recursive: true, force: true });
mkdirSync(siteDir, { recursive: true });

writeFileSync(
  pagesConfigPath,
  [
    `baseurl: ${basePath === "/" ? "\"\"" : basePath}`,
    "aux_links:",
    `  Live Demo: ${demoBaseURL}`,
    "  GitHub: //github.com/wetzel402/Skylite-UX",
    "aux_links_new_tab: true",
    "",
  ].join("\n"),
);

run(
  "bundle",
  [
    "exec",
    "jekyll",
    "build",
    "--config",
    `_config.yml,${pagesConfigPath}`,
    "--destination",
    siteDir,
  ],
  {
    cwd: path.join(root, "docs"),
    env: { JEKYLL_ENV: "production" },
  },
);

run("npx", ["nuxt", "generate"], {
  cwd: root,
  env: {
    NUXT_PUBLIC_DEMO: "true",
    NUXT_APP_BASE_URL: demoBaseURL,
  },
});

mkdirSync(demoDir, { recursive: true });
cpSync(path.join(root, ".output", "public"), demoDir, { recursive: true });
copyFileSync(path.join(demoDir, "index.html"), path.join(demoDir, "404.html"));

process.stdout.write(`Pages preview built at ${previewRoot}\n`);
process.stdout.write(`Serve with: npm run pages\n`);
process.stdout.write(`Open http://localhost:4000${joinUrlPath(basePath)}\n`);
process.stdout.write(`Demo: http://localhost:4000${demoBaseURL}\n`);
