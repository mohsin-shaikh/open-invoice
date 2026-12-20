import type { ColorSchemeValue } from "@ui-sdk/core"
import {
  Menu,
  MenuContent,
  MenuGroupLabel,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { usePreference } from "@ui-sdk/react/preferences"
import { MonitorIcon, MoonIcon, SunIcon } from "../shared/icons"
import { colorScheme } from "./colorScheme"

const options = [
  { value: "system", label: "System", icon: <MonitorIcon /> },
  { value: "light", label: "Light", icon: <SunIcon /> },
  { value: "dark", label: "Dark", icon: <MoonIcon /> },
]

function ThemeMenu() {
  const { value } = usePreference(colorScheme)
  const current = options.find((option) => option.value === value) ?? options[0]

  return (
    <Menu>
      <MenuTrigger aria-label="Theme">{current.icon}</MenuTrigger>
      <MenuContent>
        <MenuRadioGroup
          value={value}
          onValueChange={(next) => colorScheme.set(next as ColorSchemeValue)}
        >
          <MenuGroupLabel>Theme</MenuGroupLabel>
          {options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value} closeOnSelect>
              <MenuItemIndicator />
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  )
}

export { ThemeMenu }
