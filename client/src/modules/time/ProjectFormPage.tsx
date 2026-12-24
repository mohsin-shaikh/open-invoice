import { toast } from "@ui-sdk/react/toast"
import { useEffect, useRef, useState } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router"
import {
  CurrencySelect,
  DecimalInput,
  fieldId,
  PartyPicker,
  problemAt,
  showProblems,
  TextAreaField,
  TextField,
  useLeaveGuard,
} from "../../core/fields"
import { FormPage, type FormError } from "../../core/FormPage"
import { href } from "../../core/modules"
import { useRead } from "../../core/read"
import { RecordNotFound } from "../../core/RecordNotFound"
import { useStore } from "../../db/hooks"
import { projectQuery, saveProject, type ProjectListItem } from "../../db/repos/projects"

const LABELS = { party_id: "Client", name: "Name", hourly_rate: "Hourly rate", currency: "Currency" }

function ProjectForm({ project, client }: { project?: ProjectListItem; client: string | null }) {
  const store = useStore()
  const navigate = useNavigate()
  const [initial] = useState(() => ({
    party_id: project?.party_id ?? client ?? "",
    name: project?.name ?? "",
    hourly_rate: project?.hourly_rate ?? "",
    currency: project?.currency ?? "",
    notes: project?.notes ?? "",
  }))
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<FormError[]>([])
  const [savedId, setSavedId] = useState<string>()
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const dirty = JSON.stringify(values) !== JSON.stringify(initial)
  const guard = useLeaveGuard(dirty && !savedId, values.name.trim() || "this project")
  const locked = Boolean(project && project.minutes.billed > 0)

  useEffect(() => {
    if (savedId) void navigate(href(`time/projects/${savedId}`))
  }, [savedId, navigate])

  const set = (changes: Partial<typeof values>) => setValues((current) => ({ ...current, ...changes }))

  const save = async () => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try {
      const id = await store.write((db, actor) =>
        saveProject(db, { ...values, id: project?.id }, actor),
      )
      toast(`${project ? "Saved" : "Added"} ${values.name.trim()}`)
      setSavedId(id)
    } catch (error) {
      setErrors(showProblems(error, LABELS))
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <FormPage
        title={project ? `Edit ${project.name}` : "New project"}
        errors={errors}
        saving={saving}
        onSubmit={() => void save()}
        onCancel={() =>
          void navigate(
            href(
              project
                ? `time/projects/${project.id}`
                : client
                  ? `clients/${client}`
                  : "time/projects",
            ),
          )
        }
      >
        {locked && (
          <p className="nx-muted">
            Its time is on an invoice, so the client and currency can't change.
          </p>
        )}
        <PartyPicker
          id={fieldId("party_id")}
          error={problemAt(errors, "party_id")}
          disabled={locked}
          value={values.party_id || null}
          // A new client's project takes their currency.
          onValueChange={(id) => set({ party_id: id ?? "", currency: "" })}
        />
        <TextField
          label="Name"
          id={fieldId("name")}
          error={problemAt(errors, "name")}
          autoComplete="off"
          value={values.name}
          onValueChange={(name) => set({ name })}
        />
        <DecimalInput
          label="Hourly rate"
          id={fieldId("hourly_rate")}
          error={problemAt(errors, "hourly_rate")}
          description="Left empty, its time can't be priced until there is one."
          value={values.hourly_rate}
          onValueChange={(hourly_rate) => set({ hourly_rate })}
        />
        <CurrencySelect
          id={fieldId("currency")}
          error={problemAt(errors, "currency")}
          disabled={locked}
          defaultOption={values.currency ? undefined : "The client's currency"}
          value={values.currency}
          onValueChange={(currency) => set({ currency })}
        />
        <TextAreaField
          label="Notes"
          description="Only you see these."
          value={values.notes}
          onValueChange={(notes) => set({ notes })}
        />
      </FormPage>
      {guard.dialog}
    </>
  )
}

export function ProjectFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const project = useRead(projectQuery(id ?? ""))
  if (!id) return <ProjectForm client={params.get("client")} />
  if (project === undefined) return null
  if (!project) {
    return <RecordNotFound title="Project not found" list="Projects" path="time/projects" />
  }
  return <ProjectForm key={project.id} project={project} client={null} />
}
