import { Button } from "@ui-sdk/react/button"
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@ui-sdk/react/navigation-menu"
import { Link, useLocation } from "react-router"
import { LogoIcon } from "../shared/icons"
import { FileMenu } from "../storage/FileMenu"
import { useOptionalStore } from "../storage/store"
import { ThemeMenu } from "../theme/ThemeMenu"

const sections = [
  { to: "/", label: "Dashboard", matches: (path: string) => path === "/" },
  {
    to: "/invoices",
    label: "Invoices",
    matches: (path: string) =>
      path.startsWith("/invoices") && path !== "/invoices/recurring",
  },
  {
    to: "/invoices/recurring",
    label: "Recurring",
    matches: (path: string) => path.startsWith("/invoices/recurring"),
  },
  { to: "/clients", label: "Clients", matches: (path: string) => path.startsWith("/clients") },
]

function NavBar() {
  const store = useOptionalStore()
  const { pathname } = useLocation()

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <h1 className="brand">
          <Link to="/">
            <LogoIcon />
            Open Invoice
          </Link>
        </h1>
        {store && (
          <NavigationMenu aria-label="Main" className="main-nav">
            <NavigationMenuList>
              {sections.map((section) => (
                <NavigationMenuItem key={section.to}>
                  <Button
                    render={
                      <NavigationMenuLink
                        render={<Link to={section.to} />}
                        current={section.matches(pathname)}
                      />
                    }
                  >
                    {section.label}
                  </Button>
                </NavigationMenuItem>
              ))}
            </NavigationMenuList>
          </NavigationMenu>
        )}
        <div className="navbar-end">
          {store && <FileMenu />}
          <ThemeMenu />
        </div>
      </div>
    </header>
  )
}

export { NavBar }
