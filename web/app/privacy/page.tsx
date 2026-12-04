import { copy } from '../copy.ts'
import { Document } from '../document.tsx'

export const metadata = { title: copy.privacy.title }

export default function Privacy() {
  return <Document {...copy.privacy} />
}
