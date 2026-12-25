/**
 * M67: messages the server writes in English, in Hindi and Gujarati. One row per message: English (also the key), Hindi,
 * Gujarati. The English text is the stable code: rules keep throwing plain sentences, and the screen that shows one
 * calls localize(). A message without a row stays in English, so nothing is ever hidden.
 */
export const LANGS = { en: "English", hi: "हिन्दी", gu: "ગુજરાતી" } as const;
export type Lang = keyof typeof LANGS;
export const isLang = (v: unknown): v is Lang => v === "en" || v === "hi" || v === "gu";
export type Row = readonly [en: string, hi: string, gu: string];
const COLUMN = { en: 0, hi: 1, gu: 2 } as const;

/** Makes a translator from a table of rows. {name} is filled in from vars. */
export function translatorOf<K extends string>(rows: ReadonlyArray<Row>) {
  const byKey = new Map(rows.map((row) => [row[0], row]));
  return (lang: Lang) => (key: K, vars?: Record<string, string | number>): string => fill(byKey.get(key)?.[COLUMN[lang]] ?? key, vars);
}
const fill = (text: string, vars?: Record<string, string | number>) =>
  vars ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole)) : text;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_NAMES: Record<Lang, string[]> = {
  en: MONTHS,
  hi: ["जन॰", "फ़र॰", "मार्च", "अप्रैल", "मई", "जून", "जुल॰", "अग॰", "सित॰", "अक्तू॰", "नव॰", "दिस॰"],
  gu: ["જાન્યુ", "ફેબ્રુ", "માર્ચ", "એપ્રિલ", "મે", "જૂન", "જુલાઈ", "ઑગસ્ટ", "સપ્ટે", "ઑક્ટો", "નવે", "ડિસે"],
};
/** "5 Dec 2026" from an ISO date. */
export function dayText(iso: string, lang: Lang = "en") {
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${MONTH_NAMES[lang][Number(m) - 1]} ${y}`;
}
/** Month names inside a text that is already written out, such as "25 Dec, 11:00 IST". */
const months = (text: string, lang: Lang) => text.replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)t?\b/g, (_, d: string, m: string) => `${d} ${MONTH_NAMES[lang][MONTHS.indexOf(m)]}`);

export const MESSAGES: ReadonlyArray<Row> = [
  // Why a bill may be late (invoices.ts)
  ["Pays {n} days late on average", "औसतन {n} दिन देर से चुकाते हैं", "સરેરાશ {n} દિવસ મોડું ચૂકવે છે"],
  ["{n} of last {m} invoices paid late", "पिछले {m} में से {n} बिल देर से चुकाए", "છેલ્લાં {m} માંથી {n} બિલ મોડાં ચૂકવ્યાં"],
  ["Paying {n} days slower on the last 3 invoices", "पिछले 3 बिलों पर {n} दिन और धीमे", "છેલ્લાં 3 બિલ પર {n} દિવસ વધુ ધીમા"],
  ["Invoice is {n}x this buyer's usual amount", "बिल इस खरीदार की आम रकम का {n} गुना है", "બિલ આ ખરીદદારની સામાન્ય રકમ કરતાં {n} ગણું છે"],
  ["{n} past invoice disputed", "पहले {n} बिल पर विवाद हुआ", "અગાઉ {n} બિલ પર વિવાદ થયો"],
  ["{n} past invoices disputed", "पहले {n} बिलों पर विवाद हुआ", "અગાઉ {n} બિલ પર વિવાદ થયો"],
  ["New buyer: no payment history yet", "नया खरीदार: भुगतान का कोई पिछला रिकॉर्ड नहीं", "નવો ખરીદદાર: ચુકવણીનો કોઈ જૂનો રેકોર્ડ નથી"],
  ["Only {n} paid invoice so far", "अब तक सिर्फ़ {n} बिल चुकाया है", "અત્યાર સુધી ફક્ત {n} બિલ ચૂકવ્યું છે"],
  ["Only {n} paid invoices so far", "अब तक सिर्फ़ {n} बिल चुकाए हैं", "અત્યાર સુધી ફક્ત {n} બિલ ચૂકવ્યાં છે"],
  ["{n} day past due already", "देय तिथि से {n} दिन ऊपर हो चुका", "ચુકવણી તારીખથી {n} દિવસ વીતી ગયો"],
  ["{n} days past due already", "देय तिथि से {n} दिन ऊपर हो चुके", "ચુકવણી તારીખથી {n} દિવસ વીતી ગયા"],
  ["{n} other invoice from this buyer already overdue", "इस खरीदार के {n} और बिल की तारीख निकल चुकी है", "આ ખરીદદારના બીજા {n} બિલની તારીખ વીતી ગઈ છે"],
  ["{n} other invoices from this buyer already overdue", "इस खरीदार के {n} और बिलों की तारीख निकल चुकी है", "આ ખરીદદારનાં બીજાં {n} બિલની તારીખ વીતી ગઈ છે"],
  ["{p} promised payment date missed, {r} reminder ignored recently", "हाल में भुगतान का {p} वादा टूटा, {r} रिमाइंडर का जवाब नहीं", "હાલમાં ચુકવણીનું {p} વચન તૂટ્યું, {r} રિમાઇન્ડરનો જવાબ નહીં"],
  ["{p} promised payment date missed, {r} reminders ignored recently", "हाल में भुगतान का {p} वादा टूटा, {r} रिमाइंडर का जवाब नहीं", "હાલમાં ચુકવણીનું {p} વચન તૂટ્યું, {r} રિમાઇન્ડરનો જવાબ નહીં"],
  ["{p} promised payment dates missed, {r} reminder ignored recently", "हाल में भुगतान के {p} वादे टूटे, {r} रिमाइंडर का जवाब नहीं", "હાલમાં ચુકવણીનાં {p} વચન તૂટ્યાં, {r} રિમાઇન્ડરનો જવાબ નહીં"],
  ["{p} promised payment dates missed, {r} reminders ignored recently", "हाल में भुगतान के {p} वादे टूटे, {r} रिमाइंडर का जवाब नहीं", "હાલમાં ચુકવણીનાં {p} વચન તૂટ્યાં, {r} રિમાઇન્ડરનો જવાબ નહીં"],
  ["{p} promised payment date missed recently", "हाल में भुगतान का {p} वादा टूटा", "હાલમાં ચુકવણીનું {p} વચન તૂટ્યું"],
  ["{p} promised payment dates missed recently", "हाल में भुगतान के {p} वादे टूटे", "હાલમાં ચુકવણીનાં {p} વચન તૂટ્યાં"],
  ["{r} reminder ignored recently", "हाल में {r} रिमाइंडर का जवाब नहीं", "હાલમાં {r} રિમાઇન્ડરનો જવાબ નહીં"],
  ["{r} reminders ignored recently", "हाल में {r} रिमाइंडर का जवाब नहीं", "હાલમાં {r} રિમાઇન્ડરનો જવાબ નહીં"],
  ["Expected about {n} days after the due date, going by recent bills", "हाल के बिलों के हिसाब से देय तिथि के लगभग {n} दिन बाद आने का अनुमान", "તાજેતરનાં બિલ મુજબ ચુકવણી તારીખના આશરે {n} દિવસ પછી આવવાનો અંદાજ"],
  ["Already {n} days late, so flagged whatever the past record", "पहले ही {n} दिन देर हो चुकी, इसलिए पिछला रिकॉर्ड जो भी हो, चेतावनी दी है", "પહેલેથી {n} દિવસ મોડું છે, તેથી જૂનો રેકોર્ડ ગમે તે હોય, ચેતવણી આપી છે"],
  ["Already {n} days late, so watched whatever the past record", "पहले ही {n} दिन देर हो चुकी, इसलिए पिछला रिकॉर्ड जो भी हो, ध्यान रखा जा रहा है", "પહેલેથી {n} દિવસ મોડું છે, તેથી જૂનો રેકોર્ડ ગમે તે હોય, ધ્યાન રખાય છે"],

  // Column names in an upload (tableImport.ts, scan.ts)
  ["Bill number", "बिल नंबर", "બિલ નંબર"],
  ["Buyer name", "खरीदार का नाम", "ખરીદદારનું નામ"],
  ["Bill date", "बिल की तारीख", "બિલની તારીખ"],
  ["Due date", "देय तिथि", "ચુકવણી તારીખ"],
  ["Bill amount", "बिल की रकम", "બિલની રકમ"],
  ["Amount still pending", "अभी बाकी रकम", "હજી બાકી રકમ"],
  ["Amount received", "मिली हुई रकम", "મળેલી રકમ"],
  ["Date fully paid", "पूरा चुकाने की तारीख", "પૂરું ચૂકવ્યાની તારીખ"],
  ["Buyer phone", "खरीदार का फ़ोन", "ખરીદદારનો ફોન"],
  ["City", "शहर", "શહેર"],
  ["Contact person", "संपर्क व्यक्ति", "સંપર્ક વ્યક્તિ"],
  ["Buyer code", "खरीदार कोड", "ખરીદદાર કોડ"],
  ["Email", "ईमेल", "ઇમેઇલ"],
  ["Message language", "मैसेज की भाषा", "મેસેજની ભાષા"],
  ["Goods accepted on", "माल स्वीकार करने की तारीख", "માલ સ્વીકાર્યાની તારીખ"],
  ["Due date agreed in writing", "लिखित में तय देय तिथि", "લેખિતમાં નક્કી થયેલી ચુકવણી તારીખ"],
  ["Disputed", "विवाद में", "વિવાદમાં"],
  ["Bill total (INR)", "बिल की कुल रकम (INR)", "બિલની કુલ રકમ (INR)"],
  ["Still owed (INR)", "अभी बकाया (INR)", "હજી બાકી (INR)"],

  // Why a row was left out
  ["Only INR invoices can be imported", "सिर्फ़ रुपये (INR) वाले बिल लिए जा सकते हैं", "ફક્ત રૂપિયા (INR) નાં બિલ લઈ શકાય છે"],
  ["Export sales invoices only", "सिर्फ़ बिक्री के बिल निकालें", "ફક્ત વેચાણનાં બિલ કાઢો"],
  ["Check the invoice status. Export issued invoices only", "बिल की स्थिति जाँचें। सिर्फ़ जारी किए हुए बिल निकालें", "બિલની સ્થિતિ તપાસો. ફક્ત જારી થયેલાં બિલ કાઢો"],
  ["\"{x}\" is not a date", "\"{x}\" तारीख नहीं है", "\"{x}\" તારીખ નથી"],
  ["\"{x}\" is not an amount", "\"{x}\" रकम नहीं है", "\"{x}\" રકમ નથી"],
  ["exceeds the supported amount", "रकम सीमा से बड़ी है", "રકમ મર્યાદા કરતાં મોટી છે"],
  ["is a credit (minus) amount, so nothing to collect", "यह जमा (माइनस) रकम है, इसलिए कुछ वसूलना नहीं है", "આ જમા (માઇનસ) રકમ છે, એટલે કંઈ વસૂલવાનું નથી"],
  ["is empty", "खाली है", "ખાલી છે"],
  ["\"{x}\" has letters or signs we cannot use", "\"{x}\" में ऐसे अक्षर या चिह्न हैं जो इस्तेमाल नहीं हो सकते", "\"{x}\" માં એવા અક્ષર કે ચિહ્ન છે જે વાપરી શકાતાં નથી"],
  ["is before the bill date", "बिल की तारीख से पहले की है", "બિલની તારીખ પહેલાંની છે"],
  ["does not match the bill total less payments", "बिल की कुल रकम में से भुगतान घटाने पर मेल नहीं खाती", "બિલની કુલ રકમમાંથી ચુકવણી બાદ કરતાં મેળ ખાતી નથી"],
  ["is needed for a paid invoice", "चुकता बिल के लिए ज़रूरी है", "ચૂકવાયેલા બિલ માટે જરૂરી છે"],
  ["include the total and remaining balance for a partially paid invoice", "कुछ चुकाए गए बिल के लिए कुल रकम और बाकी रकम दोनों दें", "થોડું ચૂકવાયેલા બિલ માટે કુલ રકમ અને બાકી રકમ બંને આપો"],
  ["is zero, so nothing to collect", "शून्य है, इसलिए कुछ वसूलना नहीं है", "શૂન્ય છે, એટલે કંઈ વસૂલવાનું નથી"],
  ["is more than the bill amount", "बिल की रकम से ज़्यादा है", "બિલની રકમ કરતાં વધુ છે"],
  ["is empty, but the bill is fully paid", "खाली है, जबकि बिल पूरा चुकता है", "ખાલી છે, જ્યારે બિલ પૂરું ચૂકવાયેલું છે"],
  ["is only for fully paid bills", "सिर्फ़ पूरे चुकता बिलों के लिए है", "ફક્ત પૂરાં ચૂકવાયેલાં બિલ માટે છે"],
  ["repeats row {n}", "पंक्ति {n} का दोहराव है", "હરોળ {n} નું પુનરાવર્તન છે"],
  ["{x} is on {n} rows with different details; export one row per bill", "{x} अलग जानकारी के साथ {n} पंक्तियों में है; हर बिल की एक पंक्ति निकालें", "{x} અલગ વિગત સાથે {n} હરોળમાં છે; દરેક બિલની એક હરોળ કાઢો"],
  ["{n} of your buyers are called \"{x}\"; add a buyer code column", "आपके {n} खरीदारों का नाम \"{x}\" है; खरीदार कोड का कॉलम जोड़ें", "તમારા {n} ખરીદદારનું નામ \"{x}\" છે; ખરીદદાર કોડની કૉલમ ઉમેરો"],
  ["Still needed: {x}.", "अभी चाहिए: {x}।", "હજી જોઈએ: {x}."],

  // A file that cannot be read
  ["Choose a file first.", "पहले फ़ाइल चुनें।", "પહેલાં ફાઇલ પસંદ કરો."],
  ["The file is over {n} MB. Export a shorter period and upload each part.", "फ़ाइल {n} MB से बड़ी है। कम अवधि की फ़ाइलें निकालकर एक-एक करके अपलोड करें।", "ફાઇલ {n} MB કરતાં મોટી છે. ઓછા સમયગાળાની ફાઇલો કાઢીને એક પછી એક અપલોડ કરો."],
  ["The file could not be read.", "फ़ाइल पढ़ी नहीं जा सकी।", "ફાઇલ વાંચી શકાઈ નહીં."],
  ["The file could not be saved.", "फ़ाइल सेव नहीं हो सकी।", "ફાઇલ સાચવી શકાઈ નહીં."],
  ["Scan failed.", "स्कैन नहीं हो सका।", "સ્કૅન થઈ શક્યું નહીં."],
  ["The file could not be sent. Check your connection and try again.", "फ़ाइल भेजी नहीं जा सकी। इंटरनेट जाँचकर फिर कोशिश करें।", "ફાઇલ મોકલી શકાઈ નહીં. ઇન્ટરનેટ તપાસીને ફરી પ્રયાસ કરો."],
  ["The connection was lost. Upload the file again: bills already saved are not counted twice.", "कनेक्शन टूट गया। फ़ाइल फिर अपलोड करें: पहले से सेव बिल दो बार नहीं गिने जाते।", "કનેક્શન તૂટી ગયું. ફાઇલ ફરી અપલોડ કરો: પહેલેથી સાચવેલાં બિલ બે વાર ગણાતાં નથી."],
  ["This file could not be opened. In Excel or Tally, save it as .xlsx or .csv and upload that.", "यह फ़ाइल नहीं खुली। Excel या Tally में इसे .xlsx या .csv में सेव करके अपलोड करें।", "આ ફાઇલ ખૂલી નહીં. Excel કે Tally માં તેને .xlsx કે .csv તરીકે સાચવીને અપલોડ કરો."],
  ["This Excel file is too large to open. Export a shorter period.", "यह Excel फ़ाइल बहुत बड़ी है। कम अवधि की फ़ाइल निकालें।", "આ Excel ફાઇલ ખૂબ મોટી છે. ઓછા સમયગાળાની ફાઇલ કાઢો."],
  ["This is an old .xls file, or it has a password. Open it in Excel and save it as .xlsx without a password.", "यह पुरानी .xls फ़ाइल है या इस पर पासवर्ड है। Excel में खोलकर बिना पासवर्ड .xlsx में सेव करें।", "આ જૂની .xls ફાઇલ છે અથવા તેના પર પાસવર્ડ છે. Excel માં ખોલીને પાસવર્ડ વગર .xlsx તરીકે સાચવો."],
  ["This file is empty.", "यह फ़ाइल खाली है।", "આ ફાઇલ ખાલી છે."],
  ["This file has more than {n} rows. Export a shorter period.", "इस फ़ाइल में {n} से ज़्यादा पंक्तियाँ हैं। कम अवधि की फ़ाइल निकालें।", "આ ફાઇલમાં {n} થી વધુ હરોળ છે. ઓછા સમયગાળાની ફાઇલ કાઢો."],
  ["This file has more than {n} columns.", "इस फ़ाइल में {n} से ज़्यादा कॉलम हैं।", "આ ફાઇલમાં {n} થી વધુ કૉલમ છે."],
  ["File exceeds the upload limit.", "फ़ाइल तय सीमा से बड़ी है।", "ફાઇલ મર્યાદા કરતાં મોટી છે."],
  ["OCR needs {x} installed on the API server. You can still upload a CSV.", "इस सर्वर पर स्कैन पढ़ने की सुविधा ({x}) नहीं लगी है। आप CSV अपलोड कर सकते हैं।", "આ સર્વર પર સ્કૅન વાંચવાની સુવિધા ({x}) નથી. તમે CSV અપલોડ કરી શકો છો."],
  ["Cannot read this document. Try a clear, unlocked single-page invoice or use CSV.", "यह दस्तावेज़ पढ़ा नहीं गया। एक पेज का साफ़, बिना पासवर्ड वाला बिल दें या CSV इस्तेमाल करें।", "આ દસ્તાવેજ વંચાયો નહીં. એક પેજનું સ્પષ્ટ, પાસવર્ડ વગરનું બિલ આપો અથવા CSV વાપરો."],
  ["The scanner is busy. Please try again in a moment.", "स्कैनर व्यस्त है। थोड़ी देर में फिर कोशिश करें।", "સ્કૅનર વ્યસ્ત છે. થોડી વારમાં ફરી પ્રયાસ કરો."],
  ["Upload one PDF page with one invoice at a time.", "एक बार में एक बिल वाला एक PDF पेज अपलोड करें।", "એક વારમાં એક બિલવાળું એક PDF પેજ અપલોડ કરો."],
  ["Choose a single-page PDF, JPEG or PNG invoice.", "एक पेज का PDF, JPEG या PNG बिल चुनें।", "એક પેજનું PDF, JPEG કે PNG બિલ પસંદ કરો."],
  ["Choose a single still image.", "एक ही स्थिर फ़ोटो चुनें।", "એક જ સ્થિર ફોટો પસંદ કરો."],
  ["No text found. Try a sharper, upright photo with the full invoice visible.", "कोई लिखावट नहीं मिली। साफ़ और सीधी फ़ोटो लें जिसमें पूरा बिल दिखे।", "કોઈ લખાણ મળ્યું નહીં. સ્પષ્ટ અને સીધો ફોટો લો જેમાં આખું બિલ દેખાય."],
  ["Could not decode this image. Use a JPEG or PNG up to 32 megapixels.", "यह फ़ोटो नहीं खुली। 32 मेगापिक्सेल तक की JPEG या PNG दें।", "આ ફોટો ખૂલ્યો નહીં. 32 મેગાપિક્સેલ સુધીનો JPEG કે PNG આપો."],
  ["Scan expired or unavailable. Read the original document again.", "स्कैन का समय निकल गया। मूल दस्तावेज़ फिर से पढ़ें।", "સ્કૅનનો સમય વીતી ગયો. મૂળ દસ્તાવેજ ફરી વાંચો."],
  ["Fields changed. Check the invoice again.", "जानकारी बदल गई। बिल फिर से जाँचें।", "વિગત બદલાઈ. બિલ ફરી તપાસો."],
  ["Check the buyer, bill number, dates and amounts.", "खरीदार, बिल नंबर, तारीखें और रकम जाँचें।", "ખરીદદાર, બિલ નંબર, તારીખો અને રકમ તપાસો."],
  ["This bill number already exists. Scans cannot change existing bills.", "यह बिल नंबर पहले से है। स्कैन से मौजूदा बिल नहीं बदलता।", "આ બિલ નંબર પહેલેથી છે. સ્કૅનથી હાલનું બિલ બદલાતું નથી."],
  ["This document has already been imported.", "यह दस्तावेज़ पहले ही जोड़ा जा चुका है।", "આ દસ્તાવેજ પહેલેથી ઉમેરાઈ ગયો છે."],
  ["Check the fields. Enter positive amounts with at most two decimal places.", "जानकारी जाँचें। रकम शून्य से ज़्यादा और दशमलव के बाद अधिकतम दो अंक की हो।", "વિગત તપાસો. રકમ શૂન્યથી વધુ અને દશાંશ પછી વધુમાં વધુ બે અંકની હોવી જોઈએ."],
  ["Check the invoice again.", "बिल फिर से जाँचें।", "બિલ ફરી તપાસો."],
  ["Connection interrupted. Check Bills before trying again.", "कनेक्शन टूट गया। फिर कोशिश करने से पहले बिल पेज देखें।", "કનેક્શન તૂટી ગયું. ફરી પ્રયાસ કરતાં પહેલાં બિલ પેજ જુઓ."],

  // A bill or a payment that cannot be saved (ownerBills.ts, offlinePayments.ts)
  ["Your role, {x}, does not allow this. Ask an owner of the business.", "आपकी भूमिका ({x}) में इसकी अनुमति नहीं है। व्यवसाय के मालिक से कहें।", "તમારી ભૂમિકા ({x}) માં આની મંજૂરી નથી. વ્યવસાયના માલિકને કહો."],
  ["Check the buyer, bill number, dates and amount.", "खरीदार, बिल नंबर, तारीखें और रकम जाँचें।", "ખરીદદાર, બિલ નંબર, તારીખો અને રકમ તપાસો."],
  ["Check the bill number, dates and amounts.", "बिल नंबर, तारीखें और रकम जाँचें।", "બિલ નંબર, તારીખો અને રકમ તપાસો."],
  ["Check the amount and the date.", "रकम और तारीख जाँचें।", "રકમ અને તારીખ તપાસો."],
  ["Check the dates and the amount.", "तारीखें और रकम जाँचें।", "તારીખો અને રકમ તપાસો."],
  ["Choose one of your buyers.", "अपने खरीदारों में से एक चुनें।", "તમારા ખરીદદારોમાંથી એક પસંદ કરો."],
  ["Enter a 10-digit phone number, or leave it empty.", "10 अंकों का फ़ोन नंबर डालें या खाली छोड़ दें।", "10 આંકડાનો ફોન નંબર નાખો અથવા ખાલી રાખો."],
  ["You already have {x} ({c}). Choose them from the list.", "{x} ({c}) पहले से आपकी सूची में हैं। सूची में से चुनें।", "{x} ({c}) પહેલેથી તમારી યાદીમાં છે. યાદીમાંથી પસંદ કરો."],
  ["Say why the bill is changing (at least 3 characters).", "बिल क्यों बदल रहे हैं, लिखें (कम से कम 3 अक्षर)।", "બિલ કેમ બદલો છો તે લખો (ઓછામાં ઓછા 3 અક્ષર)."],
  ["The due date is before the bill date.", "देय तिथि बिल की तारीख से पहले की है।", "ચુકવણી તારીખ બિલની તારીખ પહેલાંની છે."],
  ["The total must be more than what the buyer has already paid.", "कुल रकम खरीदार की चुकाई रकम से ज़्यादा होनी चाहिए।", "કુલ રકમ ખરીદદારે ચૂકવેલી રકમ કરતાં વધુ હોવી જોઈએ."],
  ["Enter an amount above zero.", "शून्य से ज़्यादा रकम डालें।", "શૂન્યથી વધુ રકમ નાખો."],
  ["Enter an amount, for example 1,25,000.", "रकम डालें, जैसे 1,25,000।", "રકમ નાખો, જેમ કે 1,25,000."],
  ["Nothing was changed.", "कुछ बदला नहीं गया।", "કંઈ બદલાયું નહીં."],
  ["Bill {x} is already settled.", "बिल {x} पहले ही चुकता है।", "બિલ {x} પહેલેથી ચૂકવાઈ ગયું છે."],
  ["Bill {x} has only {n} left to pay.", "बिल {x} पर सिर्फ़ {n} बाकी है।", "બિલ {x} પર ફક્ત {n} બાકી છે."],
  ["The payment date is in the future.", "भुगतान की तारीख आगे की है।", "ચુકવણીની તારીખ ભવિષ્યની છે."],
  ["Enter the reference (UTR) or cheque number from your bank account.", "अपने बैंक खाते से UTR या चेक नंबर डालें।", "તમારા બૅન્ક ખાતામાંથી UTR કે ચેક નંબર નાખો."],
  ["This online payment is already recorded.", "यह ऑनलाइन भुगतान पहले से दर्ज है।", "આ ઑનલાઇન ચુકવણી પહેલેથી નોંધાયેલી છે."],
  ["Say why the payment is being undone (at least 3 characters).", "भुगतान क्यों वापस ले रहे हैं, लिखें (कम से कम 3 अक्षर)।", "ચુકવણી કેમ રદ કરો છો તે લખો (ઓછામાં ઓછા 3 અક્ષર)."],
  ["This payment was already undone.", "यह भुगतान पहले ही वापस लिया जा चुका है।", "આ ચુકવણી પહેલેથી રદ થઈ ગઈ છે."],
  ["The payment could not be undone.", "भुगतान वापस नहीं लिया जा सका।", "ચુકવણી રદ થઈ શકી નહીં."],
  ["This buyer already has a payment of {n} dated {d}.", "इस खरीदार का {d} का {n} का भुगतान पहले से दर्ज है।", "આ ખરીદદારની {d} ની {n} ની ચુકવણી પહેલેથી નોંધાયેલી છે."],
  ["A payment with this reference number is already recorded.", "इस संदर्भ नंबर का भुगतान पहले से दर्ज है।", "આ સંદર્ભ નંબરની ચુકવણી પહેલેથી નોંધાયેલી છે."],
  ["Your books already show {n} received on this bill, without a date.", "आपके हिसाब में इस बिल पर {n} पहले से मिला दिखता है, बिना तारीख के।", "તમારા હિસાબમાં આ બિલ પર {n} પહેલેથી મળેલા બતાવાય છે, તારીખ વગર."],
  ["This date is before the bill was made.", "यह तारीख बिल बनने से पहले की है।", "આ તારીખ બિલ બન્યા પહેલાંની છે."],
  ["This bill is settled, so it cannot be changed.", "यह बिल चुकता है, इसलिए बदला नहीं जा सकता।", "આ બિલ ચૂકવાઈ ગયું છે, એટલે બદલી શકાતું નથી."],
  ["Resolve the dispute before changing this bill.", "यह बिल बदलने से पहले विवाद सुलझाएँ।", "આ બિલ બદલતાં પહેલાં વિવાદ ઉકેલો."],
  ["This bill has an installment plan. Decline or finish the plan before changing it.", "इस बिल पर किस्त योजना है। बदलने से पहले योजना को अस्वीकार या पूरा करें।", "આ બિલ પર હપ્તાની યોજના છે. બદલતાં પહેલાં યોજના નકારો અથવા પૂરી કરો."],
  ["The buyer promised a date for this bill. It can be changed after that date passes.", "खरीदार ने इस बिल के लिए तारीख दी है। वह तारीख निकलने के बाद इसे बदला जा सकता है।", "ખરીદદારે આ બિલ માટે તારીખ આપી છે. તે તારીખ વીત્યા પછી તે બદલી શકાય છે."],

  // Reminders and calls (delivery.ts)
  ["Simulated, not sent", "केवल अभ्यास, भेजा नहीं गया", "ફક્ત અભ્યાસ, મોકલાયું નથી"],
  ["The buyer did not get this. Call them, or send it from your own WhatsApp.", "यह खरीदार को नहीं मिला। उन्हें कॉल करें या अपने WhatsApp से भेजें।", "આ ખરીદદારને મળ્યું નથી. તેમને કૉલ કરો અથવા તમારા WhatsApp થી મોકલો."],
  ["Sending", "भेजा जा रहा है", "મોકલાઈ રહ્યું છે"],
  ["Waiting for allowed hours.", "तय समय का इंतज़ार है।", "નક્કી કરેલા સમયની રાહ છે."],
  ["Not confirmed yet. Wait.", "अभी पुष्टि नहीं हुई। इंतज़ार करें।", "હજી પુષ્ટિ થઈ નથી. રાહ જુઓ."],
  ["Next try after {x}.", "अगली कोशिश {x} के बाद।", "આગલો પ્રયાસ {x} પછી."],
  ["Sent, not confirmed", "भेजा गया, पुष्टि नहीं हुई", "મોકલાયું, પુષ્ટિ થઈ નથી"],
  ["The email service took it. Wait for the buyer’s mail server to confirm.", "ईमेल सेवा ने ले लिया है। खरीदार के मेल सर्वर की पुष्टि का इंतज़ार करें।", "ઇમેઇલ સેવાએ લઈ લીધું છે. ખરીદદારના મેઇલ સર્વરની પુષ્ટિની રાહ જુઓ."],
  ["Delivered", "पहुँच गया", "પહોંચી ગયું"],
  ["It reached the buyer’s mail server. Give them time to pay.", "यह खरीदार के मेल सर्वर तक पहुँच गया। उन्हें चुकाने का समय दें।", "તે ખરીદદારના મેઇલ સર્વર સુધી પહોંચ્યું. તેમને ચૂકવવાનો સમય આપો."],
  ["Not delivered", "नहीं पहुँचा", "પહોંચ્યું નહીં"],
  ["The buyer’s mail server refused it this time. Call them, or try again.", "खरीदार के मेल सर्वर ने इस बार मना कर दिया। उन्हें कॉल करें या फिर कोशिश करें।", "ખરીદદારના મેઇલ સર્વરે આ વખતે ના પાડી. તેમને કૉલ કરો અથવા ફરી પ્રયાસ કરો."],
  ["This address does not work. Ask the buyer for the right one.", "यह पता काम नहीं करता। खरीदार से सही पता पूछें।", "આ સરનામું કામ કરતું નથી. ખરીદદારને સાચું સરનામું પૂછો."],
  ["The buyer’s mail server refused it. Check the address with them.", "खरीदार के मेल सर्वर ने मना कर दिया। उनसे पता जाँच लें।", "ખરીદદારના મેઇલ સર્વરે ના પાડી. તેમની સાથે સરનામું ચકાસો."],
  ["Marked as spam", "स्पैम बताया गया", "સ્પામ ગણાવાયું"],
  ["All reminders to this buyer have stopped. Call them instead.", "इस खरीदार के सभी रिमाइंडर बंद हो गए हैं। उन्हें कॉल करें।", "આ ખરીદદારનાં બધાં રિમાઇન્ડર બંધ થયાં છે. તેમને કૉલ કરો."],
  ["Not sent", "नहीं भेजा गया", "મોકલાયું નથી"],
  ["The email service refused our sending address. Tell whoever runs the server.", "ईमेल सेवा ने हमारा भेजने वाला पता नहीं माना। सर्वर चलाने वाले को बताएँ।", "ઇમેઇલ સેવાએ અમારું મોકલવાનું સરનામું સ્વીકાર્યું નહીં. સર્વર ચલાવનારને જણાવો."],
  ["The email service was busy every time. Try again, or call the buyer.", "ईमेल सेवा हर बार व्यस्त थी। फिर कोशिश करें या खरीदार को कॉल करें।", "ઇમેઇલ સેવા દર વખતે વ્યસ્ત હતી. ફરી પ્રયાસ કરો અથવા ખરીદદારને કૉલ કરો."],
  ["The email service refused it. Check the buyer’s address, or call them.", "ईमेल सेवा ने मना कर दिया। खरीदार का पता जाँचें या उन्हें कॉल करें।", "ઇમેઇલ સેવાએ ના પાડી. ખરીદદારનું સરનામું તપાસો અથવા તેમને કૉલ કરો."],
  ["Not sent, no longer needed", "नहीं भेजा गया, अब ज़रूरत नहीं", "મોકલાયું નથી, હવે જરૂર નથી"],
  ["Not sure it was sent", "पक्का नहीं कि भेजा गया", "ખાતરી નથી કે મોકલાયું"],
  ["The email service gave no clear answer. Ask the buyer before sending another.", "ईमेल सेवा से साफ़ जवाब नहीं मिला। दूसरा भेजने से पहले खरीदार से पूछें।", "ઇમેઇલ સેવા પાસેથી સ્પષ્ટ જવાબ મળ્યો નહીં. બીજું મોકલતાં પહેલાં ખરીદદારને પૂછો."],
  ["Call scheduled", "कॉल तय है", "કૉલ નક્કી છે"],
  ["Planned for {x}.", "{x} के लिए तय है।", "{x} માટે નક્કી છે."],
  ["Practice call, nobody was called", "अभ्यास कॉल, किसी को कॉल नहीं गई", "અભ્યાસ કૉલ, કોઈને કૉલ ગયો નથી"],
  ["Record the practice reply, or call the buyer yourself.", "अभ्यास का जवाब दर्ज करें या खरीदार को खुद कॉल करें।", "અભ્યાસનો જવાબ નોંધો અથવા ખરીદદારને જાતે કૉલ કરો."],
  ["Practice call finished", "अभ्यास कॉल पूरी हुई", "અભ્યાસ કૉલ પૂરો થયો"],
  ["Nobody’s phone rang. Call the buyer yourself if it matters.", "किसी का फ़ोन नहीं बजा। ज़रूरी हो तो खरीदार को खुद कॉल करें।", "કોઈનો ફોન વાગ્યો નથી. જરૂરી હોય તો ખરીદદારને જાતે કૉલ કરો."],
  ["Calling, no result yet", "कॉल जा रही है, नतीजा अभी नहीं", "કૉલ જઈ રહ્યો છે, પરિણામ હજી નથી"],
  ["Wait for the result before calling again.", "फिर कॉल करने से पहले नतीजे का इंतज़ार करें।", "ફરી કૉલ કરતાં પહેલાં પરિણામની રાહ જુઓ."],
  ["Call answered", "कॉल उठाई गई", "કૉલ ઉપાડ્યો"],
  ["A machine can answer too. If they pressed no key, call them yourself.", "मशीन भी कॉल उठा सकती है। कोई बटन न दबाया हो तो खुद कॉल करें।", "મશીન પણ કૉલ ઉપાડી શકે. કોઈ બટન ન દબાવ્યું હોય તો જાતે કૉલ કરો."],
  ["Line was busy", "लाइन व्यस्त थी", "લાઇન વ્યસ્ત હતી"],
  ["Nobody answered", "किसी ने नहीं उठाया", "કોઈએ ઉપાડ્યો નહીં"],
  ["They did not hear the reminder. Call later.", "उन्होंने रिमाइंडर नहीं सुना। बाद में कॉल करें।", "તેમણે રિમાઇન્ડર સાંભળ્યું નથી. પછી કૉલ કરો."],
  ["Call ended before it was answered", "उठाने से पहले कॉल कट गई", "ઉપાડે તે પહેલાં કૉલ કપાઈ ગયો"],
  ["They did not hear the reminder. Call them yourself.", "उन्होंने रिमाइंडर नहीं सुना। खुद कॉल करें।", "તેમણે રિમાઇન્ડર સાંભળ્યું નથી. જાતે કૉલ કરો."],
  ["Call could not connect", "कॉल नहीं जुड़ी", "કૉલ જોડાયો નહીં"],
  ["Check the phone number with the buyer.", "खरीदार से फ़ोन नंबर जाँच लें।", "ખરીદદાર સાથે ફોન નંબર ચકાસો."],
  ["Call not placed", "कॉल नहीं की गई", "કૉલ કરાયો નથી"],
  ["Twilio refused it. Check the number, or tell whoever runs the server.", "Twilio ने मना कर दिया। नंबर जाँचें या सर्वर चलाने वाले को बताएँ।", "Twilio એ ના પાડી. નંબર તપાસો અથવા સર્વર ચલાવનારને જણાવો."],
  ["Call not placed, rules did not allow it", "कॉल नहीं की गई, नियमों में अनुमति नहीं थी", "કૉલ કરાયો નથી, નિયમોમાં મંજૂરી નહોતી"],
  ["Call cancelled", "कॉल रद्द", "કૉલ રદ"],
  ["Not sure the call went through", "पक्का नहीं कि कॉल हुई", "ખાતરી નથી કે કૉલ થયો"],
  ["Twilio gave no result. Ask the buyer before calling again.", "Twilio से नतीजा नहीं मिला। फिर कॉल करने से पहले खरीदार से पूछें।", "Twilio પાસેથી પરિણામ મળ્યું નહીં. ફરી કૉલ કરતાં પહેલાં ખરીદદારને પૂછો."],
  ["Planned", "तय है", "નક્કી છે"],
  ["Waiting: {x} IST; allowed {y}.", "रुका है: अभी {x} बजे हैं, अनुमति {y} तक।", "રોકાયેલું છે: હમણાં {x} વાગ્યા છે, મંજૂરી {y} સુધી."],
  ["Buyer opted out of reminders", "खरीदार ने रिमाइंडर बंद करवाए हैं", "ખરીદદારે રિમાઇન્ડર બંધ કરાવ્યાં છે"],
  ["No WhatsApp opt-in from this buyer", "इस खरीदार ने WhatsApp की सहमति नहीं दी", "આ ખરીદદારે WhatsApp ની સંમતિ આપી નથી"],
  ["No email address on file", "ईमेल पता सेव नहीं है", "ઇમેઇલ સરનામું સચવાયેલું નથી"],
  ["{x} is not a working day", "{x} को काम का दिन नहीं है", "{x} કામનો દિવસ નથી"],
  ["{a}/{b} today, {c}/{d} in 7 days", "आज {a}/{b}, 7 दिन में {c}/{d}", "આજે {a}/{b}, 7 દિવસમાં {c}/{d}"],
  ["Sunday", "रविवार", "રવિવાર"],
  ["Monday", "सोमवार", "સોમવાર"],
  ["Tuesday", "मंगलवार", "મંગળવાર"],
  ["Wednesday", "बुधवार", "બુધવાર"],
  ["Thursday", "गुरुवार", "ગુરુવાર"],
  ["Friday", "शुक्रवार", "શુક્રવાર"],
  ["Saturday", "शनिवार", "શનિવાર"],
  ["Waiting: {x}.", "रुका है: {x}।", "રોકાયેલું છે: {x}."],
  ["Goes out when it is due, within your rules.", "समय आने पर आपके नियमों के भीतर जाएगा।", "સમય આવતાં તમારા નિયમોમાં રહીને જશે."],
  ["The bills in it are paid. Nothing to do.", "इसके बिल चुकता हैं। कुछ नहीं करना है।", "તેનાં બિલ ચૂકવાઈ ગયાં છે. કંઈ કરવાનું નથી."],
  ["The buyer asked for no reminders. Do not send another.", "खरीदार ने रिमाइंडर बंद करने को कहा है। दूसरा न भेजें।", "ખરીદદારે રિમાઇન્ડર બંધ કરવા કહ્યું છે. બીજું ન મોકલો."],
  ["A bill in it is disputed. Settle that before reminding again.", "इसका एक बिल विवाद में है। फिर याद दिलाने से पहले उसे सुलझाएँ।", "તેનું એક બિલ વિવાદમાં છે. ફરી યાદ કરાવતાં પહેલાં તે ઉકેલો."],
  ["The buyer promised a date. Wait until then.", "खरीदार ने तारीख का वादा किया है। तब तक इंतज़ार करें।", "ખરીદદારે તારીખનું વચન આપ્યું છે. ત્યાં સુધી રાહ જુઓ."],
  ["Planned again. It goes out with the next run, within your rules.", "फिर से तय किया गया। अगली बारी में आपके नियमों के भीतर जाएगा।", "ફરી નક્કી કરાયું. આગલા વારામાં તમારા નિયમોમાં રહીને જશે."],
  ["It could not be planned again.", "इसे फिर से तय नहीं किया जा सका।", "તેને ફરી નક્કી કરી શકાયું નહીં."],
  ["This reminder cannot be sent again: it may have arrived, a newer one went out, the bills are paid, or it already failed several times. Call the buyer instead.", "यह रिमाइंडर फिर नहीं भेजा जा सकता: शायद पहुँच चुका है, नया जा चुका है, बिल चुकता हैं, या यह कई बार असफल रहा। खरीदार को कॉल करें।", "આ રિમાઇન્ડર ફરી મોકલી શકાતું નથી: કદાચ પહોંચી ગયું છે, નવું જઈ ચૂક્યું છે, બિલ ચૂકવાઈ ગયાં છે, અથવા તે ઘણી વાર નિષ્ફળ ગયું. ખરીદદારને કૉલ કરો."],
  ["Reminders could not run.", "रिमाइंडर नहीं चल सके।", "રિમાઇન્ડર ચાલી શક્યાં નહીં."],
  ["Saved, ready to send", "सेव हुआ, भेजने को तैयार", "સચવાયું, મોકલવા તૈયાર"],
  ["Try {n} started", "कोशिश {n} शुरू हुई", "પ્રયાસ {n} શરૂ થયો"],
  ["Asked to plan it again", "फिर से तय करने को कहा गया", "ફરી નક્કી કરવા કહેવાયું"],
  ["Buyer opened the payment link", "खरीदार ने भुगतान लिंक खोला", "ખરીદદારે ચુકવણી લિંક ખોલી"],
  ["Held until allowed hours.", "तय समय तक रोका गया।", "નક્કી કરેલા સમય સુધી રોકાયું."],
  ["The email service was busy. Not sent.", "ईमेल सेवा व्यस्त थी। नहीं भेजा गया।", "ઇમેઇલ સેવા વ્યસ્ત હતી. મોકલાયું નથી."],
  ["No clear answer from the email service.", "ईमेल सेवा से साफ़ जवाब नहीं।", "ઇમેઇલ સેવા પાસેથી સ્પષ્ટ જવાબ નહીં."],
  ["The email service took it", "ईमेल सेवा ने ले लिया", "ઇમેઇલ સેવાએ લઈ લીધું"],
  ["Scheduled", "तय हुई", "નક્કી થયો"],
  ["Scheduled for {x}", "{x} के लिए तय हुई", "{x} માટે નક્કી થયો"],
  ["Buyer’s reply: {x}", "खरीदार का जवाब: {x}", "ખરીદદારનો જવાબ: {x}"],
  ["Practice reply: {x}", "अभ्यास का जवाब: {x}", "અભ્યાસનો જવાબ: {x}"],
  ["Twilio took the call", "Twilio ने कॉल ले ली", "Twilio એ કૉલ લીધો"],
  ["No clear answer from Twilio", "Twilio से साफ़ जवाब नहीं", "Twilio પાસેથી સ્પષ્ટ જવાબ નહીં"],
  ["Call started", "कॉल शुरू हुई", "કૉલ શરૂ થયો"],
  ["Not saved. Write a short note of what you did.", "सेव नहीं हुआ। आपने क्या किया, छोटा नोट लिखें।", "સચવાયું નથી. તમે શું કર્યું તેની ટૂંકી નોંધ લખો."],

  // What a buyer can be told on the payment page (invoicePayments.ts, promises.ts, installments.ts, disputes.ts)
  ["Choose at least one invoice to pay.", "चुकाने के लिए कम से कम एक बिल चुनें।", "ચૂકવવા માટે ઓછામાં ઓછું એક બિલ પસંદ કરો."],
  ["one of these invoices cannot be paid here (already paid, disputed or not yours)", "इनमें से एक बिल यहाँ नहीं चुकाया जा सकता (चुकता है, विवाद में है या आपका नहीं है)", "આમાંથી એક બિલ અહીં ચૂકવી શકાતું નથી (ચૂકવાઈ ગયું છે, વિવાદમાં છે અથવા તમારું નથી)"],
  ["This installment changed. Refresh the payment page.", "यह किस्त बदल गई है। भुगतान पेज फिर से खोलें।", "આ હપ્તો બદલાયો છે. ચુકવણી પેજ ફરી ખોલો."],
  ["The amount changed. Refresh the payment page.", "रकम बदल गई है। भुगतान पेज फिर से खोलें।", "રકમ બદલાઈ છે. ચુકવણી પેજ ફરી ખોલો."],
  ["Choose an invoice and reason, then describe the problem in 3 to 1,000 characters.", "बिल और कारण चुनें, फिर 3 से 1,000 अक्षरों में समस्या बताएँ।", "બિલ અને કારણ પસંદ કરો, પછી 3 થી 1,000 અક્ષરમાં સમસ્યા જણાવો."],
  ["This invoice is unavailable or already under review.", "यह बिल उपलब्ध नहीं है या पहले से जाँच में है।", "આ બિલ ઉપલબ્ધ નથી અથવા પહેલેથી તપાસમાં છે."],
  ["This invoice is already under review.", "यह बिल पहले से जाँच में है।", "આ બિલ પહેલેથી તપાસમાં છે."],
  ["Choose an invoice.", "बिल चुनें।", "બિલ પસંદ કરો."],
  ["Choose two to four installments.", "दो से चार किस्तें चुनें।", "બે થી ચાર હપ્તા પસંદ કરો."],
  ["Enter increasing dates starting tomorrow, within one year.", "कल से शुरू करके एक साल के भीतर, बढ़ते क्रम में तारीखें डालें।", "આવતીકાલથી શરૂ કરીને એક વર્ષની અંદર, વધતા ક્રમમાં તારીખો નાખો."],
  ["Fill every amount or leave all amounts blank for an equal split.", "सभी रकम भरें, या बराबर बाँटने के लिए सभी खाली छोड़ें।", "બધી રકમ ભરો, અથવા સરખા ભાગ માટે બધી ખાલી રાખો."],
  ["Each installment must be at least ₹1.", "हर किस्त कम से कम ₹1 की हो।", "દરેક હપ્તો ઓછામાં ઓછો ₹1 નો હોવો જોઈએ."],
  ["Installments must add up to the exact unpaid balance.", "किस्तों का जोड़ बकाया रकम के ठीक बराबर हो।", "હપ્તાનો સરવાળો બાકી રકમ જેટલો જ હોવો જોઈએ."],
  ["Choose an open invoice without a payment promise.", "ऐसा खुला बिल चुनें जिस पर भुगतान की तारीख न दी हो।", "એવું ખુલ્લું બિલ પસંદ કરો જેના પર ચુકવણીની તારીખ આપી ન હોય."],
  ["This invoice already has a request or an approved plan.", "इस बिल पर पहले से अनुरोध या मंज़ूर योजना है।", "આ બિલ પર પહેલેથી વિનંતી અથવા મંજૂર યોજના છે."],
  ["Choose a date.", "तारीख चुनें।", "તારીખ પસંદ કરો."],
  ["Choose at least one invoice for this date.", "इस तारीख के लिए कम से कम एक बिल चुनें।", "આ તારીખ માટે ઓછામાં ઓછું એક બિલ પસંદ કરો."],
  ["This payment page was not found.", "यह भुगतान पेज नहीं मिला।", "આ ચુકવણી પેજ મળ્યું નહીં."],
  ["Choose a date within the next {n} days.", "अगले {n} दिनों के भीतर की तारीख चुनें।", "આગામી {n} દિવસની અંદરની તારીખ પસંદ કરો."],
  ["One of these invoices is already paid or under review.", "इनमें से एक बिल चुकता है या जाँच में है।", "આમાંથી એક બિલ ચૂકવાઈ ગયું છે અથવા તપાસમાં છે."],
  ["This invoice already has an installment request or plan.", "इस बिल पर पहले से किस्त का अनुरोध या योजना है।", "આ બિલ પર પહેલેથી હપ્તાની વિનંતી અથવા યોજના છે."],
  ["These invoices are not due until after that date.", "इन बिलों की देय तिथि उस तारीख के बाद है।", "આ બિલની ચુકવણી તારીખ તે તારીખ પછીની છે."],
  ["You have already chosen a date for one of these invoices. Please contact the seller directly.", "इनमें से एक बिल के लिए आप पहले ही तारीख चुन चुके हैं। विक्रेता से सीधे बात करें।", "આમાંથી એક બિલ માટે તમે પહેલેથી તારીખ પસંદ કરી છે. વેચનારનો સીધો સંપર્ક કરો."],
  ["Wrong invoice or amount", "गलत बिल या रकम", "ખોટું બિલ અથવા રકમ"],
  ["Goods not received", "माल नहीं मिला", "માલ મળ્યો નથી"],
  ["Damaged or incomplete delivery", "माल खराब या अधूरा मिला", "માલ ખરાબ અથવા અધૂરો મળ્યો"],
  ["Payment already made", "भुगतान पहले ही कर दिया", "ચુકવણી પહેલેથી કરી દીધી"],
  ["Other", "अन्य", "અન્ય"],
  ["This code does not work. It may be mistyped, used or expired. After five wrong tries you need a new one.", "यह कोड काम नहीं करता। शायद गलत लिखा है, इस्तेमाल हो चुका है या समय निकल गया है। पाँच गलत कोशिशों के बाद नया कोड चाहिए।", "આ કોડ કામ કરતો નથી. કદાચ ખોટો લખાયો છે, વપરાઈ ગયો છે અથવા સમય વીતી ગયો છે. પાંચ ખોટા પ્રયાસ પછી નવો કોડ જોઈએ."],
  ["Code sent. It works once, for 10 minutes. Check your spam folder too.", "कोड भेज दिया। यह 10 मिनट तक, एक बार काम करता है। स्पैम फ़ोल्डर भी देखें।", "કોડ મોકલ્યો છે. તે 10 મિનિટ સુધી, એક વાર કામ કરે છે. સ્પામ ફોલ્ડર પણ જુઓ."],
  ["No code could be sent now. Ask the business for one instead.", "अभी कोड नहीं भेजा जा सका। व्यवसाय से कोड माँगें।", "હમણાં કોડ મોકલી શકાયો નહીં. વ્યવસાય પાસેથી કોડ માગો."],
];

const exact = new Map(MESSAGES.map((row) => [row[0], row]));
const patterns = MESSAGES.filter(([en]) => en.includes("{")).map((row) => ({
  row,
  names: [...row[0].matchAll(/\{(\w+)\}/g)].map((m) => m[1]!),
  // A value has no semicolon, because reasons are joined with one.
  re: new RegExp(`^${row[0].replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w+\}/g, "([^;]+?)")}$`),
}));

function whole(text: string, lang: Lang): string | null {
  const row = exact.get(text);
  if (row) return row[COLUMN[lang]];
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (m) return fill(p.row[COLUMN[lang]], Object.fromEntries(p.names.map((n, i) => [n, whole(m[i + 1]!, lang) ?? months(m[i + 1]!, lang)])));
  }
  return null;
}

/** A server message in the reader's language. Handles "Column: problem", several problems, and several sentences. */
export function localize(text: string, lang: Lang): string {
  if (lang === "en") return text;
  const all = whole(text, lang);
  if (all !== null) return all;
  const named = /^([^:;.]+): (.+)$/s.exec(text);
  if (named && exact.has(named[1]!)) return `${exact.get(named[1]!)![COLUMN[lang]]}: ${localize(named[2]!, lang)}`;
  if (text.includes("; ")) return text.split("; ").map((x) => localize(x, lang)).join("; ");
  // The longest run of sentences that has a row, then the rest.
  const parts = text.split(/(?<=[.?!]) /);
  for (let n = parts.length - 1; n > 0; n--) {
    const start = whole(parts.slice(0, n).join(" "), lang);
    if (start !== null) return `${start} ${localize(parts.slice(n).join(" "), lang)}`;
  }
  return parts.length > 1 ? `${parts[0]} ${localize(parts.slice(1).join(" "), lang)}` : text;
}
