import type { Metadata } from 'next';
import { Inter, Noto_Sans_Tamil } from 'next/font/google';
import './globals.css';
import { AuthProvider } from '@/context/AuthContext';
import { UpdateAvailableBanner } from '@/components/UpdateAvailableBanner';
import { Toaster } from '@/components/Toaster';

// Inter everywhere: clean, corporate, very readable for numbers and tables.
const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

// Tamil text (e.g. the login blessing line) - Inter has no Tamil letters.
const tamil = Noto_Sans_Tamil({
  subsets: ['tamil'],
  weight: ['500', '700'],
  variable: '--font-tamil',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'SSS Company - Order & Ledger Management',
  description: 'Customer orders, party orders, supplier ledgers, and carpenter work tracking for SSS Company.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${tamil.variable}`}>
      <body className="min-h-screen antialiased font-sans">
        <AuthProvider>{children}</AuthProvider>
        <UpdateAvailableBanner />
        <Toaster />
      </body>
    </html>
  );
}
