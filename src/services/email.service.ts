import axios from 'axios';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export interface EmailSendResult {
  sent: boolean;
  provider: 'resend' | 'console';
  id?: string;
}

class EmailService {
  async sendPasswordResetEmail(
    to: string,
    resetLink: string,
    resetToken: string
  ): Promise<EmailSendResult> {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM || 'Runa <noreply@useruna.com>';

    if (apiKey) {
      try {
        const response = await axios.post(
          RESEND_ENDPOINT,
          {
            from,
            to: [to],
            subject: 'Redefinição de senha — Runa',
            html: `
              <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; color: #18181b; background: #ffffff;">
                <h2 style="margin: 0 0 16px; font-size: 20px; color: #09090b;">Redefinição de senha</h2>
                <p style="margin: 0 0 16px; line-height: 1.6; color: #3f3f46;">
                  Recebemos uma solicitação para redefinir a senha da sua conta na <strong>Runa</strong>.
                </p>
                <p style="margin: 24px 0;">
                  <a href="${resetLink}" style="display: inline-block; padding: 12px 24px; background: #18181b; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600;">
                    Redefinir minha senha
                  </a>
                </p>
                <p style="margin: 0 0 12px; font-size: 13px; color: #71717a; line-height: 1.5;">
                  Este link expira em 15 minutos. Se você não solicitou esta alteração, ignore este e-mail com segurança.
                </p>
              </div>
            `,
            text: `Recebemos uma solicitação para redefinir sua senha na Runa.\n\nAcesse o link abaixo (válido por 15 minutos):\n${resetLink}\n\nSe você não solicitou esta alteração, ignore este e-mail.`,
          },
          {
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            timeout: 10000,
          }
        );

        return {
          sent: true,
          provider: 'resend',
          id: response.data?.id,
        };
      } catch (error: any) {
        console.error(
          '[EmailService] Falha ao enviar e-mail via Resend:',
          error?.response?.data || error?.message || error
        );
        return { sent: false, provider: 'resend' };
      }
    }

    if (process.env.NODE_ENV === 'production') {
      console.warn(
        `[EmailService] RESEND_API_KEY não configurada. E-mail de redefinição para ${to} não enviado (token omitido em produção).`
      );
    } else {
      console.warn(
        `[EmailService] RESEND_API_KEY não configurada (modo dev). Link de redefinição para ${to}: ${resetLink} (token: ${resetToken.slice(0, 12)}...)`
      );
    }

    return { sent: false, provider: 'console' };
  }
}

export const emailService = new EmailService();
