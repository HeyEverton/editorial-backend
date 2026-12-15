import { prisma } from '../../shared/prisma.js';
import { assertSafeExternalUrl } from '../../shared/ssrfGuard.js';

export interface WhatsAppConfig {
  apiUrl?: string | null;
  apiKey?: string | null;
  instance?: string | null;
}

export interface WhatsAppSendResult {
  sent: boolean;
  provider: 'evolution' | 'fallback_link';
  link: string;
  error?: string;
}

/**
 * Normaliza telefone brasileiro: remove caracteres não numéricos e adiciona DDI 55
 * caso possua 10 ou 11 dígitos (DDD + número).
 */
export function normalizeBrPhone(phone?: string | null): string {
  if (!phone || typeof phone !== 'string') return '';
  let digits = phone.replace(/\D/g, '');
  if (!digits) return '';

  // Remove zero à esquerda de discagem (ex: 011999998888 -> 11999998888)
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }

  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }

  return digits;
}

/**
 * Gera link universal wa.me com a mensagem pré-preenchida.
 */
export function buildWhatsAppLink(phone: string, message: string): string {
  const normalized = normalizeBrPhone(phone);
  const encodedMessage = encodeURIComponent(String(message || '').trim());
  if (!normalized) {
    return `https://wa.me/?text=${encodedMessage}`;
  }
  return `https://wa.me/${normalized}?text=${encodedMessage}`;
}

/**
 * Envia mensagem via Evolution API se configurada; caso contrário (ou se falhar),
 * retorna fallback_link seguro sem interromper o fluxo do servidor.
 */
export async function sendWhatsAppMessage(
  config: WhatsAppConfig,
  toPhone: string,
  text: string
): Promise<WhatsAppSendResult> {
  const normalizedPhone = normalizeBrPhone(toPhone);
  const cleanText = String(text || '').trim();
  const link = buildWhatsAppLink(normalizedPhone, cleanText);

  const apiUrl = config?.apiUrl?.trim();
  const apiKey = config?.apiKey?.trim();
  const instance = config?.instance?.trim();

  if (!apiUrl || !apiKey || !instance || !normalizedPhone || !cleanText) {
    return {
      sent: false,
      provider: 'fallback_link',
      link,
    };
  }

  if (!/^https?:\/\//i.test(apiUrl)) {
    return {
      sent: false,
      provider: 'fallback_link',
      link,
      error: 'URL da Evolution API deve começar com http:// ou https://.',
    };
  }

  try {
    await assertSafeExternalUrl(apiUrl);
  } catch (ssrfErr: any) {
    return {
      sent: false,
      provider: 'fallback_link',
      link,
      error: ssrfErr?.message || 'URL da Evolution API não permitida.',
    };
  }

  const endpoint = `${apiUrl.replace(/\/+$/, '')}/message/sendText/${encodeURIComponent(instance)}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: apiKey,
      },
      body: JSON.stringify({
        number: normalizedPhone,
        text: cleanText,
      }),
      redirect: 'error',
      signal: controller.signal,
    });

    if (response.ok) {
      return {
        sent: true,
        provider: 'evolution',
        link,
      };
    }

    const bodyText = await response.text().catch(() => '');
    console.warn(
      `[WhatsAppService] Falha no disparo: status ${response.status}${bodyText ? ` (${bodyText.slice(0, 200)})` : ''}`
    );

    return {
      sent: false,
      provider: 'fallback_link',
      link,
      error: `Evolution API retornou status ${response.status}.`,
    };
  } catch (err: any) {
    const errorMsg = err?.name === 'AbortError'
      ? 'Timeout de 10s ao conectar na Evolution API.'
      : 'Erro de rede ao conectar na Evolution API.';
    console.warn('[WhatsAppService] Exceção no disparo:', err?.message || errorMsg);

    return {
      sent: false,
      provider: 'fallback_link',
      link,
      error: errorMsg,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Helper não-bloqueante para alertar a agência/estrategista via WhatsApp
 * quando um cliente aprova pautas, pede ajuste, envia briefing ou aceita proposta.
 */
export async function notifyAgencyViaWhatsApp(userId: string, message: string): Promise<void> {
  try {
    if (!userId || !message?.trim()) return;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        whatsappApiUrl: true,
        whatsappApiKey: true,
        whatsappInstance: true,
        whatsappNotifyPhone: true,
        phone: true,
      },
    });

    if (!user) return;
    const targetPhone = user.whatsappNotifyPhone || user.phone;
    if (!targetPhone || !user.whatsappApiUrl || !user.whatsappApiKey || !user.whatsappInstance) {
      return;
    }

    await sendWhatsAppMessage(
      {
        apiUrl: user.whatsappApiUrl,
        apiKey: user.whatsappApiKey,
        instance: user.whatsappInstance,
      },
      targetPhone,
      message
    );
  } catch (err: any) {
    console.warn('[WhatsAppService] Erro silencioso em notifyAgencyViaWhatsApp:', err?.message || err);
  }
}
