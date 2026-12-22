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
import { useState } from "react"

export type AppCommand = { id: string; label: string; hint?: string; run: () => void }
export type CommandSection = { label: string; commands: AppCommand[] }

export function CommandMenu({ groups }: { groups: readonly CommandSection[] }) {
  const [open, setOpen] = useState(false)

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
          onAction={(id) => {
            setOpen(false)
            groups.flatMap((group) => group.commands).find((command) => command.id === id)?.run()
          }}
        >
          <CommandInput aria-label="Search commands" placeholder="Type a command" />
          <CommandEmpty>No matching commands.</CommandEmpty>
          <CommandList>
            {groups.map((group) => (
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
