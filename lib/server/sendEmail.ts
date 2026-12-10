export type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

export type SendEmailResult =
  | { sent: true; id?: string }
  | { sent: false; reason: "missing_api_key" | "missing_from" | "provider_error"; detail?: string };

/**
 * Envoi transactionnel via Resend (HTTPS).
 * Variables : RESEND_API_KEY, RESEND_FROM_EMAIL (ex. `Tuesday <noreply@votre-domaine.fr>`).
 */
export async function sendTransactionalEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();

  if (!apiKey) return { sent: false, reason: "missing_api_key" };
  if (!from) return { sent: false, reason: "missing_from" };

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      html: input.html,
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    return {
      sent: false,
      reason: "provider_error",
      detail: `Resend ${response.status}: ${detail.slice(0, 400)}`,
    };
  }

  const body = (await response.json().catch(() => null)) as { id?: string } | null;
  return { sent: true, id: body?.id };
}
