import '../styles/index.css';
import '../styles/Home.css';
import '../styles/Confirmation.css';
import '../styles/Kiosk.css';
import '../styles/AdminDashboard.css';
import '../styles/Navbar.css';

import Navbar from '../components/Navbar';

export const metadata = {
  title: 'KarachiXpress Reserve',
  description: 'Restaurant Reservation & Waitlist Management System',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="icon" type="image/webp" href="/logo.webp" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <div id="root-layout">
          <Navbar />
          {children}
        </div>
      </body>
    </html>
  );
}
