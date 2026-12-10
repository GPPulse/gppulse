import { describe, expect, it } from "vitest";
import { inSendWindow, isFridayIssue, issueDateLabel, issueDay } from "../../supabase/functions/_shared/issue-day";

const day = (s: string) => issueDay(new Date(s)).toISOString().slice(0, 10);

describe("issueDay", () => {
  it("treats the Thursday evening build as Friday's issue", () => {
    expect(day("2026-11-19T21:50:00Z")).toBe("2026-11-20");
    expect(isFridayIssue(new Date("2026-11-19T22:53:00Z"))).toBe(true);
    expect(issueDateLabel(new Date("2026-11-19T21:50:00Z"))).toBe("Friday, November 20, 2026");
  });
  it("moves weekday evening builds to the next morning", () => {
    expect(day("2026-11-23T22:35:00Z")).toBe("2026-11-24");
    expect(isFridayIssue(new Date("2026-11-23T22:35:00Z"))).toBe(false);
  });
  it("rolls weekend builds to Monday", () => {
    expect(day("2026-11-22T22:27:00Z")).toBe("2026-11-23");
    expect(day("2026-11-20T22:00:00Z")).toBe("2026-11-23");
    expect(day("2026-11-21T14:00:00Z")).toBe("2026-11-23");
  });
  it("keeps a morning rebuild on the same day", () => {
    expect(day("2026-11-20T14:00:00Z")).toBe("2026-11-20");
  });
  it("uses New York time, in summer and across the UTC date line", () => {
    expect(day("2026-07-09T21:50:00Z")).toBe("2026-07-10");
    expect(day("2026-11-20T02:00:00Z")).toBe("2026-11-20");
  });
});

describe("inSendWindow", () => {
  it("is open for the morning send and its fallbacks", () => {
    expect(inSendWindow(new Date("2026-12-10T10:50:00Z"))).toBe(true); // 4:50am CST
    expect(inSendWindow(new Date("2026-12-10T11:55:00Z"))).toBe(true); // 5:55am CST
    expect(inSendWindow(new Date("2026-12-10T13:00:00Z"))).toBe(true); // 7:00am CST
    expect(inSendWindow(new Date("2026-07-09T09:50:00Z"))).toBe(true); // 4:50am CDT
  });
  it("is shut when the morning cron fires in the evening", () => {
    expect(inSendWindow(new Date("2026-12-10T01:08:54Z"))).toBe(false); // 7:08pm CST, the Dec 9 run
    expect(inSendWindow(new Date("2026-12-08T22:06:00Z"))).toBe(false); // 4:06pm CST, the Dec 8 run
    expect(inSendWindow(new Date("2026-12-10T17:00:00Z"))).toBe(false); // 11am CST
    expect(inSendWindow(new Date("2026-12-10T08:30:00Z"))).toBe(false); // 2:30am CST
  });
});
