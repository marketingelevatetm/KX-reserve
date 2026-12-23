/**
 * KarachiXpress Email Templates Engine
 * Implements exact templates from NOTIFICATION_TEMPLATES - V2.md
 * with responsive, mobile-optimized HTML designs and plain text fallbacks.
 */

// Helper to escape HTML characters safely
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Base responsive HTML email wrapper with KarachiXpress crimson branding (#D32F2F)
 */
function wrapHtmlEmail({ title, badgeText, badgeColor = '#D32F2F', badgeBg = '#fee2e2', contentHtml, footerData }) {
  const branchName = escapeHtml(footerData?.name || 'KarachiXpress');
  const branchLocation = escapeHtml(footerData?.location || '');
  const branchPhone = escapeHtml(footerData?.phone || '');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f4f6f8; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; color: #2d3748;">
  <table width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #f4f6f8; padding: 24px 12px;">
    <tr>
      <td align="center">
        <!-- Main Card Container -->
        <table width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #ffffff; border-radius: 10px; overflow: hidden; box-shadow: 0 4px 14px rgba(0,0,0,0.06); border: 1px solid #e2e8f0;">
          
          <!-- Header -->
          <tr>
            <td style="background-color: #D32F2F; padding: 26px 30px; text-align: center;">
              <h1 style="margin: 0; color: #ffffff; font-size: 26px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase;">KarachiXpress</h1>
              <p style="margin: 4px 0 0; color: #ffcdd2; font-size: 13px; font-weight: 500; letter-spacing: 0.5px;">Authentic Taste &amp; Hospitality</p>
            </td>
          </tr>

          ${badgeText ? `
          <!-- Status Ribbon -->
          <tr>
            <td style="padding: 16px 30px 0; text-align: center;">
              <span style="display: inline-block; padding: 6px 14px; border-radius: 20px; font-size: 12px; font-weight: 700; letter-spacing: 0.5px; text-transform: uppercase; background-color: ${badgeBg}; color: ${badgeColor};">
                ${escapeHtml(badgeText)}
              </span>
            </td>
          </tr>` : ''}

          <!-- Main Content Body -->
          <tr>
            <td style="padding: 24px 30px 30px; color: #374151; font-size: 14px; line-height: 1.65;">
              ${contentHtml}

              <!-- Divider -->
              <table width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-top: 24px; border-top: 1px solid #e5e7eb;">
                <tr><td></td></tr>
              </table>

              <!-- Branch Contact Footer -->
              <div style="margin-top: 20px; color: #4b5563; font-size: 13px; line-height: 1.5;">
                <p style="margin: 0 0 4px; font-weight: 700; color: #111827; font-size: 15px;">${branchName}</p>
                ${branchLocation ? `<p style="margin: 0 0 4px; color: #6b7280;">📍 ${branchLocation}</p>` : ''}
                ${branchPhone ? `<p style="margin: 0; color: #6b7280;">📞 ${branchPhone}</p>` : ''}
              </div>
            </td>
          </tr>

          <!-- System Note Footer -->
          <tr>
            <td style="background-color: #f9fafb; padding: 14px 24px; text-align: center; border-top: 1px solid #f3f4f6;">
              <p style="margin: 0; font-size: 11px; color: #9ca3af; line-height: 1.4;">
                This is an automated notification from KarachiXpress. Please contact the branch directly for inquiries or schedule changes.
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Reusable detail row box for booking parameters (Date, Time, Location, etc.)
 */
function renderDetailsBox(rows) {
  const rowsHtml = rows
    .filter(r => r.value !== undefined && r.value !== null && r.value !== '')
    .map(r => `
      <tr>
        <td style="padding: 6px 0; color: #6b7280; font-size: 13px; width: 140px; font-weight: 600;">${escapeHtml(r.label)}:</td>
        <td style="padding: 6px 0; color: #111827; font-size: 14px; font-weight: 500;">${escapeHtml(r.value)}</td>
      </tr>
    `).join('');

  return `
    <table width="100%" border="0" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 18px; margin: 18px 0;">
      ${rowsHtml}
    </table>
  `;
}

/**
 * Render optional Message from Branch block
 */
function renderBranchMessage(customMessage) {
  if (!customMessage) return '';
  return `
    <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-left: 4px solid #16a34a; border-radius: 6px; padding: 14px 16px; margin: 20px 0;">
      <strong style="display: block; color: #166534; font-size: 13px; margin-bottom: 6px;">Message from Branch:</strong>
      <p style="margin: 0; font-size: 13px; color: #15803d; line-height: 1.5; white-space: pre-line;">${escapeHtml(customMessage)}</p>
    </div>
  `;
}

/**
 * Build Customer Email based on Template ID or reservation status/type
 */
export function buildCustomerEmail({ reservation, franchise }) {
  const customerName = reservation.name || 'Guest';
  const partySize = reservation.partySize || 1;
  const date = reservation.formattedDate || reservation.date;
  const time = reservation.time || 'Scheduled Time';
  const branchName = franchise?.name || reservation.franchiseName || 'KarachiXpress';
  const branchLocation = franchise?.location || '';
  const branchPhone = franchise?.phone || '';
  const customMessage = franchise?.customMessage || '';
  const bookingRef = reservation.bookingRef || reservation.id || '';
  const status = (reservation.status || 'pending').toLowerCase();
  const isRamadan = reservation.type === 'ramadan';

  // Amount calculation
  let totalAmount = '';
  if (reservation.totalAmount !== undefined && reservation.totalAmount !== null) {
    totalAmount = `$${Number(reservation.totalAmount).toFixed(2)}`;
  } else if (reservation.advancePrice !== undefined && reservation.advancePrice !== null) {
    totalAmount = `$${Number(reservation.advancePrice).toFixed(2)}`;
  }

  // Guest breakdown for Ramadan
  let guestBreakdown = '';
  if (reservation.adultsCount !== undefined || reservation.bracketCounts) {
    const adults = reservation.adultsCount || reservation.bracketCounts?.adults || 0;
    const kids = reservation.kidsCount || reservation.bracketCounts?.kids || 0;
    const infants = reservation.infantsCount || reservation.bracketCounts?.infants || 0;
    const parts = [];
    if (adults) parts.push(`${adults} ${adults === 1 ? 'Adult' : 'Adults'}`);
    if (kids) parts.push(`${kids} ${kids === 1 ? 'Kid' : 'Kids'}`);
    if (infants) parts.push(`${infants} ${infants === 1 ? 'Infant' : 'Infants'}`);
    guestBreakdown = parts.join(', ') || `${partySize} Guests`;
  } else {
    guestBreakdown = `${partySize} Guests`;
  }

  const footerData = { name: branchName, location: branchLocation, phone: branchPhone };

  // -------------------------------------------------------------
  // RAMADAN TEMPLATES
  // -------------------------------------------------------------
  if (isRamadan) {
    // Template 1E: Ramadan Buffet Reservation (Hold Authorized) - PENDING
    if (status === 'pending') {
      const subject = `Reservation PENDING - KarachiXpress (Ramadan Buffet)`;
      
      const text = `Hello ${customerName},

Thank you for requesting a reservation for the KarachiXpress Ramadan Iftar Buffet!

Your reservation request for ${partySize} guests is currently PENDING review. We will notify you once the reservation is reviewed.

Booking Ref: ${bookingRef}

Date: ${date}

Arrival Time: 30 minutes before Maghrib / Iftar

Location: ${branchName}

Breakdown: ${guestBreakdown}

Pre-Authorization Hold: ${totalAmount}

Important Reminders:

• Please arrive at least 30 minutes before Iftar to ensure smooth seating.

• Due to venue limitations, dedicated on-site prayer areas are not available.

• Your card is only authorized and will not be charged until your table is confirmed by management.

---

${branchName}

${branchLocation}

${branchPhone}`;

      const contentHtml = `
        <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
        <p style="margin: 0 0 14px;">Thank you for requesting a reservation for the <strong>KarachiXpress Ramadan Iftar Buffet</strong>!</p>
        <p style="margin: 0 0 16px;">Your reservation request for <strong>${escapeHtml(partySize)} guests</strong> is currently <strong>PENDING</strong> review. We will notify you once the reservation is reviewed.</p>

        ${renderDetailsBox([
          { label: 'Booking Ref', value: bookingRef },
          { label: 'Date', value: date },
          { label: 'Arrival Time', value: '30 minutes before Maghrib / Iftar' },
          { label: 'Location', value: branchName },
          { label: 'Breakdown', value: guestBreakdown },
          { label: 'Pre-Authorization Hold', value: totalAmount }
        ])}

        <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #d97706; border-radius: 6px; padding: 16px 18px; margin: 20px 0;">
          <strong style="display: block; color: #92400e; font-size: 14px; margin-bottom: 10px;">Important Reminders:</strong>
          <ul style="margin: 0; padding-left: 18px; color: #78350f; font-size: 13px; line-height: 1.6;">
            <li style="margin-bottom: 6px;">Please arrive at least 30 minutes before Iftar to ensure smooth seating.</li>
            <li style="margin-bottom: 6px;">Due to venue limitations, dedicated on-site prayer areas are not available.</li>
            <li>Your card is only authorized and will not be charged until your table is confirmed by management.</li>
          </ul>
        </div>
      `;

      const html = wrapHtmlEmail({
        title: subject,
        badgeText: 'PENDING REVIEW',
        badgeColor: '#b45309',
        badgeBg: '#fef3c7',
        contentHtml,
        footerData
      });

      return { subject, text, html };
    }

    // Template 1F: Ramadan Buffet Confirmed (Table Assigned & Payment Charged)
    if (status === 'confirmed' || status === 'accepted') {
      const subject = `Reservation CONFIRMED - KarachiXpress (Ramadan Buffet)`;

      const text = `Hello ${customerName},

We are pleased to inform you that your Ramadan Iftar Buffet reservation has been CONFIRMED by the location.

Booking Ref: ${bookingRef}

Date: ${date}

Arrival Time: 30 minutes before Maghrib / Iftar

Location: ${branchName}

Guests: ${partySize} (${guestBreakdown})

Payment Captured: ${totalAmount} (Paid in full)

Important Reminders:

• Please arrive at least 30 minutes before Iftar to ensure smooth seating.

• Due to venue limitations, dedicated on-site prayer areas are not available.

• Your card is only authorized and will not be charged until your table is confirmed by management.

We look forward to hosting you.

---

${branchName}

${branchLocation}

${branchPhone}`;

      const contentHtml = `
        <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
        <p style="margin: 0 0 16px;">We are pleased to inform you that your <strong>Ramadan Iftar Buffet reservation has been CONFIRMED</strong> by the location.</p>

        ${renderDetailsBox([
          { label: 'Booking Ref', value: bookingRef },
          { label: 'Date', value: date },
          { label: 'Arrival Time', value: '30 minutes before Maghrib / Iftar' },
          { label: 'Location', value: branchName },
          { label: 'Guests', value: `${partySize} (${guestBreakdown})` },
          { label: 'Payment Captured', value: `${totalAmount} (Paid in full)` }
        ])}

        <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #d97706; border-radius: 6px; padding: 16px 18px; margin: 20px 0;">
          <strong style="display: block; color: #92400e; font-size: 14px; margin-bottom: 10px;">Important Reminders:</strong>
          <ul style="margin: 0; padding-left: 18px; color: #78350f; font-size: 13px; line-height: 1.6;">
            <li style="margin-bottom: 6px;">Please arrive at least 30 minutes before Iftar to ensure smooth seating.</li>
            <li style="margin-bottom: 6px;">Due to venue limitations, dedicated on-site prayer areas are not available.</li>
            <li>Your card is only authorized and will not be charged until your table is confirmed by management.</li>
          </ul>
        </div>

        <p style="margin: 18px 0 0; font-weight: 600; color: #111827;">We look forward to hosting you.</p>
      `;

      const html = wrapHtmlEmail({
        title: subject,
        badgeText: 'CONFIRMED & CHARGED',
        badgeColor: '#15803d',
        badgeBg: '#dcfce7',
        contentHtml,
        footerData
      });

      return { subject, text, html };
    }

    // Template 1G: Ramadan Buffet Declined / Cancelled (Card Hold Released)
    if (status === 'declined' || status === 'cancelled') {
      const isDeclined = status === 'declined';
      const subject = isDeclined
        ? `Reservation DECLINED - KarachiXpress (Ramadan Buffet)`
        : `Reservation CANCELLED - KarachiXpress (Ramadan Buffet)`;

      const mainText = isDeclined
        ? `Table Reservation for ${customerName} at ${branchName} has been declined. Kindly contact ${branchName} for support.`
        : `Unfortunately your Ramadan Iftar Buffet booking request for ${date} could not be accommodated and has been cancelled.`;

      const text = `Hello ${customerName},

${mainText}

Card Pre-Authorization: The hold of ${totalAmount} has been immediately voided and released back to your card. No charges were made.

We apologize for the inconvenience and welcome you to reserve for another date.

---

${branchName}

${branchLocation}

${branchPhone}`;

      const contentHtml = `
        <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
        <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.5; color: ${isDeclined ? '#991b1b' : '#374151'};"><strong>${escapeHtml(mainText)}</strong></p>

        <div style="background-color: #fef2f2; border: 1px solid #fee2e2; border-left: 4px solid #ef4444; border-radius: 6px; padding: 14px 16px; margin: 18px 0;">
          <strong style="display: block; color: #991b1b; font-size: 13px; margin-bottom: 4px;">Card Pre-Authorization:</strong>
          <p style="margin: 0; font-size: 13px; color: #b91c1c; line-height: 1.5;">
            The hold of <strong>${escapeHtml(totalAmount)}</strong> has been immediately voided and released back to your card. No charges were made.
          </p>
        </div>

        <p style="margin: 18px 0 0; color: #4b5563;">Kindly contact ${escapeHtml(branchName)} for support or if you have any questions.</p>
      `;

      const html = wrapHtmlEmail({
        title: subject,
        badgeText: 'CARD HOLD RELEASED',
        badgeColor: '#b91c1c',
        badgeBg: '#fee2e2',
        contentHtml,
        footerData
      });

      return { subject, text, html };
    }
  }

  // -------------------------------------------------------------
  // REGULAR RESERVATION TEMPLATES
  // -------------------------------------------------------------

  // Template 1B: Reservation Confirmed (Table Assigned)
  if (status === 'confirmed' || status === 'accepted') {
    const subject = `Reservation CONFIRMED - KarachiXpress`;

    const customMessageText = customMessage ? `\n\nMessage from Branch:\n\n${customMessage}` : '';

    const text = `Hello ${customerName},

Thank you for choosing KarachiXpress. Your table reservation for ${partySize} guests is now CONFIRMED as per the following details. Please review the date, time, number of guests and branch location carefully.

Date: ${date}

Time: ${time}

Location: ${branchName}

A Kind Note to Our Guests

- Each reservation includes a 90-minute dining window, beginning at your scheduled reservation time.

- We kindly ask that you arrive on time. We will hold your table for 15 minutes after your reservation time. If you have not arrived by then, your reservation will be cancelled, and the table will be offered to walk-in guests on a first-come, first-served basis.

- To help us welcome the next reserved guests on time, we kindly request that you finish your dining experience within your allotted 90-minute window.

- Please note that a 15% Gratuity / Service fee is charged for all parties of 5 and above including Kids.

Thank you for your understanding and consideration. We look forward to welcoming you!${customMessageText}

---

${branchName}

${branchLocation}

${branchPhone}`;

    const contentHtml = `
      <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
      <p style="margin: 0 0 16px;">Thank you for choosing KarachiXpress. Your table reservation for <strong>${escapeHtml(partySize)} guests</strong> is now <strong>CONFIRMED</strong> as per the following details. Please review the date, time, number of guests and branch location carefully.</p>

      ${renderDetailsBox([
        { label: 'Date', value: date },
        { label: 'Time', value: time },
        { label: 'Location', value: branchName },
        { label: 'Guests', value: `${partySize} Guests` },
        ...(reservation.table ? [{ label: 'Assigned Table', value: `Table ${reservation.table}` }] : [])
      ])}

      <div style="background-color: #fff8f8; border: 1px solid #fecaca; border-left: 4px solid #D32F2F; border-radius: 6px; padding: 16px 18px; margin: 20px 0;">
        <strong style="display: block; color: #991b1b; font-size: 14px; margin-bottom: 10px;">A Kind Note to Our Guests</strong>
        <ul style="margin: 0; padding-left: 18px; color: #7f1d1d; font-size: 13px; line-height: 1.6;">
          <li style="margin-bottom: 8px;">Each reservation includes a 90-minute dining window, beginning at your scheduled reservation time.</li>
          <li style="margin-bottom: 8px;">We kindly ask that you arrive on time. We will hold your table for 15 minutes after your reservation time. If you have not arrived by then, your reservation will be cancelled, and the table will be offered to walk-in guests on a first-come, first-served basis.</li>
          <li style="margin-bottom: 8px;">To help us welcome the next reserved guests on time, we kindly request that you finish your dining experience within your allotted 90-minute window.</li>
          <li>Please note that a 15% Gratuity / Service fee is charged for all parties of 5 and above including Kids.</li>
        </ul>
        <p style="margin: 14px 0 0; font-size: 13px; font-weight: 700; color: #991b1b;">Thank you for your understanding and consideration. We look forward to welcoming you!</p>
      </div>

      ${renderBranchMessage(customMessage)}
    `;

    const html = wrapHtmlEmail({
      title: subject,
      badgeText: 'RESERVATION CONFIRMED',
      badgeColor: '#15803d',
      badgeBg: '#dcfce7',
      contentHtml,
      footerData
    });

    return { subject, text, html };
  }

  // Template 1C: Reservation Declined / Cancelled
  if (status === 'declined' || status === 'cancelled') {
    const isDeclined = status === 'declined';
    const subject = isDeclined
      ? `Reservation DECLINED - KarachiXpress`
      : `Reservation CANCELLED - KarachiXpress`;

    const mainMessage = isDeclined
      ? `Table Reservation for ${customerName} at ${branchName} has been declined. Kindly contact ${branchName} for support.`
      : `Unfortunately we are unable to confirm your table reservation for ${partySize} guests at this moment due to limited availability or the reservation has been cancelled by customer. The reservation request has therefore been CANCELLED.`;

    const text = `Hello ${customerName},

${mainMessage}

Date: ${date}

Time: ${time}

Location: ${branchName}

If you have any questions, please contact the branch directly. We look forward to serving you in the future.

---

${branchName}

${branchLocation}

${branchPhone}`;

    const contentHtml = `
      <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
      <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.5; color: ${isDeclined ? '#991b1b' : '#374151'};"><strong>${escapeHtml(mainMessage)}</strong></p>

      ${renderDetailsBox([
        { label: 'Date', value: date },
        { label: 'Time', value: time },
        { label: 'Location', value: branchName }
      ])}

      <p style="margin: 18px 0 0; color: #4b5563;">Kindly contact ${escapeHtml(branchName)} for support or if you have any questions. We look forward to serving you in the future.</p>
    `;

    const html = wrapHtmlEmail({
      title: subject,
      badgeText: isDeclined ? 'DECLINED' : 'CANCELLED',
      badgeColor: '#b91c1c',
      badgeBg: '#fee2e2',
      contentHtml,
      footerData
    });

    return { subject, text, html };
  }

  // Template 1D: Customer Seated
  if (status === 'seated') {
    const subject = `Reservation SEATED - KarachiXpress`;

    const text = `Hello ${customerName},

Your table reservation for ${partySize} guests is currently SEATED.

Date: ${date}

Time: ${time}

Location: ${branchName}

Enjoy your meal with KarachiXpress!

---

${branchName}

${branchLocation}

${branchPhone}`;

    const contentHtml = `
      <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
      <p style="margin: 0 0 16px;">Your table reservation for <strong>${escapeHtml(partySize)} guests</strong> is currently <strong>SEATED</strong>.</p>

      ${renderDetailsBox([
        { label: 'Date', value: date },
        { label: 'Time', value: time },
        { label: 'Location', value: branchName },
        ...(reservation.table ? [{ label: 'Table Assigned', value: `Table ${reservation.table}` }] : [])
      ])}

      <p style="margin: 18px 0 0; font-size: 15px; font-weight: 600; color: #15803d;">Enjoy your meal with KarachiXpress!</p>
    `;

    const html = wrapHtmlEmail({
      title: subject,
      badgeText: 'SEATED',
      badgeColor: '#0369a1',
      badgeBg: '#e0f2fe',
      contentHtml,
      footerData
    });

    return { subject, text, html };
  }

  // Template 1A: Reservation Received / Pending Review (Default)
  const subject = `Reservation PENDING - KarachiXpress`;

  const customMessageText = customMessage ? `\n\nMessage from Branch:\n\n${customMessage}` : '';

  const text = `Hello ${customerName},

Thank you for sending a reservation request. Your table reservation for ${partySize} guests is currently PENDING APPROVAL. You will be notified about the reservation once it is reviewed.

Date: ${date}

Time: ${time}

Location: ${branchName}${customMessageText}

---

${branchName}

${branchLocation}

${branchPhone}`;

  const contentHtml = `
    <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
    <p style="margin: 0 0 16px;">Thank you for sending a reservation request. Your table reservation for <strong>${escapeHtml(partySize)} guests</strong> is currently <strong>PENDING APPROVAL</strong>. You will be notified about the reservation once it is reviewed.</p>

    ${renderDetailsBox([
      { label: 'Date', value: date },
      { label: 'Time', value: time },
      { label: 'Location', value: branchName }
    ])}

    ${renderBranchMessage(customMessage)}
  `;

  const html = wrapHtmlEmail({
    title: subject,
    badgeText: 'PENDING APPROVAL',
    badgeColor: '#b45309',
    badgeBg: '#fef3c7',
    contentHtml,
    footerData
  });

  return { subject, text, html };
}

/**
 * Build Branch & Staff Internal Alert Email (Template 2A)
 */
export function buildStaffAlertEmail({ reservation, franchise }) {
  const branchName = franchise?.name || reservation.franchiseName || 'KarachiXpress';
  const branchLocation = franchise?.location || '';
  const branchPhone = franchise?.phone || '';
  const status = (reservation.status || 'PENDING').toUpperCase();
  const date = reservation.formattedDate || reservation.date;
  const time = reservation.time || 'Scheduled Time';
  const partySize = reservation.partySize || 1;
  const customerEmail = reservation.email || 'N/A';
  const customerPhone = reservation.phone || 'N/A';

  const subject = `New Reservation Request - ${branchName}`;

  const text = `A new reservation was made.

Status: ${status}

Date: ${date}

Time: ${time}

Guests: ${partySize}

Customer: ${customerEmail}

Phone: ${customerPhone}

Please log in to the KX Admin Terminal to review and assign a table.`;

  const contentHtml = `
    <p style="margin: 0 0 16px; font-size: 15px; font-weight: 700; color: #111827;">A new reservation was made.</p>

    ${renderDetailsBox([
      { label: 'Status', value: status },
      { label: 'Date', value: date },
      { label: 'Time', value: time },
      { label: 'Guests', value: `${partySize} Guests` },
      { label: 'Customer', value: customerEmail },
      { label: 'Phone', value: customerPhone }
    ])}

    <div style="background-color: #f1f5f9; border-radius: 6px; padding: 14px 18px; margin: 20px 0; text-align: center;">
      <p style="margin: 0; font-size: 13px; font-weight: 600; color: #334155;">
        Please log in to the KX Admin Terminal to review and assign a table.
      </p>
    </div>
  `;

  const html = wrapHtmlEmail({
    title: subject,
    badgeText: 'STAFF ALERT',
    badgeColor: '#1e293b',
    badgeBg: '#e2e8f0',
    contentHtml,
    footerData: { name: branchName, location: branchLocation, phone: branchPhone }
  });

  return { subject, text, html };
}

/**
 * Build Post-Billing Thank You + Google 5-Star Review Email
 * Sent when staff marks a Walk-in or Reservation as Done Billing / Cleared.
 */
export function buildThankYouReviewEmail({ guestName, partySize, franchise, reviewLink }) {
  const branchName = franchise?.name || 'KarachiXpress';
  const branchLocation = franchise?.location || '';
  const branchPhone = franchise?.phone || '';
  const name = guestName || 'Guest';
  const cleanReviewUrl = String(reviewLink || franchise?.reviewLink || franchise?.googleReviewLink || '').trim();

  const subject = `Thank You for Dining at ${branchName} — KarachiXpress`;

  const reviewTextBlock = cleanReviewUrl
    ? `\nIf you enjoyed your experience today, we would truly appreciate it if you could take a quick moment to share a 5-star Google review for ${branchName}:\n${cleanReviewUrl}\n`
    : '';

  const text = `Dear ${name},

Thank you for choosing KarachiXpress (${branchName})! We truly appreciate your visit${partySize ? ` with your party of ${partySize}` : ''} and hope you enjoyed a wonderful dining experience with us.
${reviewTextBlock}
We look forward to welcoming you again soon!

---
${branchName}
${branchLocation}
${branchPhone}`;

  const reviewHtmlBlock = cleanReviewUrl ? `
    <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-radius: 10px; padding: 18px 20px; margin: 22px 0; text-align: center;">
      <p style="margin: 0 0 6px; font-size: 16px; color: #b45309; font-weight: 700;">⭐⭐⭐⭐⭐</p>
      <p style="margin: 0 0 14px; font-size: 14px; color: #374151; line-height: 1.5;">
        Loved your meal at <strong>${escapeHtml(branchName)}</strong>? Your 5-star Google review means the world to our team!
      </p>
      <a href="${escapeHtml(cleanReviewUrl)}" target="_blank" style="display: inline-block; background-color: #D32F2F; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 26px; border-radius: 8px; box-shadow: 0 2px 8px rgba(211,47,47,0.3);">
        Leave a 5-Star Google Review &rarr;
      </a>
    </div>
  ` : '';

  const contentHtml = `
    <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Dear ${escapeHtml(name)},</p>
    <p style="margin: 0 0 14px;">
      Thank you for choosing <strong>KarachiXpress (${escapeHtml(branchName)})</strong>! We truly appreciate your visit${partySize ? ` for ${escapeHtml(partySize)} guests` : ''} and hope you had a memorable meal and hospitality experience with us today.
    </p>
    ${reviewHtmlBlock}
    <p style="margin: 0;">We look forward to welcoming you back again soon!</p>
  `;

  const html = wrapHtmlEmail({
    title: subject,
    badgeText: 'THANK YOU FOR VISITING',
    badgeColor: '#15803d',
    badgeBg: '#dcfce7',
    contentHtml,
    footerData: { name: branchName, location: branchLocation, phone: branchPhone }
  });

  return { subject, text, html };
}

/**
 * Build Manual Table Booking Payment Link Email (Awaiting Deposit)
 */
export function buildManualPaymentLinkEmail({
  reservation,
  franchise,
  paymentLink,
  accountSetupLink = '',
  paymentWindowHours = null,
  paymentDeadlineText = ''
}) {
  const branchName = franchise?.name || reservation?.franchiseName || 'KarachiXpress';
  const branchLocation = franchise?.location || '';
  const branchPhone = franchise?.phone || '';
  const customerName = reservation?.name || 'Guest';
  const date = reservation?.formattedDate || reservation?.date || '';
  const timeRange = reservation?.timeRange || reservation?.time || '';
  const partySize = reservation?.partySize || 2;
  const amount = Number(reservation?.advancePrice || 0).toFixed(2);
  const tableDisplay = reservation?.tableDisplay || reservation?.table || '';
  const windowHrs = Number(paymentWindowHours || reservation?.paymentWindowHours || 24);
  const deadlineSentence = paymentDeadlineText
    ? `Please complete your deposit within ${windowHrs} hour${windowHrs === 1 ? '' : 's'} (by ${paymentDeadlineText}), or this hold will be automatically cancelled.`
    : `Please complete your deposit within ${windowHrs} hour${windowHrs === 1 ? '' : 's'}, or this hold will be automatically cancelled.`;

  const subject = `Complete Your Reservation Deposit - ${branchName}`;

  const setupTextBlock = accountSetupLink
    ? `\nWant to view and manage your reservations online? Set up your free KarachiXpress account anytime (you can pay right away without an account):\n${accountSetupLink}\n`
    : '';

  const text = `Hello ${customerName},

Your table hold at ${branchName} is awaiting deposit payment to confirm your reservation.

Reference: ${reservation?.bookingRef || ''}
Date: ${date}
Time: ${timeRange}
Party Size: ${partySize} Guests${tableDisplay ? `\nTable(s): ${tableDisplay}` : ''}
Deposit Amount: $${amount} CAD
Payment Window: ${deadlineSentence}

Kindly complete your secure deposit payment using the link below (or cancel from the same page if your plans change):
${paymentLink}

Once paid, your reservation will be confirmed automatically. Your deposit will be applied toward your final food bill.
${setupTextBlock}
---
${branchName}
${branchLocation}
${branchPhone}`;

  const setupHtmlBlock = accountSetupLink ? `
    <div style="background-color: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px 16px; margin: 20px 0 6px; text-align: center;">
      <p style="margin: 0 0 6px; font-size: 13px; font-weight: 700; color: #111827;">Set Up Your KarachiXpress Account</p>
      <p style="margin: 0 0 10px; font-size: 12px; color: #475569; line-height: 1.5;">
        You can complete payment right away without an account. To view and track all your bookings in My Reservations, create your free account with this email:
      </p>
      <a href="${escapeHtml(accountSetupLink)}" target="_blank" style="display: inline-block; background-color: #1e293b; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 12px; padding: 8px 16px; border-radius: 6px;">
        Set Up Account &amp; View Bookings &rarr;
      </a>
    </div>
  ` : '';

  const contentHtml = `
    <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
    <p style="margin: 0 0 16px;">
      We have prepared your table reservation at <strong>${escapeHtml(branchName)}</strong>. To confirm your booking, kindly complete your refundable booking deposit of <strong>$${escapeHtml(amount)} CAD</strong> using the button below.
    </p>

    ${renderDetailsBox([
      { label: 'Reference', value: reservation?.bookingRef || '' },
      { label: 'Date', value: date },
      { label: 'Time', value: timeRange },
      { label: 'Guests', value: `${partySize} Guests` },
      ...(tableDisplay ? [{ label: 'Table(s)', value: tableDisplay }] : []),
      { label: 'Deposit Due', value: `$${amount} CAD (applied to your bill)` },
      { label: 'Payment Deadline', value: paymentDeadlineText ? `Within ${windowHrs}h (${paymentDeadlineText})` : `Within ${windowHrs} hour(s)` }
    ])}

    <div style="background-color: #fffbeb; border: 1px solid #fde68a; border-left: 4px solid #d97706; border-radius: 6px; padding: 12px 15px; margin: 16px 0; font-size: 13px; color: #92400e; line-height: 1.5;">
      <strong>Payment Timeframe:</strong> ${escapeHtml(deadlineSentence)}
    </div>

    <div style="text-align: center; margin: 24px 0;">
      <a href="${escapeHtml(paymentLink)}" target="_blank" style="display: inline-block; background-color: #D32F2F; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 15px; padding: 13px 28px; border-radius: 8px; box-shadow: 0 3px 10px rgba(211,47,47,0.3);">
        Pay $${escapeHtml(amount)} CAD &amp; Confirm Table &rarr;
      </a>
    </div>

    ${setupHtmlBlock}

    <p style="margin: 12px 0 0; font-size: 13px; color: #6b7280; text-align: center;">
      If you wish to pay or cancel this booking, open the link below:<br>
      <a href="${escapeHtml(paymentLink)}" style="color: #D32F2F; word-break: break-all;">${escapeHtml(paymentLink)}</a>
    </p>
  `;

  const html = wrapHtmlEmail({
    title: subject,
    badgeText: 'PAYMENT WAITING',
    badgeColor: '#b45309',
    badgeBg: '#fef3c7',
    contentHtml,
    footerData: { name: branchName, location: branchLocation, phone: branchPhone }
  });

  return { subject, text, html };
}

/**
 * Build Auto-Expired Unpaid Manual Hold Email
 */
export function buildManualPaymentExpiredEmail({ reservation, franchise }) {
  const branchName = franchise?.name || reservation?.franchiseName || 'KarachiXpress';
  const branchLocation = franchise?.location || '';
  const branchPhone = franchise?.phone || '';
  const customerName = reservation?.name || 'Guest';
  const date = reservation?.formattedDate || reservation?.date || '';
  const timeRange = reservation?.timeRange || reservation?.time || '';
  const partySize = reservation?.partySize || 2;
  const windowHrs = Number(reservation?.paymentWindowHours || 24);

  const subject = `Reservation Hold Cancelled (Payment Window Expired) - ${branchName}`;
  const text = `Hello ${customerName},

Your temporary table hold (${reservation?.bookingRef || ''}) at ${branchName} for ${date}${timeRange ? ` at ${timeRange}` : ''} (${partySize} guests) has been automatically cancelled because the ${windowHrs}-hour deposit payment window elapsed without payment.

No payment was charged. If you would still like to dine with us, please book a new reservation or call ${branchPhone || branchName}.

---
${branchName}
${branchLocation}
${branchPhone}`;

  const contentHtml = `
    <p style="margin: 0 0 14px; font-size: 15px; font-weight: 600; color: #111827;">Hello ${escapeHtml(customerName)},</p>
    <p style="margin: 0 0 16px;">
      Your temporary table hold at <strong>${escapeHtml(branchName)}</strong> has been automatically cancelled because the <strong>${windowHrs}-hour</strong> deposit payment window expired before payment was completed. No charge was made.
    </p>

    ${renderDetailsBox([
      { label: 'Reference', value: reservation?.bookingRef || '' },
      { label: 'Date', value: date },
      ...(timeRange ? [{ label: 'Time', value: timeRange }] : []),
      { label: 'Guests', value: `${partySize} Guests` },
      { label: 'Status', value: 'CANCELLED (PAYMENT EXPIRED)' }
    ])}

    <p style="margin: 16px 0 0; font-size: 13px; color: #4b5563; line-height: 1.55;">
      If you still plan to visit us, please submit a new reservation online or reach out directly to ${escapeHtml(branchName)}${branchPhone ? ` at ${escapeHtml(branchPhone)}` : ''}.
    </p>
  `;

  const html = wrapHtmlEmail({
    title: subject,
    badgeText: 'HOLD EXPIRED & CANCELLED',
    badgeColor: '#b91c1c',
    badgeBg: '#fee2e2',
    contentHtml,
    footerData: { name: branchName, location: branchLocation, phone: branchPhone }
  });

  return { subject, text, html };
}

