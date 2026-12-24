import type { AppModule } from "../core/modules"
import { expenses } from "./expenses"
import { quotes } from "./quotes"
import { recurring } from "./recurring"
import { stock } from "./stock"
import { time } from "./time"

export const modules: readonly AppModule[] = [quotes, recurring, expenses, time, stock]
