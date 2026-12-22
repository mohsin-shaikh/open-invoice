import { Button } from "@ui-sdk/react/button"
import { Link } from "react-router"
import { EmptyState } from "./EmptyState"
import { href } from "./modules"

export function RecordNotFound({ title, list, path }: { title: string; list: string; path: string }) {
  return (
    <div className="nx-page">
      <EmptyState
        heading="h1"
        title={title}
        description="It may have been deleted, or the link is wrong."
        action={<Button render={<Link to={href(path)} />}>Go to {list}</Button>}
      />
    </div>
  )
}
