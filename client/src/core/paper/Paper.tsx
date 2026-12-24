import type { CSSProperties } from "react"
import { paperContent, type PaperContent, type Party, type Row } from "./content.ts"
import type { PaperProps } from "./types.ts"
import "./paper.css"

function Brand({ logo, name }: PaperContent) {
  if (logo) return <img className="nx-paper-logo" src={logo} alt={name ?? "Business logo"} />
  return name ? <p className="nx-paper-brand">{name}</p> : null
}

function Sender({ sender, seller, heading }: PaperContent & { heading: string }) {
  if (!seller && !sender.length) return null
  return (
    <section className="nx-paper-party">
      <h3 className={heading}>From</h3>
      {seller && <p className="nx-paper-strong">{seller}</p>}
      {sender.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </section>
  )
}

function PartyBlock({ party }: { party: Party | null }) {
  if (!party || (!party.name && !party.details.length)) return null
  return (
    <section className="nx-paper-party">
      <h3>{party.heading}</h3>
      {party.name && <p className="nx-paper-strong">{party.name}</p>}
      {party.details.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
    </section>
  )
}

function Rows({ rows, className }: { rows: Row[]; className: string }) {
  return (
    <dl className={className}>
      {rows.map((row, i) => (
        <div key={i} data-part={row.part || undefined} data-strong={row.strong || undefined}>
          <dt>
            {row.label}
            {row.note && <small>{row.note}</small>}
          </dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Lines({ lines, discounted, voided, title }: PaperContent) {
  if (!lines.length) return null
  return (
    <table className="nx-paper-lines">
      <thead>
        {/* Part of the table header, so every printed page says so. */}
        {voided && (
          <tr className="nx-paper-void-row" aria-hidden="true">
            <td colSpan={discounted ? 5 : 4}>Void {title.toLowerCase()}</td>
          </tr>
        )}
        <tr>
          <th scope="col">Description</th>
          <th scope="col">Qty</th>
          <th scope="col">Unit price</th>
          {discounted && <th scope="col">Discount</th>}
          <th scope="col">Amount</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => (
          <tr key={line.id}>
            <td>
              {line.name && <span className="nx-paper-strong">{line.name}</span>}
              {line.description && <span className="nx-paper-description">{line.description}</span>}
              {line.untaxed && <span className="nx-paper-description">Not taxed</span>}
            </td>
            <td>
              <span className="nx-paper-figure">{line.quantity}</span>
              {line.unit && <> {line.unit}</>}
            </td>
            <td className="nx-paper-figure">{line.price}</td>
            {discounted && <td className="nx-paper-figure">{line.discount}</td>}
            <td className="nx-paper-figure">{line.amount}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Extras({ exempt, notes, terms }: PaperContent) {
  if (!exempt && !notes && !terms) return null
  return (
    <div className="nx-paper-extras">
      {exempt && (
        <section className="nx-paper-exempt">
          <h3>Tax exempt</h3>
          {exempt.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </section>
      )}
      {notes && (
        <section>
          <h3>Notes</h3>
          <p className="nx-paper-pre">{notes}</p>
        </section>
      )}
      {terms && (
        <section>
          <h3>Terms</h3>
          <p className="nx-paper-pre">{terms}</p>
        </section>
      )}
    </div>
  )
}

function VoidNotice({ voided, title }: PaperContent) {
  if (!voided) return null
  return (
    <p className="nx-paper-void">
      <strong>Void</strong> This {title.toLowerCase()} has been cancelled.
    </p>
  )
}

function Classic(content: PaperContent) {
  return (
    <>
      <VoidNotice {...content} />
      <header className="nx-paper-head">
        <div>
          <Brand {...content} />
          <Sender {...content} heading="nx-paper-sr" />
        </div>
        <div className="nx-paper-heading">
          <h2 className="nx-paper-title">{content.title}</h2>
          <Rows rows={content.facts} className="nx-paper-facts" />
        </div>
      </header>
      <div className="nx-paper-parties">
        <PartyBlock party={content.recipient} />
        <PartyBlock party={content.shipTo} />
      </div>
      <Lines {...content} />
      <Rows rows={content.totals} className="nx-paper-totals" />
      <Extras {...content} />
    </>
  )
}

function Modern(content: PaperContent) {
  return (
    <>
      <header className="nx-paper-head">
        <h2 className="nx-paper-title">{content.title}</h2>
        <Brand {...content} />
      </header>
      <VoidNotice {...content} />
      <Rows rows={content.facts} className="nx-paper-facts" />
      <div className="nx-paper-parties">
        <Sender {...content} heading="nx-paper-from" />
        <PartyBlock party={content.recipient} />
        <PartyBlock party={content.shipTo} />
      </div>
      <Lines {...content} />
      <div className="nx-paper-foot">
        <Extras {...content} />
        <Rows rows={content.totals} className="nx-paper-totals" />
      </div>
    </>
  )
}

export function Paper(props: PaperProps) {
  const content = paperContent(props)
  const Layout = content.layout === "modern" ? Modern : Classic
  return (
    <article
      className="nx-paper"
      aria-label={content.accessibleName}
      data-layout={content.layout}
      data-size={content.size}
      style={{ "--nx-paper-accent": content.accent } as CSSProperties}
    >
      <Layout {...content} />
    </article>
  )
}
