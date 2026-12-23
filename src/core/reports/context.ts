import { createContext } from "react"
import type { ReportId, ReportState } from "./state"

/** The report a figure is on, so its link can say where its records come from. */
export const ReportContext = createContext<{ report: ReportId; state: ReportState } | null>(null)
