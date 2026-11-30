/**
 * Link a Supstaff site to its Salesforce project (scopes the resident sync).
 *
 *   npx dotenv -e .env.local -- npx tsx scripts/sf-link-site.ts <projectId> [siteId]
 *   docker run --rm -e DATABASE_URL=... supstaff node sf-link.cjs <projectId> [siteId]
 *
 * siteId can be left out when there is only one site. Pass "none" as the
 * project ID to unlink.
 */
import { eq } from "drizzle-orm";
import { getDb } from "../src/db";
import { sites } from "../src/db/schema";
import { isSalesforceId } from "../src/lib/salesforce/config";

async function main() {
  const [projectArg, siteArg] = process.argv.slice(2);
  if (!projectArg) throw new Error("Usage: sf-link-site <salesforceProjectId|none> [siteId]");
  const projectId = projectArg === "none" ? null : projectArg;
  if (projectId && !isSalesforceId(projectId)) {
    throw new Error(`"${projectId}" is not a 15/18-character Salesforce ID`);
  }

  const db = getDb();
  const all = await db.query.sites.findMany({ columns: { id: true, name: true } });
  const site = siteArg ? all.find((s) => s.id === siteArg) : all.length === 1 ? all[0] : undefined;
  if (!site) {
    throw new Error(
      `Pick a site: ${all.map((s) => `${s.id} (${s.name})`).join(", ") || "no sites yet"}`,
    );
  }

  await db.update(sites).set({ salesforceProjectId: projectId }).where(eq(sites.id, site.id));
  console.log(
    projectId
      ? `✓ "${site.name}" now syncs residents from Salesforce project ${projectId}.`
      : `✓ "${site.name}" unlinked from Salesforce.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
