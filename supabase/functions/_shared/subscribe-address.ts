// Mail sent here subscribes the sender (inbound-email/subscribe.ts). The same address is written in
// src/lib/site.ts and api/_lib/core.js; src/test/subscribe-by-email.test.ts keeps the three equal.
export const SUBSCRIBE_ADDRESS = "subscribe@in.thegppulse.com";
export const SUBSCRIBE_MAILTO = `mailto:${SUBSCRIBE_ADDRESS}?subject=Subscribe`;
