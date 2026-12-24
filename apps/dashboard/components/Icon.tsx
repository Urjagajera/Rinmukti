const paths = {
  home: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  bill: "M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21z M9 8h6 M9 12h4",
  people: "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3.5 3.5 0 0 1 0 7 M18 14a5 5 0 0 1 4 5v2",
  phone: "M4 3h4l2 5-2.6 2.4a15 15 0 0 0 6.2 6.2L16 14l5 2v4a2 2 0 0 1-2 2C10 21 3 14 2 5a2 2 0 0 1 2-2Z",
  calendar: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2 M7 3v4m10-4v4M3 10h18M8 15h2m4 0h2",
  wallet: "M20 8H5a2 2 0 0 1 0-4h13v4 M3 6v12q0 2 2 2h15V8 M21 12h-5a2 2 0 0 0 0 4h5z",
  chart: "M3 3v17h18 M7 14l4-5 4 3 6-8",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2",
  shield: "M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M9 12l2 2 4-5",
  flag: "M5 21V4q3-2 7 0t8 0v10q-4 2-8 0t-7 0",
  file: "M5 2h9l5 5v15H5z M14 2v6h5 M9 12h6 M9 16h4",
  chat: "M21 11.5a9 9 0 0 1-13 8L3 21l1.5-5A9 9 0 1 1 21 11.5Z M8 10h8m-8 4h5",
  voice: "M2 10v4m4-8v12m4-15v18m4-14v10m4-12v14m4-9v4",
  upload: "M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M12 15V3m-5 5 5-5 5 5",
  spark: "M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9Z M19 2v6m-3-3h6",
  settings: "M4 7h4m4 0h8M4 17h8m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  cycle: "M21 9A9 9 0 0 0 5 6L3 9m0-6v6h6 M3 15a9 9 0 0 0 16 3l2-3m0 6v-6h-6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  menu: "M3 6h18M3 12h18M3 18h18",
  close: "M5 5l14 14M19 5 5 19",
  moon: "M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  down: "M6 9l6 6 6-6",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  bars: "M5 20V9m7 11V4m7 16v-7",
  table: "M3 4h18v16H3zM3 9h18M3 15h18M10 9v11",
  received: "M18 6 6 18m0-10v10h10",
  office: "M3 21h18M5 21V3h10v18m0-13h4v13M9 7h2m-2 4h2m-2 4h2",
};
export type SymbolName = keyof typeof paths;
export function Icon({ name, size = 18 }: { name: SymbolName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
