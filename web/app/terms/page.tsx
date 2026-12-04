import { copy } from '../copy.ts'
import { Document } from '../document.tsx'

export const metadata = { title: copy.terms.title }

export default function Terms() {
  return <Document {...copy.terms} />
}
