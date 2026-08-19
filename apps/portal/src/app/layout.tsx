import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Your care',
  description: 'Visit schedule, care plan, and documents',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
