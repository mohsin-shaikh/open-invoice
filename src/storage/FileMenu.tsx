import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { useNavigate } from "react-router"
import { AlertIcon, CheckIcon, ChevronDownIcon, DatabaseIcon, SpinnerIcon } from "../shared/icons"
import { closeFileState, useStore } from "./store"

const status = {
  saved: { icon: <CheckIcon />, text: "Saved" },
  saving: { icon: <SpinnerIcon />, text: "Saving…" },
  failed: { icon: <AlertIcon />, text: "Couldn't save" },
}

function FileMenu() {
  const store = useStore()
  const navigate = useNavigate()
  const shown = status[store.status]

  return (
    <div className="file">
      <span className="save-status" data-status={store.status} aria-live="polite">
        {shown.icon}
        {shown.text}
      </span>
      <Menu>
        <MenuTrigger className="file-trigger">
          <DatabaseIcon />
          <span className="sr-only">Database file {store.fileName}</span>
          <span className="file-name" aria-hidden="true">
            {store.fileName}
          </span>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuContent>
          <MenuGroup>
            <MenuGroupLabel>Saved to {store.fileName}</MenuGroupLabel>
            <MenuItem onSelect={() => navigate("/", { state: closeFileState })}>
              Change file…
            </MenuItem>
          </MenuGroup>
        </MenuContent>
      </Menu>
    </div>
  )
}

export { FileMenu }
