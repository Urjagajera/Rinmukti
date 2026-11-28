import { connect } from "../client";
import { migrate } from "../migrate";

const db = await connect();
try {
  const ran = await migrate(db);
  console.log(ran.length ? `Applied: ${ran.join(", ")}` : "Database is up to date.");
} finally {
  await db.close();
}
