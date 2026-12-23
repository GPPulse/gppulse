import { describe, expect, it } from "vitest";
import { firstNameOf, senderProven, subscribeAction } from "../../supabase/functions/inbound-email/subscribe";
import { SUBSCRIBE_ADDRESS } from "../../supabase/functions/_shared/subscribe-address";
import { SITE } from "@/lib/site";
import { SITE as SERVER_SITE, forwardBlock, signupBox } from "../../api/_lib/core.js";

const from = "jane@acmecapital.com";
const auth = (v: string) => ({ "authentication-results": `mx.example; ${v}` });
const good = auth("spf=pass smtp.mailfrom=jane@acmecapital.com; dkim=pass header.d=acmecapital.com; dmarc=pass header.from=acmecapital.com");
const act = (subject: string, text = "", headers: Record<string, unknown> = good) => subscribeAction({ from, subject, text, headers });

describe("subscribe by email", () => {
  it("accepts a blank email, a subject alone, or a plain request", () => {
    expect(act("")).toBe("subscribe");
    expect(act("(no subject)", "Jane Doe\nPartner, Acme Capital")).toBe("subscribe");
    expect(act("Subscribe", "Jane Doe\nPartner")).toBe("subscribe");
    expect(act("Hello", "Please add me to the list")).toBe("subscribe");
    expect(act("Subscribe", "Confidential. To unsubscribe from Acme mail, click here.")).toBe("subscribe");
  });
  it("honors a request to leave", () => {
    expect(act("unsubscribe")).toBe("unsubscribe");
    expect(act("", "please remove me")).toBe("unsubscribe");
  });
  it("never signs up a sender the mail host could not prove", () => {
    expect(act("Subscribe", "", auth("spf=pass smtp.mailfrom=x@evil.com; dkim=none; dmarc=fail header.from=acmecapital.com"))).toBe("review");
    expect(act("Subscribe", "", auth("spf=pass smtp.mailfrom=x@evil.com; dkim=pass header.d=evil.com; dmarc=none"))).toBe("review");
    expect(act("Subscribe", "", {})).toBe("review");
  });
  it("takes an aligned pass when the firm publishes no DMARC record", () => {
    expect(senderProven(from, auth("spf=pass smtp.mailfrom=jane@acmecapital.com; dkim=none; dmarc=none"))).toBe(true);
    expect(senderProven(from, auth("dkim=pass header.d=notacmecapital.com; dmarc=none"))).toBe(false);
  });
  it("trusts only the newest result when a forged one is added", () => {
    expect(senderProven(from, { "Authentication-Results": ["mx; dmarc=fail header.from=acmecapital.com", "mx; dmarc=pass header.from=acmecapital.com"] })).toBe(false);
  });
  it("drops machines and mailing lists, and sends pitches to the editor", () => {
    expect(act("Automatic reply: Subscribe")).toBe("drop");
    expect(act("Subscribe now", "x", { ...good, "List-Unsubscribe": "<https://x>" })).toBe("drop");
    expect(act("SEO for your site", "We can rank you first")).toBe("review");
  });
  it("greets by first name only when it is plainly one", () => {
    expect(firstNameOf("Jane Doe")).toBe("Jane");
    expect(firstNameOf("Doe, Jane")).toBe("Jane");
    expect(firstNameOf("jane@acmecapital.com")).toBeNull();
    expect(firstNameOf("Info")).toBeNull();
  });
  it("prints one address everywhere", () => {
    expect(SITE.subscribeEmail).toBe(SUBSCRIBE_ADDRESS);
    expect(SERVER_SITE.subscribeEmail).toBe(SUBSCRIBE_ADDRESS);
    expect(signupBox()).toContain(`mailto:${SUBSCRIBE_ADDRESS}`);
    expect(decodeURIComponent(forwardBlock("/deals", "Deals"))).toContain(SUBSCRIBE_ADDRESS);
  });
});
