import twilio from "twilio";
import { predictContact } from "@rinmukti/core";

type Language = "en" | "hi" | "gu";
export type Intent = "paid_claim" | "promise" | "dispute" | "callback" | "human";
export type Step = "menu" | "listen" | "confirm" | "fallback" | "done";
type Result = Intent | "stop" | "acknowledged";
type Transition = { step: "listen" | "fallback" } | { step: "confirm"; intent: Intent } | { step: "done"; outcome?: Result };

const copy = {
  en: {
    menu: "Rinmukti automated reminder. Please check your invoice due date. Press 1 to acknowledge, 2 for a person, 9 to stop calls, or 3 to let Twilio transcribe your reply.",
    listen: "How can we help with your bill? Please leave out personal details.",
    paid_claim: "You said you already paid.", promise: "You plan to pay later.",
    dispute: "You have an issue with the bill.", callback: "You want a call later.", human: "You want to speak to a person.",
    confirm: "Say yes or press 1 to send this for review. Say no to cancel.",
    fallback: "I couldn't confirm that. Press 2 for a person or 9 to stop calls.",
    review: "Thank you. The business will review your request.", stop: "Voice reminders stopped.",
    acknowledged: "Reminder acknowledged.", cancel: "No request saved.",
  },
  hi: {
    menu: "ऋणमुक्ति का स्वचालित संदेश। कृपया बिल की अंतिम तारीख देखें। पुष्टि के लिए एक, व्यापारी से बात करने के लिए दो, कॉल बंद करने के लिए नौ, या ट्विलियो को आपका जवाब लिखने की अनुमति देने के लिए तीन दबाएँ।",
    listen: "बिल के बारे में क्या कहना चाहेंगे? निजी जानकारी न दें।",
    paid_claim: "आपने भुगतान कर दिया है।", promise: "आप बाद में भुगतान करेंगे।",
    dispute: "बिल में कोई समस्या है।", callback: "आप बाद में कॉल चाहते हैं।", human: "आप व्यापारी से बात करना चाहते हैं।",
    confirm: "जाँच के लिए भेजने को हाँ कहें या एक दबाएँ। रद्द करने के लिए नहीं कहें।",
    fallback: "समझ नहीं आया। व्यापारी से बात करने के लिए दो या कॉल बंद करने के लिए नौ दबाएँ।",
    review: "धन्यवाद। व्यापारी आपकी बात की जाँच करेंगे।", stop: "आगे से कॉल बंद हैं।",
    acknowledged: "धन्यवाद। पुष्टि मिल गई।", cancel: "अनुरोध रद्द हुआ।",
  },
  gu: {
    menu: "ઋણમુક્તિનો આપમેળે સંદેશ. બિલની છેલ્લી તારીખ તપાસો. પુષ્ટિ માટે એક, વેપારી સાથે વાત કરવા બે, ફોન બંધ કરવા નવ, અથવા ટ્વિલિયોને તમારો જવાબ લખવાની મંજૂરી આપવા ત્રણ દબાવો.",
    listen: "બિલ વિશે શું કહેવું છે? ખાનગી માહિતી આપશો નહીં.",
    paid_claim: "તમે ચુકવણી કરી દીધી છે.", promise: "તમે પછીથી ચુકવણી કરશો.",
    dispute: "બિલમાં સમસ્યા છે.", callback: "તમે પછીથી ફોન ઇચ્છો છો.", human: "તમે વેપારી સાથે વાત કરવા માંગો છો.",
    confirm: "તપાસ માટે મોકલવા હા કહો અથવા એક દબાવો. રદ કરવા ના કહો.",
    fallback: "સમજાયું નહીં. વેપારી સાથે વાત કરવા બે અથવા ફોન બંધ કરવા નવ દબાવો.",
    review: "આભાર. વેપારી તમારી વિનંતી તપાસશે.", stop: "હવે ફોન બંધ છે.",
    acknowledged: "આભાર. પુષ્ટિ મળી.", cancel: "વિનંતી રદ થઈ.",
  },
};

// A signed action has to match the persisted turn. No transcript leaves this function.
export function nextTurn(step: Step, pending: Intent | null, fields: Record<string, string>): Transition {
  const digit = fields.Digits;
  const speaking = step === "listen" || step === "confirm";
  const text = speaking && !digit ? (fields.SpeechResult ?? "").slice(0, 500).normalize("NFC")
    .toLowerCase().trim().replace(/[.!?।]+$/u, "").trim() : "";
  const prediction = text ? predictContact(text) : null;
  if (digit === "9" || prediction === "stop" || /फोन बंद|कॉल मत|બંધ કરો|ફોન ના કર/.test(text))
    return { step: "done", outcome: "stop" };
  if (digit === "2") return { step: "done", outcome: "human" };
  if (step === "menu" && digit === "3") return { step: "listen" };
  if (step === "fallback") return { step: "done" };
  if (digit === "1") return { step: "done", outcome: step === "confirm" ? pending ?? undefined : "acknowledged" };
  const confidence = Number(fields.Confidence);
  if (!text || (fields.Confidence !== undefined && !(confidence >= 0.65 && confidence <= 1)))
    return { step: "fallback" };
  if (step === "confirm") {
    if (/^(yes|yes please|correct|haan|हाँ|हां|जी हाँ|जी हां|હા|હા જી)$/u.test(text) && pending)
      return { step: "done", outcome: pending };
    if (/^(no|no thanks|cancel|नहीं|नही|ना|ના|નહીં|નહી)$/u.test(text)) return { step: "done" };
    return { step: "fallback" };
  }
  if (prediction === "human" && !/\b(human|person|agent|owner|installments?|instalments?|more time)\b|व्यापारी|मालिक|किस्त|समय चाहिए|વેપારી|માલિક|હપ્તા|સમય જોઈએ/u.test(text))
    return { step: "fallback" };
  if (prediction === "promise" || prediction === "paid_claim" || prediction === "callback" ||
      prediction === "dispute" || prediction === "human") return { step: "confirm", intent: prediction };
  return { step: "fallback" };
}

export function dialogueXml(lang: Language, base: string, turn: Transition | { step: "menu" }) {
  const response = new twilio.twiml.VoiceResponse();
  const lines = copy[lang];
  const voice = { voice: `Google.${lang}-IN-Standard-A`, language: `${lang}-IN` } as const;
  if (turn.step === "done") {
    const key = turn.outcome === "stop" || turn.outcome === "acknowledged" ? turn.outcome : turn.outcome ? "review" : "cancel";
    response.say(voice, lines[key]);
  } else {
    const speech = turn.step === "listen" || turn.step === "confirm";
    const gather = response.gather({
      action: base + "/" + turn.step, method: "POST", numDigits: 1, timeout: 5,
      input: speech ? ["dtmf", "speech"] : ["dtmf"],
      ...(speech && { language: voice.language, speechTimeout: "auto", actionOnEmptyResult: true }),
    });
    gather.say(voice, turn.step === "confirm" ? lines[turn.intent] + " " + lines.confirm : lines[turn.step]);
  }
  response.hangup();
  return response.toString();
}
