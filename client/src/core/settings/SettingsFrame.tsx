import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@ui-sdk/react/navigation-menu"
import type { ReactNode } from "react"
import { Link, useLocation } from "react-router"
import { href } from "../modules"

const sections = [
  { path: "settings/business", label: "Business" },
  { path: "settings/invoices", label: "Invoicing" },
  { path: "settings/numbering", label: "Numbering" },
  { path: "settings/taxes", label: "Taxes" },
  { path: "settings/modules", label: "Modules" },
  { path: "settings/files", label: "Files" },
  { path: "settings/import", label: "Import" },
  { path: "settings/cloud", label: "Cloud" },
  { path: "settings/assistant", label: "Assistant" },
]

export function SettingsFrame({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  // Plain /settings shows the first section.
  const current = pathname === href("settings") ? href(sections[0].path) : pathname

  return (
    <div className="nx-settings">
      <NavigationMenu aria-label="Settings" className="nx-sections">
        <NavigationMenuList>
          {sections.map(({ path, label }) => (
            <NavigationMenuItem key={path}>
              <NavigationMenuLink
                render={<Link to={href(path)} />}
                current={current === href(path)}
              >
                {label}
              </NavigationMenuLink>
            </NavigationMenuItem>
          ))}
        </NavigationMenuList>
      </NavigationMenu>
      {children}
    </div>
  )
}
