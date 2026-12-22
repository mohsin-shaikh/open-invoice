import { modulesQuery } from "../../db/repos/settings"
import { movementsQuery } from "../../db/repos/stock"
import { useRead } from "../read"

/** The movements a document still has in effect, and only while Stock is on. */
export function useMovedStock(documentId: string) {
  const movements = useRead(movementsQuery({ document_id: documentId }))
  const modules = useRead(modulesQuery)
  if (!movements || !modules?.includes("stock")) return false
  return movements.some((movement) => movement.reason !== "void" && !movement.reversed)
}
