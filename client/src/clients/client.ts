export type Client = {
  id: string
  name: string
  email: string
  address: string
}

export function blankClient(start: Partial<Client> = {}): Client {
  return { id: crypto.randomUUID(), name: "", email: "", address: "", ...start }
}
