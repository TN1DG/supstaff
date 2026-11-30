import { createSign } from "node:crypto";
import type { SalesforceCredentials } from "./config";

/** A Salesforce API failure, with whether retrying could help. */
export class SalesforceError extends Error {
  constructor(
    message: string,
    public status: number | null,
    public retryable: boolean,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;
type Token = { accessToken: string; instanceUrl: string };

const TIMEOUT_MS = 20_000;

function b64url(input: string | Buffer) {
  return Buffer.from(input).toString("base64url");
}

/** RS256-signed assertion for the JWT bearer flow. */
export function signAssertion(creds: SalesforceCredentials, nowSec: number): string {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: creds.clientId,
      sub: creds.username,
      aud: creds.loginUrl,
      exp: nowSec + 180,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(creds.privateKey).toString("base64url")}`;
}

/**
 * Minimal Salesforce REST client: auth, SOQL query (all pages), upsert by
 * external ID. `fetchImpl` is injectable so tests run against a fake org.
 */
export class SalesforceClient {
  private token: Token | null = null;

  constructor(
    private creds: SalesforceCredentials,
    private apiVersion: string,
    private fetchImpl: Fetch = fetch,
  ) {}

  private async authenticate(): Promise<Token> {
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signAssertion(this.creds, Math.floor(Date.now() / 1000)),
    });
    const res = await this.send(`${this.creds.loginUrl}/services/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json()) as { access_token: string; instance_url: string };
    this.token = { accessToken: json.access_token, instanceUrl: json.instance_url };
    return this.token;
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      // Timeout / network: the request may or may not have landed — retryable,
      // which is safe only because writes are idempotent upserts.
      throw new SalesforceError(`Network error: ${(err as Error).message}`, null, true);
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 500);
      const retryable = res.status === 401 || res.status === 429 || res.status >= 500;
      throw new SalesforceError(`Salesforce ${res.status}: ${text}`, res.status, retryable);
    }
    return res;
  }

  /** Authenticated call; on an expired session, re-authenticates once. */
  private async api(path: string, init: RequestInit = {}): Promise<Response> {
    const call = async (t: Token) =>
      this.send(path.startsWith("http") ? path : `${t.instanceUrl}${path}`, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${t.accessToken}` },
      });
    const token = this.token ?? (await this.authenticate());
    try {
      return await call(token);
    } catch (err) {
      if (err instanceof SalesforceError && err.status === 401) {
        return call(await this.authenticate());
      }
      throw err;
    }
  }

  /** Run a SOQL query and follow nextRecordsUrl until every page is read. */
  async query<T>(soql: string): Promise<T[]> {
    const records: T[] = [];
    let path: string | null =
      `/services/data/${this.apiVersion}/query?q=${encodeURIComponent(soql)}`;
    while (path) {
      const res = await this.api(path);
      const page = (await res.json()) as { records: T[]; nextRecordsUrl?: string; done: boolean };
      records.push(...page.records);
      path = page.done ? null : (page.nextRecordsUrl ?? null);
    }
    return records;
  }

  /**
   * Create-or-update by external ID. Sending the same externalId twice updates
   * the same record, so a retry after a timeout never makes a duplicate.
   */
  async upsert(
    object: string,
    externalIdField: string,
    externalId: string,
    fields: Record<string, unknown>,
  ): Promise<{ id: string | null; created: boolean }> {
    const res = await this.api(
      `/services/data/${this.apiVersion}/sobjects/${object}/${externalIdField}/${encodeURIComponent(externalId)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fields),
      },
    );
    if (res.status === 204) return { id: null, created: false };
    const json = (await res.json().catch(() => ({}))) as { id?: string; created?: boolean };
    return { id: json.id ?? null, created: json.created ?? res.status === 201 };
  }
}

/** Quote a value for SOQL (single quotes, backslash-escaped). */
export function soqlString(v: string): string {
  return `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}
