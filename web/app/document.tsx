interface DocumentProps {
  title: string
  lead: string
  links?: Record<string, string>
  sections: string[][]
}

/** Document is a page of short titled texts. */
export function Document({ title, lead, links = {}, sections }: DocumentProps) {
  return (
    <div className="max-w-[65ch] text-base text-stone leading-normal">
      <h1 className="heading text-bone">{title}</h1>
      <p className="mt-4">{lead}</p>
      <div className="mt-8 flex flex-wrap gap-3 text-bone text-sm empty:hidden">
        {Object.entries(links).map(([href, name]) => (
          <a key={href} className="button" href={href}>
            {name}
          </a>
        ))}
      </div>
      {sections.map(([heading, paragraph]) => (
        <section key={heading} className="mt-10">
          <h2 className="text-bone text-xl">{heading}</h2>
          <p className="mt-2">{paragraph}</p>
        </section>
      ))}
    </div>
  )
}
