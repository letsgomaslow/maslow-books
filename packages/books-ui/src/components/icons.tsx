/** 16px line icons (1.5px stroke, currentColor). Decorative: always paired with a text label. */
const PATHS = {
  menu: "M3 4.5h10M3 8h10M3 11.5h10",
  home: "M2.5 7.5 8 3l5.5 4.5V13a.5.5 0 0 1-.5.5H9.5V10h-3v3.5H3a.5.5 0 0 1-.5-.5Z",
  transactions: "M3 5h10M3 5l2.5-2.5M3 5l2.5 2.5M13 11H3m10 0-2.5-2.5M13 11l-2.5 2.5",
  tasks: "M3 3.5h10v9H3zM5.5 8l1.75 1.75L10.5 6.5",
  journal: "M4 2.5h7.5a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4zM4 2.5v11M6.5 5.5h4M6.5 8h4",
  invoice: "M4 2.5h5.5L12 5v8.5H4zM9.5 2.5V5H12M6 8h4M6 10.5h4",
  reports: "M3 13.5V8m3.5 5.5V5m3.5 8.5V9.5m3.5 4V3",
  chart: "M3 3.5h10M3 6.5h10M3 9.5h10M3 12.5h10M6 3.5v9",
  bank: "M2.5 6.5 8 3l5.5 3.5M3.5 6.5v5.5M6.5 6.5v5.5M9.5 6.5v5.5M12.5 6.5v5.5M2.5 13.5h11",
  settings:
    "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 1.75v1.5m0 9.5v1.5M1.75 8h1.5m9.5 0h1.5M3.6 3.6l1 1m6.8 6.8 1 1m0-8.8-1 1m-6.8 6.8-1 1",
  close: "M4 4l8 8M12 4l-8 8",
  chevronDown: "M4 6l4 4 4-4",
  chevronUp: "M4 10l4-4 4 4",
  sortAsc: "M8 12V4M5 7l3-3 3 3",
  sortDesc: "M8 4v8M5 9l3 3 3-3",
  sortNone: "M5.5 6 8 3.5 10.5 6M5.5 10 8 12.5 10.5 10",
  lock: "M4.5 7.5h7v6h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2",
  calendar: "M3 4h10v9.5H3zM3 7h10M5.5 2.5v3M10.5 2.5v3",
  upload: "M8 10.5V2.5M5 5.5l3-3 3 3M2.5 10.5v3h11v-3",
  receipt: "M4 2.5h8v11l-1.5-1-1.5 1-1.5-1-1.5 1-1.5-1-.5.33zM6 5.5h4M6 8h4M6 10.5h2",
  sync: "M13 8a5 5 0 0 1-8.5 3.5M3 8a5 5 0 0 1 8.5-3.5M11.5 2v2.5H9M4.5 14v-2.5H7",
  help: "M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM6.5 6.6a1.5 1.5 0 1 1 2.2 1.3c-.5.3-.7.6-.7 1.2M8 11.3v.2",
  rules: "M2.5 4h6M2.5 8h4M2.5 12h6M11 2.5 13.5 5 11 7.5M11 8.5l2.5 2.5-2.5 2.5",
  clock: "M8 13.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM8 5v3l2 1.5",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="mb-icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
