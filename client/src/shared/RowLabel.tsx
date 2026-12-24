type Props = { text: string; context: string }

// A short visible label, like "Edit", whose name says which row it acts on.
function RowLabel({ text, context }: Props) {
  return (
    <>
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">
        {text} {context}
      </span>
    </>
  )
}

export { RowLabel }
