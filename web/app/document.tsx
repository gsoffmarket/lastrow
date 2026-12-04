import { Wordmark } from './wordmark.tsx'

export function Document({ title, paragraphs }: { title: string; paragraphs: string[] }) {
  return (
    <div className="mx-auto max-w-[1200px] px-6">
      <header className="flex h-16 items-center">
        <Wordmark href="/" />
      </header>
      <main id="main" className="max-w-[65ch] space-y-4 py-16 text-base leading-normal text-stone">
        <h1 className="heading mb-8 text-bone">{title}</h1>
        {paragraphs.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </main>
    </div>
  )
}
