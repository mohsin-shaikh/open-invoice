import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "@ui-sdk/react/command"
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogShortcut,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog"
import { useEffect, useState } from "react"

export type AppCommand = { id: string; label: string; hint?: string; run: () => void }
export type CommandSection = {
  label: string
  commands: AppCommand[]
  /** Commands found for what is typed, asked for only while the menu is open. */
  search?: (text: string) => Promise<AppCommand[]>
}

export function CommandMenu({ groups }: { groups: readonly CommandSection[] }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [found, setFound] = useState<Record<string, AppCommand[]>>({})
  if (!open && text) {
    setText("")
    setFound({})
  }
  const searched = groups.find((group) => group.search)
  const search = searched?.search
  const label = searched?.label ?? ""

  useEffect(() => {
    if (!open || !search || !text.trim()) return
    let stale = false
    search(text).then(
      (commands) => !stale && setFound({ [label]: commands }),
      (error: unknown) => console.error(error),
    )
    return () => {
      stale = true
    }
  }, [open, text, label, search])

  const shown = groups.map((group) =>
    group.search ? { ...group, commands: (text.trim() && found[group.label]) || [] } : group,
  )

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger shortcut="mod+k" className="nx-command-trigger">
        Commands
        <DialogShortcut />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="nx-command-dialog">
        <DialogTitle className="nx-sr">Command menu</DialogTitle>
        <Command
          query={text}
          onQueryChange={(next) => setText(next)}
          onAction={(id) => {
            setOpen(false)
            shown.flatMap((group) => group.commands).find((command) => command.id === id)?.run()
          }}
        >
          <CommandInput aria-label="Search commands" placeholder="Type a command" />
          <CommandEmpty>No matching commands.</CommandEmpty>
          <CommandList>
            {shown.map((group) => (
              <CommandGroup key={group.label}>
                <CommandGroupLabel>{group.label}</CommandGroupLabel>
                {group.commands.map((command) => (
                  <CommandItem
                    key={command.id}
                    value={command.id}
                    keywords={command.hint ? [command.hint] : undefined}
                  >
                    <span>{command.label}</span>
                    {command.hint && <span className="nx-command-hint">{command.hint}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
