import { loadDotEnv } from "@rinmukti/db";
import { providerConfig, providerSummary } from "./providerConfig";

loadDotEnv();
try {
  console.log(providerSummary(providerConfig(process.env)));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid provider configuration");
  process.exitCode = 1;
}
