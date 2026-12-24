export const liquipediaUrl = (page: string) => `https://liquipedia.net/counterstrike/${encodeURIComponent(page.replace(/ /g, "_"))}`;

/** `BLAST/Bounty/2026` → "BLAST Bounty 2026". */
export const readablePageName = (page: string) => page.replace(/_/g, " ").split("/").join(" ");
