/** M57: what is known about one reminder or call, in plain words, and the next safe thing to do. */

export const DELIVERY_GROUPS = ["scheduled", "simulated", "sent", "delivered", "failed", "unknown", "stopped"] as const;
export type DeliveryGroup = (typeof DELIVERY_GROUPS)[number];
export type DeliveryKind = "planned" | "message" | "call";
/** Something about the bills or the buyer that decides the next step whatever happened to the message. */
export type DeliveryBlocker = "paid" | "disputed" | "promised" | "opted_out" | null;

export interface DeliveryFacts {
  kind: DeliveryKind;
  /** A message's delivery, a call's state, or a finished live call's result. */
  state: string;
  note?: string | null;
  blocker?: DeliveryBlocker;
  /** When it is tried next, already written out for a person. */
  nextAt?: string | null;
  /** A person already asked for it to be planned again. */
  retried?: boolean;
}
export interface DeliveryText { group: DeliveryGroup; label: string; next: string | null }

const CALL_ENDED = "Twilio · ";
/** A finished live call's own result ("no-answer"), or its state. Older code kept the result only in the reason. */
export const callState = (state: string, reason: string | null) => (reason?.startsWith(CALL_ENDED) ? reason.slice(CALL_ENDED.length) : state);

const after = (f: DeliveryFacts, text: string) => (f.nextAt ? `${text} Next try after ${f.nextAt}.` : text);

function message(f: DeliveryFacts): DeliveryText {
  switch (f.state) {
    case "simulated": return { group: "simulated", label: "Simulated, not sent", next: "The buyer did not get this. Call them, or send it from your own WhatsApp." };
    case "sending": return { group: "sent", label: "Sending", next: after(f, f.note === "contact_hours" ? "Waiting for allowed hours." : "Not confirmed yet. Wait.") };
    case "submitted": return { group: "sent", label: "Sent, not confirmed", next: "The email service took it. Wait for the buyer’s mail server to confirm." };
    case "delivered": return { group: "delivered", label: "Delivered", next: "It reached the buyer’s mail server. Give them time to pay." };
    case "bounced": return { group: "failed", label: "Not delivered",
      next: f.note === "temporary" ? "The buyer’s mail server refused it this time. Call them, or try again."
        : f.note === "permanent" ? "This address does not work. Ask the buyer for the right one."
        : "The buyer’s mail server refused it. Check the address with them." };
    case "complained": return { group: "failed", label: "Marked as spam", next: "All reminders to this buyer have stopped. Call them instead." };
    case "failed": return { group: "failed", label: "Not sent",
      next: f.note === "sender_not_allowed" ? "The email service refused our sending address. Tell whoever runs the server."
        : f.note === "gave_up" ? "The email service was busy every time. Try again, or call the buyer."
        : "The email service refused it. Check the buyer’s address, or call them." };
    case "cancelled": return { group: "stopped", label: "Not sent, no longer needed", next: null };
    default: return { group: "unknown", label: "Not sure it was sent", next: "The email service gave no clear answer. Ask the buyer before sending another." };
  }
}

function call(f: DeliveryFacts): DeliveryText {
  switch (f.state) {
    case "scheduled": return { group: "scheduled", label: "Call scheduled", next: f.nextAt ? `Planned for ${f.nextAt}.` : null };
    case "simulated": return { group: "simulated", label: "Practice call, nobody was called", next: "Record the practice reply, or call the buyer yourself." };
    case "closed": return { group: "simulated", label: "Practice call finished", next: "Nobody’s phone rang. Call the buyer yourself if it matters." };
    case "dialing": return { group: "sent", label: "Calling, no result yet", next: "Wait for the result before calling again." };
    case "completed": return { group: "delivered", label: "Call answered", next: "A machine can answer too. If they pressed no key, call them yourself." };
    case "busy": return { group: "failed", label: "Line was busy", next: "They did not hear the reminder. Call later." };
    case "no-answer": return { group: "failed", label: "Nobody answered", next: "They did not hear the reminder. Call later." };
    case "canceled": return { group: "failed", label: "Call ended before it was answered", next: "They did not hear the reminder. Call them yourself." };
    case "failed": return { group: "failed", label: "Call could not connect", next: "Check the phone number with the buyer." };
    case "rejected": return { group: "failed", label: "Call not placed", next: "Twilio refused it. Check the number, or tell whoever runs the server." };
    case "skipped": return { group: "stopped", label: "Call not placed, rules did not allow it", next: null };
    case "cancelled": return { group: "stopped", label: "Call cancelled", next: null };
    default: return { group: "unknown", label: "Not sure the call went through", next: "Twilio gave no result. Ask the buyer before calling again." };
  }
}

export function describeDelivery(f: DeliveryFacts): DeliveryText {
  const d: DeliveryText = f.kind === "message" ? message(f) : f.kind === "call" ? call(f)
    : { group: "scheduled", label: "Planned", next: f.note ? `Waiting: ${f.note}.` : "Goes out when it is due, within your rules." };
  if (d.group === "stopped" || f.state === "complained") return d;
  switch (f.blocker) {
    case "paid": return { ...d, next: "The bills in it are paid. Nothing to do." };
    case "opted_out": return { ...d, next: "The buyer asked for no reminders. Do not send another." };
    case "disputed": return { ...d, next: "A bill in it is disputed. Settle that before reminding again." };
    case "promised": return { ...d, next: "The buyer promised a date. Wait until then." };
  }
  return f.retried ? { ...d, next: "Planned again. It goes out with the next run, within your rules." } : d;
}

/** One line of the history. */
export function describeEvent(kind: DeliveryKind, state: string, note: string | null, nextAt: string | null): string {
  const next = nextAt ? ` Next try after ${nextAt}.` : "";
  if (kind === "message") {
    if (state === "sending") return "Saved, ready to send";
    if (state === "attempt") return `Try ${note} started`;
    if (state === "requested") return "Asked to plan it again";
    if (state === "opened") return "Buyer opened the payment link";
    if (state === "retry") return ({ contact_hours: "Held until allowed hours.", busy: "The email service was busy. Not sent." }[note ?? ""] ?? "No clear answer from the email service.") + next;
    if (state === "submitted") return "The email service took it";
  } else {
    if (state === "scheduled") return `Scheduled${nextAt ? ` for ${nextAt}` : ""}`;
    if (state === "reply") return `Buyer’s reply: ${(note ?? "").replaceAll("_", " ")}`;
    if (state === "dialing") return note?.startsWith("Accepted") ? "Twilio took the call" : note ? "No clear answer from Twilio" : "Call started";
    if (state === "closed" && note) return `Practice reply: ${note.replaceAll("_", " ")}`;
    if ((state === "skipped" || state === "cancelled") && note) return `${describeDelivery({ kind, state }).label}: ${note}`;
  }
  return describeDelivery({ kind, state, note }).label;
}
