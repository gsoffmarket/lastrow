import { copy } from '../copy.ts'
import { Document } from '../document.tsx'

export const metadata = { title: copy.support.title }

export default function Support() {
  return <Document {...copy.support} sections={[...copy.support.sections, ...copy.questions]} />
}
