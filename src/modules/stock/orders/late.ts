import { today } from "../../../core/read"

/** Its delivery date has passed and more is still expected. */
export const isLate = ({ state, due_date }: { state: string; due_date: string | null }) =>
  (state === "ordered" || state === "partly_received") && due_date !== null && due_date < today()
