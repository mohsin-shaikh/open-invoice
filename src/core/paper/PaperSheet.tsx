import { useLayoutEffect, useRef, useState } from "react"
import { paperContent } from "./content.ts"
import { Paper } from "./Paper.tsx"
import type { PaperProps } from "./types.ts"

// CSS pixels: 8.5in and 210mm.
const WIDTHS = { letter: 816, a4: (210 / 25.4) * 96 }

/** A paper at its page's proportions, shrunk to fit its container. A long one grows downwards. */
export function PaperSheet(props: PaperProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(0)
  const { size } = paperContent(props)

  useLayoutEffect(() => {
    const element = ref.current!
    const measure = () => setAvailable(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const scale = available ? Math.min(1, available / WIDTHS[size]) : 1
  return (
    <div ref={ref} className="nx-paper-sheet">
      <div className="nx-paper-scale" style={{ zoom: scale }}>
        <Paper {...props} />
      </div>
    </div>
  )
}
