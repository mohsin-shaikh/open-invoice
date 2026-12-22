import type { RouteObject } from "react-router"
import { HomePage } from "./HomePage"
import "./home.css"

export const routes: RouteObject[] = [{ index: true, element: <HomePage /> }]
