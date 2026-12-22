import { Button } from "@ui-sdk/react/button"
import { Link } from "react-router"
import { EmptyState } from "../EmptyState"
import { href } from "../modules"

export const ReportsPage = () => (
  <div className="nx-page">
    <EmptyState heading="h1" title="Reports" description="There are no reports yet." />
  </div>
)

export const NotFoundPage = () => (
  <div className="nx-page">
    <EmptyState
      heading="h1"
      title="Page not found"
      action={<Button render={<Link to={href("")} />}>Go to Home</Button>}
    />
  </div>
)

export const ModuleOffPage = ({ name }: { name: string }) => (
  <div className="nx-page">
    <EmptyState
      heading="h1"
      title={`${name} is off`}
      description="Turn it on to use this page. Anything you added is still there."
      action={<Button render={<Link to={href("settings/modules")} />}>Go to Settings</Button>}
    />
  </div>
)
