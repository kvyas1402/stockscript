import './globals.css';

export const metadata = {
  title: 'Nifty 200 Momentum 30 — Live Scanner',
  description: 'Volatility-adjusted momentum scanner for NSE Nifty 200 stocks. NSE Indices methodology.',
  icons: { icon: '/favicon.ico' },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
