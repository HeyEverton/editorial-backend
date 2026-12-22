import axios from 'axios';
import crypto from 'crypto';

function sha256Normalized(value?: string | null): string | undefined {
  if (!value) return undefined;
  const cleaned = value.trim().toLowerCase();
  if (!cleaned) return undefined;
  return crypto.createHash('sha256').update(cleaned).digest('hex');
}

function sha256Phone(phone?: string | null): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return undefined;
  const withCountry = digits.length <= 11 ? `55${digits}` : digits;
  return crypto.createHash('sha256').update(withCountry).digest('hex');
}

export interface MetaPurchasePayload {
  eventId: string;
  email?: string | null;
  phone?: string | null;
  value: number;
  currency?: string;
  contentName?: string;
  eventSourceUrl?: string;
}

/**
 * Envia evento server-side Purchase para a Meta Conversions API (CAPI)
 * quando META_PIXEL_ID e META_CAPI_ACCESS_TOKEN estiverem configurados.
 * Usa event_id = asaasPaymentId para deduplicação automática com o Pixel do navegador.
 */
export async function sendMetaPurchaseEvent(payload: MetaPurchasePayload): Promise<boolean> {
  const pixelId = (process.env.META_PIXEL_ID || '').trim();
  const accessToken = (process.env.META_CAPI_ACCESS_TOKEN || '').trim();
  const testEventCode = (process.env.META_CAPI_TEST_EVENT_CODE || '').trim();

  if (!pixelId || !accessToken) {
    return false;
  }

  const userData: Record<string, string[]> = {};
  const em = sha256Normalized(payload.email);
  const ph = sha256Phone(payload.phone);
  if (em) userData.em = [em];
  if (ph) userData.ph = [ph];

  const primaryFrontendUrl = (process.env.FRONTEND_URL || 'https://useruna.com')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');

  const body: Record<string, any> = {
    data: [
      {
        event_name: 'Purchase',
        event_time: Math.floor(Date.now() / 1000),
        event_id: payload.eventId,
        action_source: 'website',
        event_source_url: payload.eventSourceUrl || primaryFrontendUrl,
        user_data: userData,
        custom_data: {
          currency: payload.currency || 'BRL',
          value: Number(payload.value || 0),
          content_name: payload.contentName || 'Assinatura Runa',
          content_type: 'product',
        },
      },
    ],
  };

  if (testEventCode) {
    body.test_event_code = testEventCode;
  }

  try {
    await axios.post(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events`,
      body,
      {
        params: { access_token: accessToken },
        timeout: 8000,
      }
    );
    return true;
  } catch (error: any) {
    console.error(
      '[MetaCAPI] Falha ao enviar evento Purchase:',
      error?.response?.data || error?.message || error
    );
    return false;
  }
}
