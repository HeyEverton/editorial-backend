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

  async sendWelcomeEmail(to: string, nome?: string | null): Promise<EmailSendResult> {
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM || 'Runa <noreply@useruna.com>';
    const frontendUrl = (process.env.FRONTEND_URL || 'https://useruna.com')
      .split(',')[0]
      .trim()
      .replace(/\/+$/, '');
    const createLink = `${frontendUrl}/elite/criar`;
    const firstName = (nome || '').trim().split(/\s+/)[0] || 'por aqui';

    if (apiKey) {
      try {
        const response = await axios.post(
          RESEND_ENDPOINT,
          {
            from,
            to: [to],
            subject: 'Bem-vindo à Runa — monte seu primeiro Dossiê Runa',
            html: `
              <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 36px 28px; color: #1A1817; background: #FAF7F2; border: 1px solid #DDD5C7; border-radius: 12px;">
                <p style="margin: 0 0 8px; font-size: 11px; letter-spacing: 0.18em; text-transform: uppercase; color: #8C857D;">RUNA · PLANEJAMENTO EDITORIAL</p>
                <h2 style="margin: 0 0 16px; font-size: 24px; color: #1A1817;">Que bom ter você ${firstName === 'por aqui' ? 'por aqui' : `por aqui, ${firstName}`}.</h2>
                <p style="margin: 0 0 16px; line-height: 1.65; color: #57524C;">
                  Sua conta gratuita já inclui <strong>1 planejamento completo no Dossiê Runa</strong>, com 1 cliente salvo e exportação em PDF.
                </p>
                <p style="margin: 0 0 24px; line-height: 1.65; color: #57524C;">
                  Responda as 5 perguntas sobre o seu cliente e veja o cronograma, legendas, roteiros e direção de arte prontos em minutos.
                </p>
                <p style="margin: 24px 0;">
                  <a href="${createLink}" style="display: inline-block; padding: 13px 26px; background: #1A1817; color: #F5F0E6; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 13px; letter-spacing: 0.08em; text-transform: uppercase;">
                    Criar meu primeiro Dossiê Runa
                  </a>
                </p>
                <p style="margin: 24px 0 0; font-size: 12px; color: #8C857D; line-height: 1.5;">
                  Precisa de ajuda? Responda este e-mail ou escreva para contato@useruna.com.
                </p>
              </div>
            `,
            text: `Bem-vindo à Runa!\n\nSua conta gratuita já inclui 1 planejamento completo no Dossiê Runa, com 1 cliente salvo e exportação em PDF.\n\nComece agora em: ${createLink}\n\nQualquer dúvida, fale com contato@useruna.com.`,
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
          '[EmailService] Falha ao enviar e-mail de boas-vindas via Resend:',
          error?.response?.data || error?.message || error
        );
        return { sent: false, provider: 'resend' };
      }
    }

    if (process.env.NODE_ENV !== 'production') {
      console.log(`[EmailService] RESEND_API_KEY ausente (modo dev). Boas-vindas para ${to} -> ${createLink}`);
    }
    return { sent: false, provider: 'console' };
  }
}

export const emailService = new EmailService();
