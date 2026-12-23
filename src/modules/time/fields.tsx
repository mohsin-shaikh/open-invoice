import { useState } from "react"
import { SearchPicker, TextField } from "../../core/fields"
import { useRead } from "../../core/read"
import { formatDuration, parseDuration } from "../../db/repos/time"
import { allProjects, BAD_DURATION } from "./shared"

type ProjectPickerProps = {
  value: string | null
  onValueChange: (id: string) => void
  id?: string
  error?: string
  hideLabel?: boolean
  disabled?: boolean
}

/** Projects that take new time, and the one already chosen. */
export function ProjectPicker({ value, onValueChange, ...field }: ProjectPickerProps) {
  const projects = useRead(allProjects) ?? []
  return (
    <SearchPicker
      {...field}
      label="Project"
      placeholder="Search projects"
      emptyText="No projects yet."
      value={value}
      options={projects
        .filter((project) => !project.archived_at || project.id === value)
        .map(({ id, name, party_name }) => ({ value: id, label: name, detail: party_name }))}
      onValueChange={(id) => id && onValueChange(id)}
    />
  )
}

type DurationFieldProps = {
  value: string
  onValueChange: (value: string) => void
  id: string
  error?: string
  disabled?: boolean
}

export function DurationField({ value, onValueChange, error, ...input }: DurationFieldProps) {
  const [left, setLeft] = useState(false)
  const minutes = parseDuration(value)
  return (
    <TextField
      {...input}
      label="Duration"
      autoComplete="off"
      error={error ?? (left && value.trim() && minutes === null ? BAD_DURATION : undefined)}
      description={
        minutes === null ? "Such as 1:30, 1.5 or 90m." : `That's ${formatDuration(minutes)}.`
      }
      value={value}
      onBlur={() => setLeft(true)}
      onValueChange={(next) => {
        setLeft(false)
        onValueChange(next)
      }}
    />
  )
}
