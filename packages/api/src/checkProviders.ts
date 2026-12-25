import { loadDotEnv } from "@rinmukti/db";
import { emailConfig } from "./email";
import { providerConfig, providerSummary } from "./providerConfig";

loadDotEnv();
try {
  console.log(providerSummary(providerConfig(process.env)));
  const email = emailConfig(process.env);
  console.log(!email ? "Email off" : `Email Resend | ${email.everyone ? "every buyer" : `${email.recipients.size} approved address(es)`} | delivery reports ${email.webhookSecret ? "on" : "off"}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid provider configuration");
  process.exitCode = 1;
}
