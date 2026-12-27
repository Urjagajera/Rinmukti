import type { Role } from "../../../packages/core/src/roles";
import type { Key } from "./i18n";

/** `at` lists what to point at; the first one on screen is used. With none, the step still reads on its own. */
export interface TourStep { title: Key; text: Key; at: string[] }

const spot = (name: string) => `[data-tour=${name}]`;
/** On a small screen the menu is closed, so the menu button is pointed at instead. */
const menu = (href: string) => [`.desktop-rail a[href="${href}"]`, spot("menu")];
const find: TourStep = { title: "Find anything", text: "Search by buyer, bill number or page.", at: [".find"] };

export function tourSteps(role: Role, hasBills: boolean): TourStep[] {
  if (role === "ACCOUNTANT") return [
    { title: "Add your bills", text: "Upload a file from Tally, Zoho Books or Excel, scan a bill, or type one in. A file is checked before anything is saved.", at: [spot("upload")] },
    { title: "Payments that came in", text: "The latest payments are listed here. A bill paid through its payment link is marked paid by itself.", at: [spot("payments")] },
    { title: "What is still owed", text: "Choose a number to see the bills behind it. To fix a mistake in an unpaid bill, open it and correct it.", at: [spot("metrics")] },
    { title: "Keep cash up to date", text: "Enter the bank balance and coming payments. Rinmukti uses them to warn before money runs short.", at: menu("/cash") },
    find,
  ];
  if (role === "COLLECTIONS") return [
    { title: "Who to call today", text: "Start here each day. When reminders are not enough, the buyer appears here with the amount and phone number.", at: [spot("calls")] },
    { title: "Promises and call-backs", text: "Dates buyers agreed to, installments and open disputes, up to 7 days ahead.", at: [spot("agreed")] },
    { title: "Know the buyer first", text: "Before you call, open the buyer to see their bills, payments and messages.", at: menu("/buyers") },
    { title: "Write down what happened", text: "In Calls, mark a call done with a short note. It is kept under your name.", at: menu("/tasks") },
    find,
  ];
  if (role === "VIEWER") return [
    { title: "The whole picture", text: "What is owed, what is late and what came in. Choose a number to see the bills behind it.", at: [spot("metrics")] },
    { title: "Likely to be late", text: "Bills that buyers may pay late, with the main reason for each.", at: [spot("risk")] },
    { title: "Cash forecast", text: "See whether money may run short in the coming weeks.", at: menu("/cash") },
    { title: "Safe to explore", text: "Look around freely. You cannot change the books or contact a buyer by mistake.", at: [] },
    find,
  ];
  const cash: TourStep = { title: "Cash and risk", text: "Enter your bank balance and Rinmukti warns you before money runs short. It also marks the bills likely to be paid late.", at: [spot("cash"), ...menu("/cash")] };
  const owed: TourStep = { title: "What you are owed", text: "What is owed, what is late and what came in. Choose a number to see the bills behind it.", at: [spot("metrics")] };
  const start: TourStep = { title: "Start here", text: "These steps fill this page. Until then the numbers stay at zero.", at: [spot("start")] };
  return [
    ...(hasBills ? [cash, owed] : [start, cash]),
    { title: "Who to call today", text: "When reminders are not enough, the buyer appears here with the amount and phone number.", at: [spot("calls")] },
    { title: "You set the rules", text: "No reminder goes to a buyer before you approve your rules. Change the hours, days and tone in Settings.", at: menu("/settings") },
    { title: "Bring in your team", text: "Invite an accountant, someone for calls or a viewer. Each has their own sign-in and sees what their role allows.", at: menu("/team") },
  ];
}
