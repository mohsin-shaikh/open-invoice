import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@ui-sdk/react/navigation-menu"
import { Link } from "react-router"
import { href } from "../../core/modules"

const sections = [
  { path: "time", label: "Entries" },
  { path: "time/projects", label: "Projects" },
] as const

export function TimeSections({ current }: { current: (typeof sections)[number]["path"] }) {
  return (
    <NavigationMenu aria-label="Time" className="nx-time-sections">
      <NavigationMenuList>
        {sections.map(({ path, label }) => (
          <NavigationMenuItem key={path}>
            <NavigationMenuLink render={<Link to={href(path)} />} current={current === path}>
              {label}
            </NavigationMenuLink>
          </NavigationMenuItem>
        ))}
      </NavigationMenuList>
    </NavigationMenu>
  )
}
