import type { ReactNode } from 'react'
import type { Metadata } from 'next'
import { IBM_Plex_Mono, Inter, Montserrat } from 'next/font/google'
import './globals.css'

const sans = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
})

const display = Montserrat({
  subsets: ['latin'],
  weight: ['600', '700'],
  variable: '--font-display',
})

const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-mono',
})

export const metadata: Metadata = {
  title: 'Data Hub · EZ Suite',
  description: 'Import, saisie et API des compteurs bruts EZ Suite.',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body className={`${sans.variable} ${display.variable} ${mono.variable} font-sans text-ink antialiased`}>
        {children}
      </body>
    </html>
  )
}
