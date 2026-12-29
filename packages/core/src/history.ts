/** M82: Change history. One row per kind of entry in the audit log: its group, then the sentence in English, Hindi and Gujarati. */
import type { Lang } from "./words";

export const HISTORY_GROUPS = ["bills", "payments", "reminders", "agreements", "buyers", "cash", "account"] as const;
export type HistoryGroup = (typeof HISTORY_GROUPS)[number];
type Line = readonly [group: HistoryGroup, en: string, hi: string, gu: string];

const SPOKE: Line = ["reminders", "Buyer spoke on the voice call", "ख़रीदार ने वॉइस कॉल पर जवाब दिया", "ખરીદદારે વૉઇસ કૉલ પર જવાબ આપ્યો"];

export const HISTORY_LINES: Record<string, Line> = {
  "invoice_intake.batch": ["bills", "Bills imported from {file}: {created} new, {updated} updated, {rejected} not imported", "{file} से बिल आए: {created} नए, {updated} बदले, {rejected} नहीं आए", "{file} માંથી બિલ આવ્યાં: {created} નવાં, {updated} બદલાયાં, {rejected} ન આવ્યાં"],
  "invoice.corrected": ["bills", "Bill corrected", "बिल सुधारा गया", "બિલ સુધારાયું"],
  "delivery.attached": ["bills", "Proof file attached to the bill", "बिल के साथ सबूत की फ़ाइल जोड़ी गई", "બિલ સાથે પુરાવાની ફાઇલ જોડાઈ"],
  "books.kept": ["bills", "Kept the bill as it is here, although the accounting software differs", "अकाउंटिंग सॉफ़्टवेयर से अलग होने पर भी बिल यहाँ जैसा था वैसा रखा गया", "એકાઉન્ટિંગ સૉફ્ટવેરથી અલગ હોવા છતાં બિલ અહીં જેમ હતું તેમ રખાયું"],

  "invoice_payment_link.created": ["payments", "Payment link of {amount} created", "{amount} का भुगतान लिंक बना", "{amount} ની ચુકવણી લિંક બની"],
  "invoice_payment.confirmed": ["payments", "Online payment of {amount} received, receipt {receipt}", "{amount} का ऑनलाइन भुगतान मिला, रसीद {receipt}", "{amount} ની ઑનલાઇન ચુકવણી મળી, રસીદ {receipt}"],
  "offline_payment.recorded": ["payments", "Cash or bank payment of {amount} recorded", "{amount} का नकद या बैंक भुगतान दर्ज हुआ", "{amount} ની રોકડ કે બૅન્ક ચુકવણી નોંધાઈ"],
  "offline_payment.undone": ["payments", "Recorded payment of {amount} undone", "{amount} का दर्ज भुगतान वापस लिया गया", "{amount} ની નોંધાયેલી ચુકવણી પાછી લેવાઈ"],
  "payment_proof.sent": ["payments", "Buyer sent proof of a payment of {amount}", "ख़रीदार ने {amount} के भुगतान का सबूत भेजा", "ખરીદદારે {amount} ની ચુકવણીનો પુરાવો મોકલ્યો"],
  "payment_proof.verified": ["payments", "Buyer's payment of {amount} checked and signed", "ख़रीदार का {amount} का भुगतान जाँचकर हस्ताक्षर किए गए", "ખરીદદારની {amount} ની ચુકવણી તપાસીને સહી કરાઈ"],
  "payment_proof.refused": ["payments", "Proof of payment not accepted", "भुगतान का सबूत स्वीकार नहीं हुआ", "ચુકવણીનો પુરાવો સ્વીકારાયો નહીં"],
  "promise.made": ["payments", "Buyer promised to pay by {date}", "ख़रीदार ने {date} तक भुगतान का वादा किया", "ખરીદદારે {date} સુધીમાં ચુકવવાનું વચન આપ્યું"],
  "promise.kept": ["payments", "Buyer paid by the promised date, {date}", "ख़रीदार ने वादे की तारीख़ {date} तक भुगतान किया", "ખરીદદારે વચનની તારીખ {date} સુધીમાં ચુકવ્યું"],
  "promise.broken": ["payments", "Buyer did not pay by the promised date, {date}", "ख़रीदार ने वादे की तारीख़ {date} तक भुगतान नहीं किया", "ખરીદદારે વચનની તારીખ {date} સુધીમાં ચુકવ્યું નહીં"],

  "reminder.sent": ["reminders", "Practice reminder recorded, not sent", "अभ्यास रिमाइंडर दर्ज हुआ, भेजा नहीं गया", "અભ્યાસ રિમાઇન્ડર નોંધાયું, મોકલાયું નથી"],
  "reminder.queued": ["reminders", "Email reminder prepared for sending", "ईमेल रिमाइंडर भेजने के लिए तैयार हुआ", "ઇમેઇલ રિમાઇન્ડર મોકલવા માટે તૈયાર થયું"],
  "reminder.deferred": ["reminders", "Reminder waits for the allowed hours", "रिमाइंडर अनुमति वाले समय का इंतज़ार कर रहा है", "રિમાઇન્ડર મંજૂર સમયની રાહ જુએ છે"],
  "reminder.blocked": ["reminders", "Reminder stopped by your contact rules", "आपके संपर्क नियमों ने रिमाइंडर रोका", "તમારા સંપર્ક નિયમોએ રિમાઇન્ડર રોક્યું"],
  "reminder.retry": ["reminders", "Email reminder tried again", "ईमेल रिमाइंडर फिर से भेजने की कोशिश हुई", "ઇમેઇલ રિમાઇન્ડર ફરી મોકલવાનો પ્રયાસ થયો"],
  "reminder.owner_task": ["reminders", "Call to the buyer added to your list", "ख़रीदार को कॉल आपकी सूची में जोड़ी गई", "ખરીદદારને કૉલ તમારી યાદીમાં ઉમેરાયો"],
  "owner_task.done": ["reminders", "Call marked as done", "कॉल पूरी हुई के रूप में दर्ज", "કૉલ પૂરો થયો તરીકે નોંધાયો"],
  voice_scheduled: ["reminders", "Voice call scheduled", "वॉइस कॉल का समय तय हुआ", "વૉઇસ કૉલનો સમય નક્કી થયો"],
  voice_checked: ["reminders", "Voice call checked against your rules", "वॉइस कॉल आपके नियमों से जाँची गई", "વૉઇસ કૉલ તમારા નિયમો સાથે તપાસાયો"],
  voice_dispatch: ["reminders", "Voice call handed to the phone company", "वॉइस कॉल फ़ोन कंपनी को दी गई", "વૉઇસ કૉલ ફોન કંપનીને અપાયો"],
  voice_status: ["reminders", "Phone company reported how the call ended", "फ़ोन कंपनी ने बताया कि कॉल कैसे ख़त्म हुई", "ફોન કંપનીએ જણાવ્યું કે કૉલ કેવી રીતે પૂરો થયો"],
  voice_digits: ["reminders", "Buyer pressed a key on the voice call", "ख़रीदार ने वॉइस कॉल पर बटन दबाया", "ખરીદદારે વૉઇસ કૉલ પર બટન દબાવ્યું"],
  voice_menu: SPOKE, voice_listen: SPOKE, voice_confirm: SPOKE, voice_fallback: SPOKE,
  voice_outcome: ["reminders", "Result of the voice call recorded", "वॉइस कॉल का नतीजा दर्ज हुआ", "વૉઇસ કૉલનું પરિણામ નોંધાયું"],
  "whatsapp.answered": ["reminders", "Reply written to a practice WhatsApp message", "अभ्यास WhatsApp संदेश का जवाब लिखा गया", "અભ્યાસ WhatsApp સંદેશનો જવાબ લખાયો"],
  "whatsapp.*": ["reminders", "Practice WhatsApp message handled", "अभ्यास WhatsApp संदेश पर काम हुआ", "અભ્યાસ WhatsApp સંદેશ પર કામ થયું"],

  "plan.requested": ["agreements", "Buyer asked to pay in {n} installments", "ख़रीदार ने {n} किस्तों में भुगतान माँगा", "ખરીદદારે {n} હપ્તામાં ચુકવવા વિનંતી કરી"],
  "plan.offered": ["agreements", "Installment plan added with {n} payments", "{n} भुगतानों की किस्त योजना जोड़ी गई", "{n} ચુકવણીની હપ્તા યોજના ઉમેરાઈ"],
  "plan.accepted": ["agreements", "Buyer accepted the installments", "ख़रीदार ने किस्तें मान लीं", "ખરીદદારે હપ્તા સ્વીકાર્યા"],
  "plan.refused": ["agreements", "Buyer declined the installments", "ख़रीदार ने किस्तें नहीं मानीं", "ખરીદદારે હપ્તા નકાર્યા"],
  "plan.approved": ["agreements", "Installments approved", "किस्तें मंज़ूर हुईं", "હપ્તા મંજૂર થયા"],
  "plan.declined": ["agreements", "Installments declined", "किस्तें नामंज़ूर हुईं", "હપ્તા નામંજૂર થયા"],
  "plan.cancelled": ["agreements", "Installments cancelled", "किस्तें रद्द हुईं", "હપ્તા રદ થયા"],
  "plan.completed": ["agreements", "All installments paid", "सभी किस्तें चुकाई गईं", "બધા હપ્તા ચુકવાયા"],
  "plan.missed": ["agreements", "Installment missed on {date}", "{date} की किस्त छूटी", "{date} નો હપ્તો ચૂકી ગયા"],
  "dispute.opened": ["agreements", "Buyer reported a problem with the bill", "ख़रीदार ने बिल में समस्या बताई", "ખરીદદારે બિલમાં સમસ્યા જણાવી"],
  "dispute.updated": ["agreements", "Answered the buyer's problem, still open", "ख़रीदार की समस्या का जवाब दिया, अभी खुली है", "ખરીદદારની સમસ્યાનો જવાબ આપ્યો, હજી ખુલ્લી છે"],
  "dispute.resolved": ["agreements", "Buyer's problem closed", "ख़रीदार की समस्या बंद हुई", "ખરીદદારની સમસ્યા બંધ થઈ"],

  "buyer.contact_preference": ["buyers", "Buyer's contact details or choices changed", "ख़रीदार की संपर्क जानकारी या पसंद बदली", "ખરીદદારની સંપર્ક વિગતો કે પસંદગી બદલાઈ"],
  "buyer.added": ["buyers", "Buyer added", "ख़रीदार जोड़ा गया", "ખરીદદાર ઉમેરાયા"],
  "buyer.details_changed": ["buyers", "Buyer's details changed", "ख़रीदार की जानकारी बदली", "ખરીદદારની વિગતો બદલાઈ"],
  "buyer.details_asked": ["buyers", "Buyer asked to change their details", "ख़रीदार ने अपनी जानकारी बदलने को कहा", "ખરીદદારે પોતાની વિગતો બદલવા કહ્યું"],
  "buyer.details_kept": ["buyers", "Kept the buyer's details as they are here, although {source} differs", "{source} में अलग होने पर भी ख़रीदार की जानकारी यहाँ जैसी थी वैसी रखी गई", "{source} માં અલગ હોવા છતાં ખરીદદારની વિગતો અહીં જેવી હતી તેવી રાખી"],
  "buyer.credit_limit": ["buyers", "Credit limit changed from {before} to {after}", "उधार सीमा {before} से {after} हुई", "ઉધાર મર્યાદા {before} થી {after} થઈ"],
  "buyer.reviewed": ["buyers", "Answered something to check about the buyer", "ख़रीदार के बारे में जाँचने वाली बात का जवाब दिया", "ખરીદદાર વિશે તપાસવાની બાબતનો જવાબ આપ્યો"],
  "buyer_access.code": ["buyers", "Code created for the buyer to see their history", "ख़रीदार के लिए इतिहास देखने का कोड बना", "ખરીદદાર માટે ઇતિહાસ જોવાનો કોડ બન્યો"],
  "buyer_access.opened": ["buyers", "Buyer opened their history", "ख़रीदार ने अपना इतिहास खोला", "ખરીદદારે પોતાનો ઇતિહાસ ખોલ્યો"],
  "buyer_access.ended": ["buyers", "Buyer's access to their history ended", "ख़रीदार की इतिहास देखने की अनुमति ख़त्म हुई", "ખરીદદારની ઇતિહાસ જોવાની મંજૂરી પૂરી થઈ"],

  "cash.balance": ["cash", "Bank balance entered", "बैंक बैलेंस भरा गया", "બૅન્ક બૅલેન્સ ભરાયું"],
  "cash.outgoing_added": ["cash", "Planned payment added", "आने वाला ख़र्च जोड़ा गया", "આવનારો ખર્ચ ઉમેરાયો"],
  "cash.outgoing_paid": ["cash", "Planned payment marked as paid", "आने वाला ख़र्च चुकाया हुआ दर्ज", "આવનારો ખર્ચ ચુકવાયેલો નોંધાયો"],
  "cash.outgoing_removed": ["cash", "Planned payment removed", "आने वाला ख़र्च हटाया गया", "આવનારો ખર્ચ દૂર કરાયો"],

  "business.registered": ["account", "Business signed up", "व्यवसाय ने साइन अप किया", "વ્યવસાયે સાઇન અપ કર્યું"],
  "setup.approved": ["account", "Rules approved", "नियम मंज़ूर हुए", "નિયમો મંજૂર થયા"],
  "settings.update": ["account", "Rules changed", "नियम बदले", "નિયમો બદલાયા"],
  "settings.email_reminders": ["account", "Email reminders turned on or off", "ईमेल रिमाइंडर चालू या बंद हुए", "ઇમેઇલ રિમાઇન્ડર ચાલુ કે બંધ થયાં"],
  "settings.usage_limits": ["account", "Usage limits changed", "उपयोग की सीमाएँ बदलीं", "વપરાશની મર્યાદા બદલાઈ"],
  "briefing.schedule": ["account", "Daily briefing time changed", "दैनिक सारांश का समय बदला", "દૈનિક સારાંશનો સમય બદલાયો"],
  "books.connected": ["account", "Accounting software connected", "अकाउंटिंग सॉफ़्टवेयर जुड़ा", "એકાઉન્ટિંગ સૉફ્ટવેર જોડાયું"],
  "books.account_chosen": ["account", "Accounting company chosen: {account}", "अकाउंटिंग कंपनी चुनी गई: {account}", "એકાઉન્ટિંગ કંપની પસંદ થઈ: {account}"],
  "books.approved": ["account", "Bills from the accounting software approved", "अकाउंटिंग सॉफ़्टवेयर के बिल मंज़ूर हुए", "એકાઉન્ટિંગ સૉફ્ટવેરનાં બિલ મંજૂર થયાં"],
  "books.paused": ["account", "Accounting software paused", "अकाउंटिंग सॉफ़्टवेयर रोका गया", "એકાઉન્ટિંગ સૉફ્ટવેર થોભાવાયું"],
  "books.resumed": ["account", "Accounting software started again", "अकाउंटिंग सॉफ़्टवेयर फिर चालू हुआ", "એકાઉન્ટિંગ સૉફ્ટવેર ફરી ચાલુ થયું"],
  "books.disconnected": ["account", "Accounting software disconnected", "अकाउंटिंग सॉफ़्टवेयर हटाया गया", "એકાઉન્ટિંગ સૉફ્ટવેર દૂર કરાયું"],
  "team.added": ["account", "{name} added to the team", "{name} टीम में जुड़े", "{name} ટીમમાં ઉમેરાયા"],
  "team.invited": ["account", "Team invite created", "टीम का आमंत्रण बना", "ટીમનું આમંત્રણ બન્યું"],
  "team.invite_cancelled": ["account", "Team invite cancelled", "टीम का आमंत्रण रद्द हुआ", "ટીમનું આમંત્રણ રદ થયું"],
  "team.joined": ["account", "Joined the team with an invite", "आमंत्रण से टीम में जुड़े", "આમંત્રણથી ટીમમાં જોડાયા"],
  "team.role": ["account", "Role of {name} changed", "{name} की भूमिका बदली", "{name} ની ભૂમિકા બદલાઈ"],
  "team.removed": ["account", "{name} removed from the team", "{name} को टीम से हटाया गया", "{name} ને ટીમમાંથી દૂર કરાયા"],
  "team.pin_reset": ["account", "New starter PIN set for {name}", "{name} के लिए नया शुरुआती PIN बना", "{name} માટે નવો શરૂઆતનો PIN બન્યો"],
  "team.own_pin": ["account", "Changed their own PIN", "अपना PIN बदला", "પોતાનો PIN બદલ્યો"],
  "owner.own_pin": ["account", "Business PIN changed", "व्यवसाय का PIN बदला", "વ્યવસાયનો PIN બદલાયો"],
  "owner.pin_reset": ["account", "Business PIN reset with the recovery code", "रिकवरी कोड से व्यवसाय का PIN दोबारा बना", "રિકવરી કોડથી વ્યવસાયનો PIN ફરી બન્યો"],
  "owner.recovery_code": ["account", "New recovery code created", "नया रिकवरी कोड बना", "નવો રિકવરી કોડ બન્યો"],
  "session.ended": ["account", "Signed out of a device", "एक डिवाइस से साइन आउट हुआ", "એક ડિવાઇસમાંથી સાઇન આઉટ થયું"],
  "plan.agreed": ["account", "Rinmukti plan chosen (practice, no money taken)", "Rinmukti प्लान चुना गया (अभ्यास, पैसे नहीं लिए गए)", "Rinmukti પ્લાન પસંદ થયો (અભ્યાસ, પૈસા લેવાયા નથી)"],
  "plan.*": ["account", "Rinmukti plan updated (practice, no money taken)", "Rinmukti प्लान बदला (अभ्यास, पैसे नहीं लिए गए)", "Rinmukti પ્લાન બદલાયો (અભ્યાસ, પૈસા લેવાયા નથી)"],
  "data.exported": ["account", "All records downloaded", "सभी रिकॉर्ड डाउनलोड हुए", "બધા રેકોર્ડ ડાઉનલોડ થયા"],
  "data.deletion_requested": ["account", "Deletion of the business requested", "व्यवसाय मिटाने का अनुरोध हुआ", "વ્યવસાય કાઢી નાખવાની વિનંતી થઈ"],
  "data.deletion_cancelled": ["account", "Deletion of the business cancelled", "व्यवसाय मिटाने का अनुरोध रद्द हुआ", "વ્યવસાય કાઢી નાખવાની વિનંતી રદ થઈ"],
  "data.*": ["account", "Records handled by Rinmukti support", "Rinmukti सहायता ने रिकॉर्ड पर काम किया", "Rinmukti સહાયે રેકોર્ડ પર કામ કર્યું"],
};
/** A kind of entry with no row above is still listed, so nothing in the log is hidden. */
const OTHER: Line = ["account", "Other change ({action})", "अन्य बदलाव ({action})", "અન્ય ફેરફાર ({action})"];

