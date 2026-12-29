/**
 * M75: the three-minute demo, ready to show. See docs/demo-script.md.
 *   npm run demo            then, in another terminal: npm run dashboard
 *   npm run demo -- trade   the trade credit walkthrough instead, see docs/trade-credit-walkthrough.md
 * Everything is made up and lives in memory: stop it and it is gone, start it again and the story is back at the beginning.
 * It reads no .env file, so it cannot reach a real database, payment account, email or phone service.
 */
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import { serve } from "@hono/node-server";
import { fromPglite, migrate, mockGateway } from "@rinmukti/db";
import { createApp } from "./app";
import { buildDemoStory, DEMO_LOGIN } from "./demoStory";
import { buildTradeStory, TRADE_LOGIN } from "./tradeStory";

const port = Number(process.env.PORT) || 8787;
// The address a phone on the same Wi-Fi can open. Without a network the whole demo still runs on this computer.
const ip = Object.values(networkInterfaces()).flat().find((n) => n && n.family === "IPv4" && !n.internal)?.address;
const publicBaseUrl = `http://${ip ?? "localhost"}:${port}`;

const db = fromPglite(new PGlite());
await migrate(db);
const trade = process.argv.includes("trade");
const app = createApp({ db, env: {}, authSecret: randomBytes(32), gateway: mockGateway({ publicBaseUrl }), publicBaseUrl });

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const ready = (text: string) => serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => console.log(text));
if (trade) {
  const story = await buildTradeStory(db, new Date()), { costOn, restOn } = story.order;
  ready(`
The trade credit walkthrough is ready. All names and money are made up, and payments are simulated.

  Owner      http://localhost:3000/login   code ${TRADE_LOGIN.code}, PIN ${TRADE_LOGIN.pin}
  Buyer      ${publicBaseUrl}${story.buyerPage}

  Order      Om Textiles wants goods for ₹1,00,000. They owe ₹1,80,000 and their limit is ₹2,00,000.
  Goods      cost ₹60,000 on ${day(costOn)}. The rest of the order is paid on ${day(restOn)}.
  Bank       ₹30,000, and ₹10,000 of it should stay.

Press Ctrl+C to stop. Starting it again resets the story.`);
} else {
  const story = await buildDemoStory(db, new Date(), publicBaseUrl);
  ready(`
The demo is ready. All names and money are made up, and payments are simulated.

  Owner      http://localhost:3000/login   code ${DEMO_LOGIN.code}, PIN ${DEMO_LOGIN.pin}
  Buyer      ${publicBaseUrl}${story.buyerPage}

  Staff pay  ₹1,20,000 on ${day(story.payroll)}. The bank has ₹70,000, and ₹10,000 of it should stay.
  Mehta      offers ₹20,000 on ${day(story.first)} and ₹1,80,000 on ${day(story.second)}.
  Ask for    ₹60,000 on ${day(story.first)} and ₹1,40,000 on ${day(story.second)}.

Press Ctrl+C to stop. Starting it again resets the story.`);
}
