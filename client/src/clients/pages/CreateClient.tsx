import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { blankClient } from "../client"
import { ClientForm } from "../components/ClientForm"
import { useClientForm } from "./useClientForm"

function CreateClient() {
  const navigate = useNavigate()
  const [start] = useState(() => blankClient())
  const { client, setClient, save, guard } = useClientForm(start)

  const create = async () => {
    if (!(await save())) return
    guard.allow()
    toast("Client added", { description: `${client.name.trim()} is saved in your clients.` })
    navigate("/clients")
  }

  return (
    <>
      <div className="page-head">
        <h2>New client</h2>
        <div className="actions">
          <Button render={<Link to="/clients" />}>Cancel</Button>
          <Button type="submit" form="client-form">
            Add client
          </Button>
        </div>
      </div>
      <ClientForm id="client-form" client={client} onChange={setClient} onSubmit={create} />
      {guard.dialog}
    </>
  )
}

export { CreateClient }
