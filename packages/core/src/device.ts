/** M56: a browser's own description as words an owner knows. Only names from these lists come out, whatever was sent. */
const BROWSERS: Array<[RegExp, string]> = [
  [/\bEdg(e|A|iOS)?\//, "Edge"], [/\bOPR\/|\bOpera/, "Opera"], [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"], [/Chrome\/|CriOS\//, "Chrome"], [/Safari\//, "Safari"],
];
const SYSTEMS: Array<[RegExp, string]> = [
  [/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android(?=.*Mobile)/, "Android phone"], [/Android/, "Android tablet"],
  [/Windows/, "Windows computer"], [/Macintosh/, "Mac"], [/CrOS/, "Chromebook"], [/Linux/, "Linux computer"],
];

export function deviceName(userAgent: string | undefined): string {
  const ua = (userAgent ?? "").slice(0, 500);
  const find = (list: Array<[RegExp, string]>) => list.find(([r]) => r.test(ua))?.[1];
  const [browser, system] = [find(BROWSERS), find(SYSTEMS)];
  return browser && system ? `${browser}, ${system}` : system ?? browser ?? "Unknown device";
}
