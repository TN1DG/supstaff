import { describe, expect, it } from "vitest";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { SalesforceClient, SalesforceError, signAssertion } from "@/lib/salesforce/client";
import { DEFAULT_MAPPING } from "@/lib/salesforce/config";
import { dailyLogsFromHandover } from "@/lib/salesforce/daily-log";
import type { HandoverPayload } from "@/lib/handover-payload";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const creds = {
  loginUrl: "https://test.salesforce.com",
  clientId: "client",
  username: "integration@riverside.test",
  privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

const payload: HandoverPayload = {
  id: "h1",
  date: "2026-11-30",
  shift: "night",
  status: "submitted",
  startedBy: "Amy",
  contributors: ["Amy"],
  submittedBy: "Amy",
  submittedAt: "2026-12-01T07:55:00Z",
  generalNotes: null,
  site: { id: "s1", name: "Riverside House" },
  entries: [
    { residentId: "r1", resident: "Ann Bell", room: "1", narrative: "Slept well", moodObservations: null, tasksOutstanding: null, appointments: null, incidentFlag: false },
    { residentId: "r2", resident: "Bo Cole", room: "2", narrative: "", moodObservations: null, tasksOutstanding: null, appointments: null, incidentFlag: false },
    { residentId: "r3", resident: "Cy Day", room: "3", narrative: null, moodObservations: null, tasksOutstanding: null, appointments: null, incidentFlag: true },
  ],
  addenda: [],
};

describe("dailyLogsFromHandover", () => {
  const contacts = new Map([["r1", "003A00000000001"], ["r3", "003A00000000003"]]);
  it("DL-01 one log per resident card with content; empty cards skipped", () => {
    const { logs } = dailyLogsFromHandover(payload, contacts, DEFAULT_MAPPING.dailyLog, "012000000000001");
    expect(logs.map((l) => l.residentId)).toEqual(["r1", "r3"]);
  });
  it("DL-02 external ID is stable: handoverId:residentId", () => {
    const a = dailyLogsFromHandover(payload, contacts, DEFAULT_MAPPING.dailyLog, null).logs;
    const b = dailyLogsFromHandover(payload, contacts, DEFAULT_MAPPING.dailyLog, null).logs;
    expect(a.map((l) => l.externalId)).toEqual(["h1:r1", "h1:r3"]);
    expect(b).toEqual(a);
  });
  it("DL-03 fields use the mapping and link to the Contact", () => {
    const [log] = dailyLogsFromHandover(payload, contacts, DEFAULT_MAPPING.dailyLog, "012000000000001").logs;
    expect(log.fields).toMatchObject({
      RecordTypeId: "012000000000001",
      Contact__c: "003A00000000001",
      Date__c: "2026-11-30",
      Shift__c: "Night",
      Incident__c: false,
      Recorded_By__c: "Amy",
    });
    expect(String(log.fields.Description__c)).toContain("Slept well");
  });
  it("DL-04 residents not linked to Salesforce yet are reported, not sent", () => {
    const { logs, unlinked } = dailyLogsFromHandover(payload, new Map([["r1", "003A00000000001"]]), DEFAULT_MAPPING.dailyLog, null);
    expect(logs).toHaveLength(1);
    expect(unlinked).toEqual(["Cy Day"]);
  });
});

/** A fake org: records keyed by external ID, like a real upsert. */
function fakeOrg(opts: { failFirstUpsertAfterWrite?: boolean; pages?: number } = {}) {
  const records = new Map<string, Record<string, unknown>>();
  let tokenIssued = 0;
  let dropped = false;
  const calls: string[] = [];
  const f: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname === "/services/oauth2/token") {
      tokenIssued++;
      return Response.json({ access_token: `t${tokenIssued}`, instance_url: "https://riverside.my.salesforce.com" });
    }
    const auth = new Headers(init?.headers).get("authorization");
    if (auth !== `Bearer t${tokenIssued}`) return new Response("[{\"errorCode\":\"INVALID_SESSION_ID\"}]", { status: 401 });
    if (url.pathname.includes("/query")) {
      const page = Number(url.searchParams.get("page") ?? 1);
      const last = page >= (opts.pages ?? 1);
      return Response.json({
        records: [{ Id: `003A0000000000${page}` }],
        done: last,
        ...(last ? {} : { nextRecordsUrl: `/services/data/v62.0/query/next?page=${page + 1}` }),
      });
    }
    const ext = decodeURIComponent(url.pathname.split("/").pop()!);
    const existed = records.has(ext);
    records.set(ext, JSON.parse(String(init?.body)));
    if (opts.failFirstUpsertAfterWrite && !dropped) {
      dropped = true; // Salesforce saved it, but the reply never arrives.
      throw new Error("socket hang up");
    }
    return existed ? new Response(null, { status: 204 }) : Response.json({ id: "a01X", created: true }, { status: 201 });
  };
  return { f, records, calls, expireToken: () => tokenIssued++ };
}

describe("SalesforceClient", () => {
  it("SFC-01 JWT bearer assertion is RS256-signed for the integration user", () => {
    const jwt = signAssertion(creds, 1000);
    const [h, c, sig] = jwt.split(".");
    expect(JSON.parse(Buffer.from(c, "base64url").toString())).toEqual({
      iss: "client", sub: "integration@riverside.test", aud: "https://test.salesforce.com", exp: 1180,
    });
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${c}`);
    expect(v.verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
  });

  it("SFC-02 query follows every page", async () => {
    const org = fakeOrg({ pages: 3 });
    const rows = await new SalesforceClient(creds, "v62.0", org.f).query("SELECT Id FROM Contact");
    expect(rows).toHaveLength(3);
  });

  it("SFC-03 expired session → re-authenticates once and carries on", async () => {
    const org = fakeOrg();
    const client = new SalesforceClient(creds, "v62.0", org.f);
    await client.query("SELECT Id FROM Contact");
    org.expireToken();
    await expect(client.query("SELECT Id FROM Contact")).resolves.toHaveLength(1);
  });

  it("SFC-04 the timeout case: write lands, reply lost, retry → still exactly ONE record", async () => {
    const org = fakeOrg({ failFirstUpsertAfterWrite: true });
    const client = new SalesforceClient(creds, "v62.0", org.f);
    const send = () => client.upsert("In_Form_Action__c", "Supstaff_Id__c", "h1:r1", { Description__c: "Slept well" });

    const first = await send().catch((e) => e);
    expect(first).toBeInstanceOf(SalesforceError);
    expect((first as SalesforceError).retryable).toBe(true);

    await expect(send()).resolves.toEqual({ id: null, created: false }); // updated, not created
    expect(org.records.size).toBe(1);
  });

  it("SFC-05 a 400 (bad field) is not retryable; 5xx is", async () => {
    const mk = (status: number) => new SalesforceClient(creds, "v62.0", async (u) =>
      String(u).includes("oauth2") ? Response.json({ access_token: "t", instance_url: "https://x" }) : new Response("err", { status }));
    await expect(mk(400).query("q")).rejects.toMatchObject({ retryable: false });
    await expect(mk(503).query("q")).rejects.toMatchObject({ retryable: true });
  });
});
