import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const basePath = "/Skylite-UX";
const previewRoot = path.join(root, ".pages-preview");
const siteDir = path.join(previewRoot, "Skylite-UX");
const demoDir = path.join(siteDir, "demo");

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

run(
  "bundle",
  ["exec", "jekyll", "build", "--baseurl", basePath, "--destination", siteDir],
  {
    cwd: path.join(root, "docs"),
    env: { JEKYLL_ENV: "production" },
  },
);

run("npx", ["nuxt", "generate"], {
  cwd: root,
  env: {
    NUXT_PUBLIC_DEMO: "true",
    NUXT_APP_BASE_URL: `${basePath}/demo/`,
  },
});

mkdirSync(demoDir, { recursive: true });
cpSync(path.join(root, ".output", "public"), demoDir, { recursive: true });
copyFileSync(path.join(demoDir, "index.html"), path.join(demoDir, "404.html"));

process.stdout.write(`Pages preview built at ${previewRoot}\n`);
process.stdout.write(`Serve with: npm run pages\n`);
process.stdout.write(`Open http://localhost:4000${basePath}/\n`);
process.stdout.write(`Demo: http://localhost:4000${basePath}/demo/\n`);
