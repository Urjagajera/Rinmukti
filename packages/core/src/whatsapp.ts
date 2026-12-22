import { addDays } from "./common";
import { predictContact } from "./contactIntent";

export function whatsappIntent(input: string, today: string) {
  const text = input.trim().toLowerCase();
  if (
    /^(?:please\s+)?(?:stop|unsubscribe|opt out|stop (?:all )?(?:reminders|messages|messaging me)|do not message me|stop please|stop sending messages|stop sending reminders|stop texting me|बंद करो|संदेश बंद करो|બંધ કરો|મેસેજ બંધ કરો)[.!।\s]*$/u.test(
      text,
    )
  )
    return { intent: "stop" };
  if (
    /^(?:pay|payment link|pay now|upi|link|send (?:me )?(?:the )?(?:payment |upi )?link|पेमेंट लिंक|લિંક|ચુકવણી લિંક)[.!?।\s]*$/u.test(
      text,
    )
  )
    return { intent: "link" };
  if (/install?ments?|\bemi\b|किस्त|हफ्तों|હપ્ત/.test(text)) return { intent: "installments" };
  if (/^(balance|amount due|how much( do i owe)?|बकाया|બાકી)[.?।\s]*$/.test(text)) return { intent: "balance" };
  const explicit = text.match(/^(?:pay|i will pay|i'll pay|भुगतान|ચુકવણી)(?: on)? (\d{4}-\d{2}-\d{2})$/u);
  if (explicit) return { intent: "promise", date: explicit[1] };
  if (
    /^(?:(?:i will|i'll|will) pay tomorrow|pay tomorrow|kal payment karunga|कल भुगतान कर दूंगा|कल पैसे दूंगा|કાલે પૈસા આપીશ|હું કાલે ચૂકવીશ)[.!।\s]*$/u.test(
      text,
    )
  )
    return { intent: "promise", date: addDays(today, 1) };
  const prediction = predictContact(text);
  // Statistical guesses can prompt a clarification, never commit a date or revoke consent.
  return { intent: prediction === "stop" ? "human" : prediction };
}

export const replies = {
  en: {
    stop: "Reminders stopped. You won’t receive further collection messages.",
    link: "Use your payment page to review bills and pay.",
    installments:
      "Open your payment page and request an installment plan for an eligible bill. The seller reviews it first.",
    balance: "Outstanding balance",
    promise: "Confirm the full remaining balance for",
    confirmed: "Payment date recorded. Reminders are paused through",
    clarify: "Choose an exact date below for the full balance.",
    paid_claim: "The owner will check your payment. The balance changes after confirmation.",
    dispute: "I’ve flagged this for the owner. To pause reminders, open the bill link and choose Report a problem.",
    callback: "The owner will see your callback request.",
    human: "I’ve passed your message to the owner.",
    closed: "There is no payable balance on this bill.",
  },
  hi: {
    stop: "रिमाइंडर बंद कर दिए गए हैं।",
    link: "बिल देखने और भुगतान करने के लिए यह लिंक खोलें।",
    installments: "भुगतान पेज पर किस्तों का अनुरोध करें। मालिक की मंजूरी ज़रूरी है।",
    balance: "बाकी राशि",
    promise: "पूरी बाकी राशि के भुगतान की तारीख की पुष्टि करें",
    confirmed: "भुगतान की तारीख दर्ज हुई। इस तारीख तक रिमाइंडर बंद हैं",
    clarify: "पूरी राशि के लिए नीचे तारीख चुनें।",
    paid_claim: "मालिक भुगतान की जाँच करेंगे। पुष्टि के बाद राशि बदलेगी।",
    dispute: "मालिक को बताया है। रिमाइंडर रोकने के लिए लिंक खोलकर Report a problem चुनें।",
    callback: "मालिक को आपका कॉल का अनुरोध दिखेगा।",
    human: "आपका संदेश मालिक को भेजा गया है।",
    closed: "इस बिल पर अभी कोई भुगतान नहीं करना है।",
  },
  gu: {
    stop: "યાદ અપાવતા સંદેશા બંધ કર્યા છે.",
    link: "બિલ જોવા અને ચુકવણી કરવા આ લિંક ખોલો.",
    installments: "ચુકવણી પેજ પર હપ્તાની વિનંતી કરો. માલિકની મંજૂરી જરૂરી છે.",
    balance: "બાકી રકમ",
    promise: "સંપૂર્ણ રકમ માટે તારીખની પુષ્ટિ કરો",
    confirmed: "તારીખ નોંધાઈ છે. આ તારીખ સુધી સંદેશા બંધ છે",
    clarify: "પૂરી રકમ માટે નીચે તારીખ પસંદ કરો.",
    paid_claim: "માલિક ચુકવણી તપાસશે. પુષ્ટિ પછી રકમ બદલાશે.",
    dispute: "માલિકને જણાવ્યું છે. સંદેશા રોકવા લિંક ખોલીને Report a problem પસંદ કરો.",
    callback: "માલિકને ફોન કરવાની વિનંતી દેખાશે.",
    human: "તમારો સંદેશ માલિકને મોકલ્યો છે.",
    closed: "આ બિલ પર હાલ ચુકવણી બાકી નથી.",
  },
};
