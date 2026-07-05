import { Geist_Mono, Inter, Instrument_Serif, JetBrains_Mono } from "next/font/google"

import "./globals.css"
import { ThemeProvider } from "@/components/theme-provider"
import { WalletProvider } from "@/providers/wallet-provider"
import { AuthProvider } from "@/contexts/auth-context"
import { cn } from "@/lib/utils"
import NavBarWrapper from "@/components/nav/nav-bar"

const instrumentSerifHeading = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-heading",
})

const inter = Inter({subsets:['latin'],variable:'--font-sans'})

const jetbrainsMono = JetBrains_Mono({subsets:['latin'],variable:'--font-mono'})

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
                    "antialiased",
                    instrumentSerifHeading.variable
                  , jetbrainsMono.variable, "font-sans", inter.variable)}
    >
      <body>
        <ThemeProvider>
          <WalletProvider>
            <AuthProvider>
              <NavBarWrapper>{children}</NavBarWrapper>
            </AuthProvider>
          </WalletProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
