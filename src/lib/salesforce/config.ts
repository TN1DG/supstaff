/**
 * Salesforce connection + field mapping.
 *
 * Field API names differ per org, so they live here, not in the sync code.
 * Every name marked PLACEHOLDER must be confirmed against the customer's org.
 * A deployment can override any of them without a code change:
 *
 *   SALESFORCE_MAPPING_JSON='{"resident":{"projectField":"Project__c"}}'
 *
 * (deep-merged over the defaults below).
 */

export type SalesforceMapping = {
  apiVersion: string;
  resident: {
    object: string;
    /** Field on the Contact that says which project the resident belongs to. */
    projectField: string; // PLACEHOLDER
    /** Extra SOQL condition for "currently a resident" (empty = none). */
    activeWhere: string; // PLACEHOLDER
    /** Supstaff field -> Salesforce field. Only these are fetched (minimisation). */
    fields: {
      firstName: string;
      lastName: string;
      preferredName: string; // PLACEHOLDER
      room: string; // PLACEHOLDER
      dateOfBirth: string;
      admissionDate: string; // PLACEHOLDER
    };
  };
  dailyLog: {
    object: string;
    recordTypeDeveloperName: string; // PLACEHOLDER
    /** External ID field (unique) that makes delivery idempotent. Riverside adds it. */
    externalIdField: string; // PLACEHOLDER, must be created in the org
    fields: {
      contact: string; // PLACEHOLDER lookup to Contact
      date: string; // PLACEHOLDER
      shift: string; // PLACEHOLDER
      body: string; // PLACEHOLDER
      incident: string; // PLACEHOLDER
      author: string; // PLACEHOLDER
    };
  };
};

export const DEFAULT_MAPPING: SalesforceMapping = {
  apiVersion: "v62.0",
  resident: {
    object: "Contact",
    projectField: "Project__c",
    activeWhere: "",
    fields: {
      firstName: "FirstName",
      lastName: "LastName",
      preferredName: "Preferred_Name__c",
      room: "Room_Number__c",
      dateOfBirth: "Birthdate",
      admissionDate: "Move_In_Date__c",
    },
  },
  dailyLog: {
    object: "In_Form_Action__c",
    recordTypeDeveloperName: "Daily_Log",
    externalIdField: "Supstaff_Id__c",
    fields: {
      contact: "Contact__c",
      date: "Date__c",
      shift: "Shift__c",
      body: "Description__c",
      incident: "Incident__c",
      author: "Recorded_By__c",
    },
  },
};

function deepMerge<T>(base: T, override: unknown): T {
  if (!override || typeof override !== "object" || Array.isArray(override)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(override as Record<string, unknown>)) {
    const cur = out[k];
    out[k] =
      cur && typeof cur === "object" && !Array.isArray(cur) ? deepMerge(cur, v) : v;
  }
  return out as T;
}

const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Every configured name must be a plain API name: it's interpolated into SOQL. */
export function validateMapping(m: SalesforceMapping): SalesforceMapping {
  const names = [
    m.resident.object,
    m.resident.projectField,
    ...Object.values(m.resident.fields),
    m.dailyLog.object,
    m.dailyLog.recordTypeDeveloperName,
    m.dailyLog.externalIdField,
    ...Object.values(m.dailyLog.fields),
  ];
  for (const n of names) {
    if (!API_NAME.test(n)) throw new Error(`Invalid Salesforce API name in mapping: "${n}"`);
  }
  if (!/^v\d+\.\d+$/.test(m.apiVersion)) throw new Error(`Invalid apiVersion "${m.apiVersion}"`);
  return m;
}

export function loadMapping(json = process.env.SALESFORCE_MAPPING_JSON): SalesforceMapping {
  return validateMapping(json ? deepMerge(DEFAULT_MAPPING, JSON.parse(json)) : DEFAULT_MAPPING);
}

/** 15- or 18-character Salesforce record ID. */
export function isSalesforceId(v: string | null | undefined): v is string {
  return !!v && /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/.test(v);
}

export type SalesforceCredentials = {
  loginUrl: string;
  clientId: string;
  username: string;
  privateKey: string;
};

/**
 * Server-to-server auth: OAuth 2.0 JWT bearer flow with a connected app and a
 * dedicated, least-privilege integration user. No password is stored.
 */
export function loadCredentials(env = process.env): SalesforceCredentials | null {
  const { SALESFORCE_LOGIN_URL, SALESFORCE_CLIENT_ID, SALESFORCE_USERNAME } = env;
  const key = env.SALESFORCE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!SALESFORCE_CLIENT_ID || !SALESFORCE_USERNAME || !key) return null;
  return {
    loginUrl: (SALESFORCE_LOGIN_URL ?? "https://login.salesforce.com").replace(/\/$/, ""),
    clientId: SALESFORCE_CLIENT_ID,
    username: SALESFORCE_USERNAME,
    privateKey: key,
  };
}

export const SALESFORCE_ENABLED = () => loadCredentials() !== null;
