import './globals.css'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { copy } from './copy.ts'
import { SiteFooter } from './site-footer.tsx'
import { SiteHeader } from './site-header.tsx'

export const metadata: Metadata = {
  title: { default: copy.name, template: `%s · ${copy.name}` },
  description: copy.landing.lead,
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="flex min-h-dvh flex-col font-sans antialiased">
        <a
          href="#main"
          className="button button-primary fixed top-2 left-2 z-20 -translate-y-20 focus:translate-y-0"
        >
          {copy.skip}
        </a>
        <SiteHeader />
        <main id="main" className="mx-auto w-full max-w-[1200px] grow px-6 py-10 md:py-16">
          {children}
        </main>
        <SiteFooter />
      </body>
    </html>
  )
}
