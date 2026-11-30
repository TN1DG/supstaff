import { inArray } from "drizzle-orm";
import type { Database } from "@/db";
import { residents } from "@/db/schema";
import { buildHandoverPayload, shiftLabel, type HandoverPayload } from "@/lib/handover-payload";
import { SalesforceClient, SalesforceError, soqlString } from "./client";
import { loadCredentials, loadMapping, type SalesforceMapping } from "./config";

export type DailyLog = { externalId: string; residentId: string; fields: Record<string, unknown> };

type Entry = HandoverPayload["entries"][number];

function hasContent(e: Entry) {
  return (
    e.incidentFlag ||
    [e.narrative, e.moodObservations, e.tasksOutstanding, e.appointments].some(
      (v) => !!v && v.trim() !== "",
    )
  );
}

function body(p: HandoverPayload, e: Entry): string {
  const parts = [
    `${shiftLabel(p.shift)} shift handover, ${p.date} — ${p.site.name}`,
    e.narrative && `How the shift went:\n${e.narrative}`,
    e.moodObservations && `Mood / observations:\n${e.moodObservations}`,
    e.tasksOutstanding && `Tasks outstanding:\n${e.tasksOutstanding}`,
    e.appointments && `Appointments:\n${e.appointments}`,
    e.incidentFlag && "⚠ Incident flagged on this shift.",
    `Submitted in Supstaff by ${p.submittedBy ?? p.startedBy}.`,
  ];
  return parts.filter(Boolean).join("\n\n");
}

/**
 * One Daily Log per resident card that has content. The external ID is
 * `<handoverId>:<residentId>` — stable across retries, so delivery is an
 * idempotent upsert: a retry after a timeout updates the same record.
 * Pure: unit-tested.
 */
export function dailyLogsFromHandover(
  p: HandoverPayload,
  contactIdByResident: Map<string, string>,
  mapping: SalesforceMapping["dailyLog"],
  recordTypeId: string | null,
): { logs: DailyLog[]; unlinked: string[] } {
  const logs: DailyLog[] = [];
  const unlinked: string[] = [];
  for (const e of p.entries) {
    if (!hasContent(e) || !e.residentId) continue;
    const contactId = contactIdByResident.get(e.residentId);
    if (!contactId) {
      unlinked.push(e.resident);
      continue;
    }
    const f = mapping.fields;
    logs.push({
      externalId: `${p.id}:${e.residentId}`,
      residentId: e.residentId,
      fields: {
        ...(recordTypeId ? { RecordTypeId: recordTypeId } : {}),
        [f.contact]: contactId,
        [f.date]: p.date,
        [f.shift]: shiftLabel(p.shift),
        [f.body]: body(p, e),
        [f.incident]: e.incidentFlag,
        [f.author]: p.submittedBy ?? p.startedBy,
      },
    });
  }
  return { logs, unlinked };
}

/** Salesforce client + mapping, or null when the integration isn't configured. */
export function getSalesforce(): { client: SalesforceClient; mapping: SalesforceMapping } | null {
  const creds = loadCredentials();
  if (!creds) return null;
  const mapping = loadMapping();
  return { client: new SalesforceClient(creds, mapping.apiVersion), mapping };
}

const recordTypeCache = new WeakMap<SalesforceClient, string | null>();

async function recordTypeId(client: SalesforceClient, m: SalesforceMapping["dailyLog"]) {
  if (recordTypeCache.has(client)) return recordTypeCache.get(client)!;
  const rows = await client.query<{ Id: string }>(
    `SELECT Id FROM RecordType WHERE SobjectType = ${soqlString(m.object)} AND DeveloperName = ${soqlString(m.recordTypeDeveloperName)}`,
  );
  const id = rows[0]?.Id ?? null;
  if (!id) {
    throw new SalesforceError(`Record type "${m.recordTypeDeveloperName}" not found on ${m.object}`, 400, false);
  }
  recordTypeCache.set(client, id);
  return id;
}

/**
 * Deliver one submitted handover. Uses the payload frozen into the outbox row
 * at submit time; rows queued before resident IDs were added are rebuilt from
 * the database (a submitted handover's cards can no longer change).
 * Throws if any resident with content isn't linked to Salesforce yet, after
 * sending the ones that are — the row stays queued and the retry is safe.
 */
export async function deliverHandover(
  db: Database,
  client: SalesforceClient,
  mapping: SalesforceMapping,
  row: { entityId: string; siteId: string | null; payload: unknown },
): Promise<string[]> {
  let p = row.payload as HandoverPayload | null;
  const usable =
    !!p && Array.isArray(p.entries) && p.entries.every((e) => !!e.residentId);
  if (!usable) {
    // Legacy or placeholder payload: rebuild from the (immutable) submitted handover.
    if (!row.siteId) throw new SalesforceError("Outbox row has no site", null, false);
    p = await buildHandoverPayload(row.entityId, row.siteId);
  }
  if (!p) throw new SalesforceError("Handover not found", null, false);
  const ids = p.entries.map((e) => e.residentId).filter((x): x is string => !!x);
  const linked = ids.length
    ? await db.query.residents.findMany({
        where: inArray(residents.id, ids),
        columns: { id: true, salesforceId: true },
      })
    : [];
  const contactIds = new Map(
    linked.filter((r) => r.salesforceId).map((r) => [r.id, r.salesforceId!]),
  );

  const { logs, unlinked } = dailyLogsFromHandover(
    p,
    contactIds,
    mapping.dailyLog,
    needsRecordType(p) ? await recordTypeId(client, mapping.dailyLog) : null,
  );

  const refs: string[] = [];
  for (const log of logs) {
    const res = await client.upsert(
      mapping.dailyLog.object,
      mapping.dailyLog.externalIdField,
      log.externalId,
      log.fields,
    );
    refs.push(res.id ?? log.externalId);
  }
  if (unlinked.length) {
    throw new SalesforceError(
      `Waiting for ${unlinked.length} resident(s) to be linked to Salesforce: ${unlinked.join(", ")}`,
      null,
      true,
    );
  }
  return refs;
}

function needsRecordType(p: HandoverPayload) {
  return p.entries.some(hasContent);
}
