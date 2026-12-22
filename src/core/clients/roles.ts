export type Role = "client" | "supplier"

export const ROLES = {
  client: { noun: "client", title: "Client", list: "Clients", path: "clients", flag: "is_client" },
  supplier: {
    noun: "supplier",
    title: "Supplier",
    list: "Suppliers",
    path: "suppliers",
    flag: "is_supplier",
  },
} as const
