import { describe, expect, it } from "vitest";
import {
  contactToResident,
  planResidentSync,
  residentSoql,
  type LocalResident,
  type SfResident,
} from "@/lib/salesforce/resident-sync";
import { DEFAULT_MAPPING, loadMapping } from "@/lib/salesforce/config";

const sfR = (id: string, o: Partial<SfResident> = {}): SfResident => ({
  salesforceId: id,
  firstName: "Ann",
  lastName: "Bell",
  preferredName: null,
  room: "1",
  dateOfBirth: "1950-01-01",
  admissionDate: null,
  ...o,
});
const local = (id: string, o: Partial<LocalResident> = {}): LocalResident => ({
  id,
  salesforceId: null,
  status: "active",
  firstName: "Ann",
  lastName: "Bell",
  preferredName: null,
  room: "1",
  dateOfBirth: "1950-01-01",
  admissionDate: null,
  ...o,
});

describe("planResidentSync", () => {
  it("SF-01 new admission in Salesforce → created", () => {
    const plan = planResidentSync([sfR("003A00000000001")], []);
    expect(plan.create.map((c) => c.salesforceId)).toEqual(["003A00000000001"]);
  });

  it("SF-02 room move → only the changed field is updated", () => {
    const plan = planResidentSync(
      [sfR("003A00000000001", { room: "7" })],
      [local("r1", { salesforceId: "003A00000000001" })],
    );
    expect(plan.update).toEqual([{ id: "r1", changes: { room: "7" } }]);
  });

  it("SF-03 no changes → nothing to do", () => {
    const plan = planResidentSync([sfR("003A00000000001")], [local("r1", { salesforceId: "003A00000000001" })]);
    expect(plan.update).toEqual([]);
    expect(plan.create).toEqual([]);
  });

  it("SF-04 discharged / moved project (missing from snapshot) → archived, never deleted", () => {
    const plan = planResidentSync(
      [sfR("003A00000000001"), sfR("003A00000000002", { firstName: "Bo" }), sfR("003A00000000003", { firstName: "Cy" })],
      [
        local("r1", { salesforceId: "003A00000000001" }),
        local("r2", { salesforceId: "003A00000000002", firstName: "Bo" }),
        local("r3", { salesforceId: "003A00000000003", firstName: "Cy" }),
        local("r4", { salesforceId: "003A00000000004", firstName: "Di" }),
      ],
    );
    expect(plan.discharge).toEqual(["r4"]);
  });

  it("SF-05 readmitted → reactivated", () => {
    const plan = planResidentSync(
      [sfR("003A00000000001")],
      [local("r1", { salesforceId: "003A00000000001", status: "discharged" })],
    );
    expect(plan.update[0]).toMatchObject({ id: "r1", reactivate: true });
  });

  it("SF-06 Contact with no first name → skipped and reported, not created", () => {
    const plan = planResidentSync([sfR("003A00000000001", { firstName: null })], []);
    expect(plan.create).toEqual([]);
    expect(plan.skipped[0].salesforceId).toBe("003A00000000001");
  });

  it("SF-07 two people with the same name are told apart by Salesforce ID", () => {
    const plan = planResidentSync(
      [sfR("003A00000000001", { room: "1" }), sfR("003A00000000002", { room: "2" })],
      [
        local("r1", { salesforceId: "003A00000000001", room: "1" }),
        local("r2", { salesforceId: "003A00000000002", room: "2" }),
      ],
    );
    expect(plan.update).toEqual([]);
    expect(plan.create).toEqual([]);
  });

  it("SF-08 hand-entered resident linked on exact unique match (name + DOB, any case)", () => {
    const plan = planResidentSync([sfR("003A00000000001", { room: "9" })], [local("r1", { firstName: "ann", room: "1" })]);
    expect(plan.update).toEqual([
      { id: "r1", changes: { firstName: "Ann", room: "9" }, link: "003A00000000001" },
    ]);
    expect(plan.unlinkedManual).toEqual([]);
  });

  it("SF-09 ambiguous hand-entered match (two candidates) → no link, new resident, both reported", () => {
    const plan = planResidentSync([sfR("003A00000000001")], [local("r1"), local("r2")]);
    expect(plan.create).toHaveLength(1);
    expect(plan.unlinkedManual.sort()).toEqual(["r1", "r2"]);
  });

  it("SF-10 no DOB on either side → never linked by name alone", () => {
    const plan = planResidentSync([sfR("003A00000000001", { dateOfBirth: null })], [local("r1", { dateOfBirth: null })]);
    expect(plan.update).toEqual([]);
    expect(plan.create).toHaveLength(1);
  });

  it("SF-11 guard: empty snapshot never discharges (wrong project / revoked access)", () => {
    const plan = planResidentSync([], [local("r1", { salesforceId: "003A00000000001" })]);
    expect(plan.discharge).toEqual([]);
    expect(plan.dischargeBlocked).toMatch(/not discharging/);
  });

  it("SF-12 guard: most residents vanishing at once is held, not applied", () => {
    const linked = ["1", "2", "3", "4"].map((n) => local(`r${n}`, { salesforceId: `003A0000000000${n}`, firstName: `P${n}` }));
    const plan = planResidentSync([sfR("003A00000000001", { firstName: "P1" })], linked);
    expect(plan.discharge).toEqual([]);
    expect(plan.dischargeBlocked).toBeDefined();
  });
});

describe("mapping and SOQL", () => {
  it("maps Contact fields by configured API names and trims dates", () => {
    const r = contactToResident(
      { Id: "003A00000000001", FirstName: " Ann ", LastName: "Bell", Room_Number__c: 12, Birthdate: "1950-01-01T00:00:00.000Z" },
      DEFAULT_MAPPING.resident.fields,
    );
    expect(r).toMatchObject({ firstName: "Ann", room: "12", dateOfBirth: "1950-01-01", preferredName: null });
  });

  it("fetches only the mapped fields, scoped to one project (data minimisation)", () => {
    const q = residentSoql(DEFAULT_MAPPING, "a0B000000000001AAA");
    expect(q).toBe(
      "SELECT Id, FirstName, LastName, Preferred_Name__c, Room_Number__c, Birthdate, Move_In_Date__c FROM Contact WHERE Project__c = 'a0B000000000001AAA'",
    );
  });

  it("refuses a project ID that isn't a Salesforce ID (SOQL injection)", () => {
    expect(() => residentSoql(DEFAULT_MAPPING, "x' OR Name != '")).toThrow();
  });

  it("per-deployment overrides via SALESFORCE_MAPPING_JSON, validated", () => {
    const m = loadMapping('{"resident":{"projectField":"Service__c"}}');
    expect(m.resident.projectField).toBe("Service__c");
    expect(m.resident.fields.lastName).toBe("LastName");
    expect(() => loadMapping('{"resident":{"projectField":"Bad Field;"}}')).toThrow();
  });
});
