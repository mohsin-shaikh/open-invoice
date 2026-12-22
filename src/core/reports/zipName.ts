import type { ReportState } from "./state"

/** The business's name without what a file's name can't have, then the period. */
export function zipName(business: string, { from, to }: Pick<ReportState, "from" | "to">) {
  const safe = business
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .replace(/^[. ]+|[. ]+$/g, "")
  return `${safe || "Accounts"} ${from ? `${from} to ${to}` : `up to ${to}`}.zip`
}
