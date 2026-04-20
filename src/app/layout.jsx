import '../styles/index.css';
import '../styles/Home.css';
import '../styles/Confirmation.css';
import '../styles/Kiosk.css';
import '../styles/AdminDashboard.css';
import '../styles/Navbar.css';

import Navbar from '../components/Navbar';

export const metadata = {
  title: 'The Karachi Table',
  description: 'Reserve Your Feast with KarachiXpress',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="icon" type="image/webp" href="/logo.webp" />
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
