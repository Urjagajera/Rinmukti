import Link from "next/link";
import { ist } from "@/lib/format";
import { ownerGet } from "@/lib/ownerApi";
import type { Integration, IntegrationState } from "../../../../../../packages/api/src/integrations";

const AREA: Record<Integration["area"], string> = {
  payments: "Online payments", whatsapp: "WhatsApp and SMS reminders", voice: "Voice calls", schedule: "Automatic reminders and briefings", ai: "AI question matching",
};
const STATE: Record<IntegrationState, { label: string; level: string }> = {
  configured: { label: "Working", level: "good" }, simulated: { label: "Simulated", level: "off" }, unverified: { label: "Not verified", level: "warning" },
  disabled: { label: "Off", level: "off" }, failing: { label: "Needs attention", level: "critical" },
};

export default async function IntegrationsPage() {
  const { integrations } = await ownerGet<{ integrations: Integration[] }>("/api/owner/integrations");
  return (
    <>
      <p className="crumb"><Link href="/settings">Settings</Link> / Connections</p>
      <div className="topbar"><div><h1>Connections</h1>
        <p className="sub">What is live and what is simulated. Keys stay on the server and are changed there.</p></div></div>
      <ul className="connections">
        {integrations.map((i) => <li key={i.area} className="card">
          <div className="section-title"><h2>{AREA[i.area]}</h2>
            <span className={`status ${STATE[i.state].level}`}><span className="dot" aria-hidden/>{STATE[i.state].label}</span></div>
          <p>{i.detail}</p>
          {i.lastSeen && <p className="hint">Last recorded {ist(i.lastSeen)} IST</p>}
        </li>)}
      </ul>
      <p className="hint">“Working” means a real event from that service has been recorded. Having keys set up is not enough.</p>
    </>
  );
}
