import { execSync } from "node:child_process";

try {
  execSync("pnpm --filter @plexsol/shared build", { stdio: "inherit" });
} catch {
  console.warn(
    "[postinstall] pnpm not available — skip @plexsol/shared build. On cPanel use: npx pnpm@10.13.1 install",
  );
}
