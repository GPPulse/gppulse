// What to do with mail that arrives at the desk address (the letter's reply-to).

export type DeskAction = "forward" | "unsubscribe" | "drop";

const header = (h: Record<string, unknown>, name: string) =>
  String(Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1] ?? "").toLowerCase();

export function deskAction(m: { from: string; subject: string; headers: Record<string, unknown> }): DeskAction {
  const from = m.from.toLowerCase();
  const subject = m.subject.trim();
  // The mailto: half of List-Unsubscribe sends a message whose subject is "unsubscribe".
  if (/^(re:\s*)?(please\s+)?unsubscribe( me)?[.!]?$/i.test(subject)) return "unsubscribe";
  // Out-of-office notes, bounces and other machines: nobody needs these passed on.
  const auto = header(m.headers, "auto-submitted");
  if (auto && auto !== "no") return "drop";
  if (header(m.headers, "x-autoreply") || header(m.headers, "x-autorespond") || /auto_reply|bulk|junk/.test(header(m.headers, "precedence"))) return "drop";
  if (/^(mailer-daemon|postmaster|no-?reply|donotreply|bounces?)@/.test(from) || /@(.*\.)?thegppulse\.com$/.test(from)) return "drop";
  if (/^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|autoreply|undeliverable|delivery status notification|mail delivery (failed|subsystem))/i.test(subject)) return "drop";
  return "forward";
}
