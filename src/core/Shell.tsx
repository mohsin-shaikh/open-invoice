import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer"
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@ui-sdk/react/navigation-menu"
import { useState, type ReactNode } from "react"
import { Link, useLocation } from "react-router"
import { LogoIcon } from "../shared/icons"
import { ThemeMenu } from "../theme/ThemeMenu"
import { CommandMenu, type CommandSection } from "./CommandMenu"
import { CloseIcon, MenuBarsIcon } from "./icons"
import { href, type NavItem } from "./modules"
import { useNarrow } from "./useNarrow"

export type ShellProps = {
  appName?: string
  nav: readonly NavItem[]
  commands?: readonly CommandSection[]
  footer?: ReactNode
  children: ReactNode
}

function MainNav({ nav }: { nav: readonly NavItem[] }) {
  const { pathname } = useLocation()

  return (
    <NavigationMenu aria-label="Main" orientation="vertical" className="nx-nav">
      <NavigationMenuList>
        {nav.map((item) => {
          const to = href(item.path)
          const current =
            pathname === to || (item.path !== "" && pathname.startsWith(`${to}/`))
          return (
            <NavigationMenuItem key={item.id}>
              <NavigationMenuLink render={<Link to={to} />} current={current}>
                {item.label}
              </NavigationMenuLink>
            </NavigationMenuItem>
          )
        })}
      </NavigationMenuList>
    </NavigationMenu>
  )
}

export function Shell({ appName = "Open Invoice", nav, commands = [], footer, children }: ShellProps) {
  const narrow = useNarrow()
  const { key } = useLocation()
  // Holds the location the drawer was opened on, so that any navigation closes it.
  const [openAt, setOpenAt] = useState<string | null>(null)

  const brand = (
    <>
      <LogoIcon />
      {appName}
    </>
  )
  const end = (
    <div className="nx-sidebar-end">
      {footer && <div className="nx-footer">{footer}</div>}
      <ThemeMenu />
    </div>
  )

  return (
    <div className="nx-shell">
      <a
        className="nx-skip"
        href="#nx-main"
        onClick={(event) => {
          event.preventDefault()
          document.getElementById("nx-main")?.focus()
        }}
      >
        Skip to main content
      </a>
      {narrow ? (
        <header className="nx-topbar">
          <Drawer
            side="left"
            open={openAt === key}
            onOpenChange={(open) => setOpenAt(open ? key : null)}
          >
            <DrawerTrigger aria-label="Open menu">
              <MenuBarsIcon />
            </DrawerTrigger>
            <DrawerBackdrop />
            <DrawerContent className="nx-drawer">
              <div className="nx-drawer-head">
                <DrawerTitle className="nx-brand">{brand}</DrawerTitle>
                <DrawerClose aria-label="Close menu">
                  <CloseIcon />
                </DrawerClose>
              </div>
              <MainNav nav={nav} />
              {end}
            </DrawerContent>
          </Drawer>
          <span className="nx-brand">{brand}</span>
          <CommandMenu groups={commands} />
        </header>
      ) : (
        <div className="nx-sidebar">
          <span className="nx-brand">{brand}</span>
          <CommandMenu groups={commands} />
          <MainNav nav={nav} />
          {end}
        </div>
      )}
      <main id="nx-main" className="nx-main" tabIndex={-1}>
        {children}
      </main>
    </div>
  )
}
