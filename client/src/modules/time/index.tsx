import type { AppModule } from "../../core/modules"
import { ProjectFormPage } from "./ProjectFormPage"
import { ProjectPage } from "./ProjectPage"
import { ProjectsPage } from "./ProjectsPage"
import { TimePage } from "./TimePage"
import "./time.css"


export const time: AppModule = {
  id: "time",
  name: "Time",
  description: "Track hours on projects and bill them.",
  nav: [{ id: "time", label: "Time", path: "time" }],
  routes: [
    { path: "time", element: <TimePage /> },
    { path: "time/projects", element: <ProjectsPage /> },
    { path: "time/projects/new", element: <ProjectFormPage key="new" /> },
    { path: "time/projects/:id", element: <ProjectPage /> },
    { path: "time/projects/:id/edit", element: <ProjectFormPage key="edit" /> },
  ],
}
