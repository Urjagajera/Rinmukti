import { parseArgs } from "node:util";
import { formatInr, type Channel } from "@rinmukti/core";
import { connect } from "../client";
import { migrate } from "../migrate";
import { getWorkQueue, scoreCases } from "../scoring";

const { values } = parseArgs({
  options: {
    rescore: { type: "boolean", default: false },
    channel: { type: "string" },
    branch: { type: "string" },
    limit: { type: "string", default: "10" },
  },
});

const db = await connect();
try {
  await migrate(db);
  if (values.rescore) {
    const n = await db.transaction((tx) => scoreCases(tx));
    console.log(`Rescored ${n} open cases.\n`);
  }
  const channel = values.channel?.toUpperCase() as Channel | undefined;
  const queue = await getWorkQueue(db, { channel, branchCode: values.branch?.toUpperCase(), limit: Number(values.limit) });
  const counts = await db.query<{ channel: string; band: string; n: number }>(
    `select channel::text, risk_band::text as band, count(*)::int as n from cases
      where status not in ('paid','closed') group by 1, 2 order by 1, 2`,
  );
  console.log("Open cases by channel and risk band:");
  for (const c of counts.rows) console.log(`  ${c.channel.padEnd(8)} ${c.band.padEnd(7)} ${c.n}`);
  console.log(`\nTop ${queue.length} in work queue${channel ? ` (${channel})` : ""}:`);
  queue.forEach((q, i) => {
    console.log(
      `${String(i + 1).padStart(2)}. P${q.priority.toFixed(1).padStart(5)} | risk ${q.riskScore.toFixed(1).padStart(4)} ${q.riskBand.padEnd(6)} | ${q.channel.padEnd(7)} | ${q.accountNumber} ${q.borrowerName} (${q.city}) | ${q.dpd} DPD ${q.smaBucket} | ₹${formatInr(q.overdueAmount)}`,
    );
    console.log(`      why: ${[...q.reasons, ...q.boosts].map((r) => `${r.text} (+${r.points})`).join("; ")}`);
  });
} finally {
  await db.close();
}
