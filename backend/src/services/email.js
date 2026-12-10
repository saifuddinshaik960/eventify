import { BrevoClient } from '@getbrevo/brevo';

function formatEventStart(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  return d.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Configures optional Brevo transactional email delivery.
 * Email failures never roll back or break a confirmed registration.
 */
export function createEmailService({
  apiKey = process.env.BREVO_API_KEY || '',
  senderEmail = process.env.BREVO_SENDER_EMAIL || '',
  senderName = process.env.BREVO_SENDER_NAME || process.env.APP_NAME || 'Campus Events',
  client = null,
} = {}) {
  const trimmedKey = String(apiKey || '').trim();
  const trimmedSender = String(senderEmail || '').trim();
  const enabled = Boolean((client || trimmedKey) && trimmedSender);
  const brevoClient = client || (enabled ? new BrevoClient({ apiKey: trimmedKey }) : null);

  async function sendEmail({ toEmail, toName, subject, textContent, htmlContent, contextLabel }) {
    if (!enabled || !brevoClient || !toEmail) {
      return { sent: false, skipped: true };
    }
    const safeSenderName = String(senderName || '').trim() || 'Campus Events';
    try {
      const result = await brevoClient.transactionalEmails.sendTransacEmail({
        subject,
        textContent,
        htmlContent,
        sender: { email: trimmedSender, name: safeSenderName },
        to: [{ email: toEmail, name: toName || 'Student' }],
      });
      return { sent: true, skipped: false, messageId: result?.messageId || null };
    } catch (err) {
      console.warn(`${contextLabel} email delivery failed:`, err?.message || 'unknown error');
      return { sent: false, skipped: false, error: err?.message || 'unknown error' };
    }
  }

  async function sendTicketConfirmation(registration) {
    if (!registration?.attendee_email) {
      return { sent: false, skipped: true };
    }

    const attendeeName = registration.attendee_name || registration.student_name || 'Student';
    const eventName = registration.event_name || 'Campus Event';
    const venue = registration.venue || '';
    const when = formatEventStart(registration.starts_at);
    const ticketCode = registration.ticket_code || '';

    const subject = `Your admit card for ${eventName} (${ticketCode})`;
    const textContent = [
      `Hi ${attendeeName},`,
      '',
      `Your registration is confirmed for ${eventName}.`,
      `Ticket code: ${ticketCode}`,
      when ? `Starts: ${when}` : '',
      venue ? `Venue: ${venue}` : '',
      '',
      'Carry your original college ID. Entry can be refused without it.',
    ]
      .filter(Boolean)
      .join('\n');

    const htmlContent = `
      <p>Hi ${escapeHtml(attendeeName)},</p>
      <p>Your registration is confirmed for <strong>${escapeHtml(eventName)}</strong>.</p>
      <ul>
        <li><strong>Ticket code:</strong> <code>${escapeHtml(ticketCode)}</code></li>
        ${when ? `<li><strong>Starts:</strong> ${escapeHtml(when)}</li>` : ''}
        ${venue ? `<li><strong>Venue:</strong> ${escapeHtml(venue)}</li>` : ''}
      </ul>
      <p>Carry your original college ID. Entry can be refused without it.</p>
    `.trim();

    return sendEmail({
      toEmail: registration.attendee_email,
      toName: attendeeName,
      subject,
      textContent,
      htmlContent,
      contextLabel: 'Confirmation',
    });
  }

  async function sendReviewStatusEmail(registration, { decision, reason = '' } = {}) {
    if (!registration?.attendee_email || !['approve', 'reject'].includes(decision)) {
      return { sent: false, skipped: true };
    }

    const attendeeName = registration.attendee_name || registration.student_name || 'Student';
    const eventName = registration.event_name || 'Campus Event';
    const approved = decision === 'approve';
    const subject = approved
      ? `Verification approved for ${eventName}`
      : `Verification update needed for ${eventName}`;

    const textContent = approved
      ? [
          `Hi ${attendeeName},`,
          '',
          `Your student ID verification for ${eventName} has been approved.`,
          'Open the event page to complete your registration and receive your QR ticket.',
        ].join('\n')
      : [
          `Hi ${attendeeName},`,
          '',
          `Your student ID verification for ${eventName} needs an update.`,
          reason ? `Organizer note: ${reason}` : '',
          'Open the event page to edit your details and resubmit.',
        ]
          .filter(Boolean)
          .join('\n');

    const htmlContent = approved
      ? `<p>Hi ${escapeHtml(attendeeName)},</p><p>Your student ID verification for <strong>${escapeHtml(eventName)}</strong> has been approved.</p><p>Open the event page to complete your registration and receive your QR ticket.</p>`
      : `<p>Hi ${escapeHtml(attendeeName)},</p><p>Your student ID verification for <strong>${escapeHtml(eventName)}</strong> needs an update.</p>${reason ? `<p><strong>Organizer note:</strong> ${escapeHtml(reason)}</p>` : ''}<p>Open the event page to edit your details and resubmit.</p>`;

    return sendEmail({
      toEmail: registration.attendee_email,
      toName: attendeeName,
      subject,
      textContent,
      htmlContent,
      contextLabel: 'Review status',
    });
  }

  async function sendPasswordResetEmail(user, { resetCode, expiresMinutes = 15 } = {}) {
    if (!user?.email || !resetCode) {
      return { sent: false, skipped: true };
    }

    const userName = user.name || 'User';
    const subject = 'Your password reset code';
    const textContent = [
      `Hi ${userName},`,
      '',
      `Use this one-time reset code to set a new password: ${resetCode}`,
      `This code expires in ${expiresMinutes} minutes.`,
      '',
      'If you did not request a password reset, you can safely ignore this email.',
    ].join('\n');

    const htmlContent = `
      <p>Hi ${escapeHtml(userName)},</p>
      <p>Use this one-time reset code to set a new password:</p>
      <p><strong style="font-size:18px;letter-spacing:2px;"><code>${escapeHtml(resetCode)}</code></strong></p>
      <p>This code expires in ${Number(expiresMinutes)} minutes.</p>
      <p>If you did not request a password reset, you can safely ignore this email.</p>
    `.trim();

    return sendEmail({
      toEmail: user.email,
      toName: userName,
      subject,
      textContent,
      htmlContent,
      contextLabel: 'Password reset',
    });
  }

  return {
    enabled,
    sendTicketConfirmation,
    sendReviewStatusEmail,
    sendPasswordResetEmail,
  };
}
