/**
 * HANDOVERS · Plain-text export ("Copy text for Salesforce")
 * Source under test: src/lib/handover-payload.ts (handoverToText, shiftLabel)
 * Tracker: docs/TESTING.md → "HO-TEXT-*"
 * The DB is mocked — only the pure text rendering is tested here.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ getDb: vi.fn() }));
vi.mock("@/db/schema", () => ({ handovers: {} }));

const { handoverToText, shiftLabel } = await import("@/lib/handover-payload");
type Payload = Parameters<typeof handoverToText>[0];

function payload(over: Partial<Payload> = {}): Payload {
  return {
    id: "h1",
    date: "2026-11-25",
    shift: "late",
    status: "draft",
    startedBy: "Amy Turner",
    contributors: ["Amy Turner"],
    submittedBy: null,
    submittedAt: null,
    generalNotes: null,
    site: { id: "s1", name: "Riverside House" },
    entries: [],
    addenda: [],
    ...over,
  };
}

const entry = (over: Partial<Payload["entries"][number]> = {}): Payload["entries"][number] => ({
  resident: "Aisha Bello",
  room: "2",
  narrative: null,
  moodObservations: null,
  tasksOutstanding: null,
  appointments: null,
  incidentFlag: false,
  ...over,
});

describe("HO-TEXT · shiftLabel", () => {
  it("HO-TEXT-01 maps shift codes to labels, falling back to the raw value", () => {
    expect(shiftLabel("early")).toBe("Early");
    expect(shiftLabel("night")).toBe("Night");
    expect(shiftLabel("weekend")).toBe("weekend");
  });
});

describe("HO-TEXT · handoverToText", () => {
  it("HO-TEXT-02 header: site, shift, long date, started by", () => {
    const text = handoverToText(payload());
    const lines = text.split("\n");
    expect(lines[0]).toBe("Riverside House — Late shift handover");
    expect(lines[1]).toMatch(/^Wednesday,? 25 November 2026$/); // comma varies by Node/ICU version
    expect(lines[2]).toBe("Started by Amy Turner");
  });

  it("HO-TEXT-03 contributors line only when more than one person contributed", () => {
    expect(handoverToText(payload())).not.toContain("Contributors:");
    expect(handoverToText(payload({ contributors: ["Amy Turner", "Ben Carter"] }))).toContain(
      "Contributors: Amy Turner, Ben Carter",
    );
  });

  it("HO-TEXT-04 submitted line includes the submitter", () => {
    const text = handoverToText(
      payload({ status: "submitted", submittedAt: "2026-11-25T21:30:00", submittedBy: "Ben Carter" }),
    );
    expect(text).toMatch(/^Submitted .* by Ben Carter$/m);
  });

  it("HO-TEXT-05 house notes block only when notes exist", () => {
    expect(handoverToText(payload())).not.toContain("HOUSE NOTES");
    expect(handoverToText(payload({ generalNotes: "Fire alarm test at 10" }))).toContain(
      "HOUSE NOTES\nFire alarm test at 10",
    );
  });

  it("HO-TEXT-06 resident line shows room and incident flag", () => {
    const text = handoverToText(payload({ entries: [entry({ incidentFlag: true, narrative: "Fall in hallway" })] }));
    expect(text).toContain("— Aisha Bello (Room 2)  [INCIDENT LOGGED]");
    expect(text).toContain("  How the shift went: Fall in hallway");
  });

  it("HO-TEXT-07 a resident with all four fields blank reads 'Nothing to report this shift.'", () => {
    expect(handoverToText(payload({ entries: [entry()] }))).toContain("  Nothing to report this shift.");
  });

  it("HO-TEXT-08 only filled-in fields are printed", () => {
    const text = handoverToText(payload({ entries: [entry({ appointments: "GP 10:00" })] }));
    expect(text).toContain("  Appointments: GP 10:00");
    expect(text).not.toContain("Mood / observations");
    expect(text).not.toContain("Nothing to report");
  });

  it("HO-TEXT-09 resident with no room omits the room bracket", () => {
    expect(handoverToText(payload({ entries: [entry({ room: null })] }))).toContain("— Aisha Bello\n");
  });

  it("HO-TEXT-10 addenda are listed under ADDED AFTERWARDS with author", () => {
    const text = handoverToText(
      payload({ addenda: [{ author: "Morgan Reid", at: "2026-11-26T08:00:00", body: "GP called back" }] }),
    );
    expect(text).toContain("ADDED AFTERWARDS");
    expect(text).toMatch(/— Morgan Reid, .*: GP called back/);
  });
});
