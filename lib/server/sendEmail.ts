import { sendMailAsUser } from "./microsoftGraph";

export type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Jeton Graph (Mail.Send) — repli si Resend n’est pas configuré. */
  outlookAccessToken?: string | null;
};

export type SendEmailResult =
  | { sent: true; id?: string; via: "resend" | "outlook" }
  | {
      sent: false;
      reason:
        | "missing_api_key"
        | "missing_from"
        | "missing_outlook"
        | "provider_error";
      detail?: string;
    };

/**
 * Envoi transactionnel : Resend si configuré, sinon Outlook Graph (Mail.Send).
 * Variables Resend : RESEND_API_KEY, RESEND_FROM_EMAIL.
 */
export async function sendTransactionalEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM_EMAIL?.trim();

  if (apiKey && from) {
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
    return { sent: true, id: body?.id, via: "resend" };
  }

  if (input.outlookAccessToken) {
    try {
      await sendMailAsUser(input.outlookAccessToken, {
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
      });
      return { sent: true, via: "outlook" };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const needsConsent =
        /Mail\.Send|Forbidden|401|403|insufficient|consent/i.test(detail);
      return {
        sent: false,
        reason: needsConsent ? "missing_outlook" : "provider_error",
        detail: needsConsent
          ? "Reconnectez Outlook 365 dans Réglages → Compte pour autoriser l’envoi d’e-mails (Mail.Send)."
          : detail.slice(0, 400),
      };
    }
  }

  if (apiKey && !from) return { sent: false, reason: "missing_from" };
  if (!apiKey) {
    return {
      sent: false,
      reason: "missing_api_key",
      detail:
        "Pas de RESEND_API_KEY. Connectez Outlook 365 (Réglages → Compte) ou configurez Resend sur Vercel.",
    };
  }

  return { sent: false, reason: "missing_outlook" };
}
