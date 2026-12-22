import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@ui-sdk/react/navigation-menu"
import { Link } from "react-router"
import { useQuery } from "../db/hooks"
import { modulesQuery } from "../db/repos/settings"
import { href } from "./modules"
import "./StockSections.css"

const sections = [
  { path: "stock", label: "Stock" },
  { path: "purchase-orders", label: "Purchase orders" },
  { path: "suppliers", label: "Suppliers" },
] as const

/** Switches between Stock's pages. Nothing while Stock is off, as Suppliers is there without it. */
export function StockSections({ current }: { current: (typeof sections)[number]["path"] }) {
  const { data } = useQuery(modulesQuery)
  if (!data?.includes("stock")) return null
  return (
    <NavigationMenu aria-label="Stock sections" className="nx-stock-sections">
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
