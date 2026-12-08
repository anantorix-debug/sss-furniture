import type { Metadata } from 'next';
import { Limelight, Roboto } from 'next/font/google';
import './globals.css';
import { AuthProvider } from '@/context/AuthContext';
import { UpdateAvailableBanner } from '@/components/UpdateAvailableBanner';
import { Toaster } from '@/components/Toaster';

const roboto = Roboto({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  variable: '--font-roboto',
});

// Display font for headings and page titles (body text stays in the system font for easy reading).
const limelight = Limelight({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-display',
});

export const metadata: Metadata = {
  title: 'SSS Company - Order & Ledger Management',
  description: 'Customer orders, party orders, supplier ledgers, and carpenter work tracking for SSS Company.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${roboto.variable} ${limelight.variable}`}>
      <body className="min-h-screen antialiased font-sans">
        <AuthProvider>{children}</AuthProvider>
        <UpdateAvailableBanner />
        <Toaster />
      </body>
    </html>
  );
}