export const historyLine = (action: string): Line => HISTORY_LINES[action] ?? HISTORY_LINES[action.replace(/\..*$/, ".*")] ?? OTHER;
/** The kinds in one group. A kind ending in * covers the ones with no row of their own. */
export const historyActions = (group: HistoryGroup) => Object.keys(HISTORY_LINES).filter((a) => HISTORY_LINES[a]![0] === group);

const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN-u-nu-latn", gu: "gu-IN-u-nu-latn" };
const FIELD: Record<string, readonly [string, string, string]> = {
  amount: ["Amount", "रकम", "રકમ"], invoiceDate: ["Bill date", "बिल की तारीख़", "બિલની તારીખ"], dueDate: ["Due date", "देय तिथि", "ચૂકવવાની તારીખ"],
};

/** A buyer's details by name. The log never has their values. */
const DETAIL: Record<string, readonly [string, string, string]> = {
  name: ["Name", "नाम", "નામ"], contact: ["Contact person", "संपर्क व्यक्ति", "સંપર્ક વ્યક્તિ"], phone: ["Phone", "फ़ोन", "ફોન"], email: ["Email", "ईमेल", "ઇમેઇલ"],
  legalName: ["Legal name", "कानूनी नाम", "કાનૂની નામ"], businessType: ["Business type", "व्यवसाय का प्रकार", "ધંધાનો પ્રકાર"],
  registeredAddress: ["Registered address", "पंजीकृत पता", "નોંધાયેલ સરનામું"], udyamReference: ["Udyam reference", "उद्यम संदर्भ", "ઉદ્યમ સંદર્ભ"],
  preferredDays: ["Days to pay", "भुगतान के दिन", "ચુકવણીના દિવસો"],
  gstin: ["GSTIN", "GSTIN", "GSTIN"], city: ["City", "शहर", "શહેર"], language: ["Language", "भाषा", "ભાષા"],
};
const FROM = ["From {source}", "{source} से", "{source} માંથી"] as const;

