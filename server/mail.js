// Transactional email (password resets) through Resend's HTTP API.
// Without RESEND_API_KEY the message is printed to the server log instead,
// which is fine for local development.
export function createMailer({ apiKey = process.env.RESEND_API_KEY, from = process.env.MAIL_FROM || 'Vehicle OS <onboarding@resend.dev>' } = {}) {
  return {
    enabled: !!apiKey,
    async send({ to, subject, text }) {
      if (!apiKey) { console.log(`[mail] (not sent, no RESEND_API_KEY) to ${to}: ${subject}\n${text}`); return; }
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      if (!res.ok) throw new Error(`Email failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    },
  };
}
