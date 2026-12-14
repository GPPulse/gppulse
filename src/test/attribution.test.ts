import { describe, expect, it } from "vitest";
import { campaignTag, channelOf, sourceWithCampaign } from "@/lib/attribution";

describe("signup attribution", () => {
  it("reads the campaign off the link", () => {
    expect(campaignTag("?utm_source=LinkedIn&utm_medium=paid&utm_campaign=LMM Deals #1")).toBe("linkedin:lmm-deals-1");
    expect(campaignTag("?utm_source=x")).toBe("x");
    expect(campaignTag("?ref=abc")).toBe("");
  });
  it("fits the form and the campaign inside what the server keeps", () => {
    expect(sourceWithCampaign("hero", "linkedin:lmm-deals")).toBe("hero|linkedin:lmm-deals");
    expect(sourceWithCampaign("hero", "")).toBe("hero");
    expect(sourceWithCampaign("a-very-long-form-name-indeed", "x".repeat(24) + ":" + "y".repeat(24)).length).toBeLessThanOrEqual(60);
  });
  it("names the channel of a stored source", () => {
    expect(channelOf("hero|linkedin:lmm-deals")).toBe("linkedin");
    expect(channelOf("firm-page|google")).toBe("google");
    expect(channelOf("hero")).toBe("direct / untagged");
    expect(channelOf(null)).toBe("direct / untagged");
    expect(channelOf("tip")).toBe("tip");
  });
  it("cannot be used to write markup into the source", () => {
    expect(campaignTag("?utm_source=<script>&utm_campaign=a|b:c")).toBe("script:a-b-c");
  });
});