/** One entry as the owner reads it: what happened, and the reason or the old and new values when the log has them. */
export function describeHistory(action: string, payload: Record<string, unknown>, lang: Lang): { text: string; detail: string | null } {
  const col = { en: 0, hi: 1, gu: 2 }[lang];
  const money = (paise: unknown) => (typeof paise === "number" ? `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "₹0");
  const date = (iso: unknown) => (typeof iso === "string" && /^\d{4}-\d\d-\d\d/.test(iso)
    ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "?");
  const values: Record<string, string> = {
    action, amount: money(payload.amountPaise), before: money(payload.previousPaise), after: money(payload.limitPaise),
    source: String(payload.source ?? "?"), receipt: String(payload.receiptNo ?? "?"), file: String(payload.fileName ?? "?"), name: String(payload.name ?? "?"), account: String(payload.account ?? "?"),
    created: String(payload.invoicesCreated ?? 0), updated: String(payload.invoicesUpdated ?? 0), rejected: String(payload.rejected ?? 0),
    date: date(payload.promisedOn ?? payload.missed), n: String(Array.isArray(payload.schedule) ? payload.schedule.length : "?"),
  };
  const text = historyLine(action)[col + 1]!.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "?");
  const { before, after } = payload as { before?: Record<string, unknown>; after?: Record<string, unknown> };
  const show = (k: string, v: unknown) => (k === "amount" ? money(Math.round(Number(v) * 100)) : date(v));
  const changed = action === "invoice.corrected" && before && after
    ? Object.keys(FIELD).filter((k) => before[k] !== after[k]).map((k) => `${FIELD[k]![col]}: ${show(k, before[k])} → ${show(k, after[k])}`) : [];
  if (action.startsWith("buyer.details_") && Array.isArray(payload.fields)) {
    changed.push(payload.fields.map((f) => DETAIL[String(f)]?.[col] ?? "?").join(", "));
    if (action === "buyer.details_changed" && payload.source) changed.push(FROM[col]!.replace("{source}", () => values.source ?? "?"));
  }
  // What a person typed. A web address in it could open something, so it is left out.
  const typed = action.startsWith("voice_") || action === "buyer.contact_preference" ? null : payload.reason ?? payload.note ?? payload.response;
  if (typeof typed === "string" && typed.trim()) changed.push(typed.replace(/https?:\/\/\S+/g, "[link removed]"));
  return { text, detail: changed.join(". ") || null };
}

export type HistoryActor = { kind: "owner" | "member" | "buyer" | "gateway" | "system" | "unknown"; name: string | null; /** The team member's number: two people can share a name. */ id: number | null };
/** Who did it, from the actor the log keeps. The prefix alone decides the kind, because people choose their own names. */
export function historyActor(actor: string): HistoryActor {
  const [, kind, rest] = /^([a-z]+)(?::([\s\S]*))?$/.exec(actor) ?? [];
  if (kind === "member") {
    const [, id, name] = /^(\d+)(?: ([\s\S]+))?$/.exec(rest ?? "") ?? [];
    return { kind, name: name?.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ") ?? null, id: id ? Number(id) : null };
  }
  if (kind === "owner" || kind === "buyer" || kind === "gateway") return { kind, name: null, id: null };
  if (kind === "twilio") return { kind: "gateway", name: null, id: null };
  return { kind: ["system", "scheduler", "operator", "demo"].includes(kind ?? "") ? "system" : "unknown", name: null, id: null };
}
