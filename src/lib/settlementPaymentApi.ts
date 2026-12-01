import { mapDbPaymentToPayment, supabase } from './supabase';
import { PaymentMethod, PaymentRecord, PaymentStatus } from '../types';

export interface SettlementPaymentApiRequest {
  paymentId?: string;
  studentId: string;
  studentName?: string;
  activityId: string;
  activityName?: string;
  sessionId?: string;
  status: PaymentStatus;
  amount: number;
  paymentMethod: PaymentMethod;
  paymentDate?: string;
  periodMonth: string;
  collectedByTeacher: boolean;
  notes?: string;
  attendance?: 'present' | 'absent' | 'partial';
}

export interface SettlementPaymentApiResult {
  payment?: PaymentRecord;
  attendanceSynced?: boolean;
  error?: string;
  shouldUseClientFallback: boolean;
}

function isLikelyStaticHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return (
    host.endsWith('.github.io') ||
    host.endsWith('.pages.dev') ||
    host.endsWith('.netlify.app') ||
    host.endsWith('.vercel.app')
  );
}

export async function updateSettlementPaymentStatusViaApi(
  req: SettlementPaymentApiRequest
): Promise<SettlementPaymentApiResult> {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;

    if (!accessToken) {
      return {
        shouldUseClientFallback: true
      };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    let response: Response;
    try {
      response = await fetch('/api/payments/status', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          paymentId: req.paymentId || undefined,
          studentId: req.studentId,
          activityId: req.activityId,
          sessionId: req.sessionId && !req.sessionId.startsWith('temp-ses-') ? req.sessionId : undefined,
          status: req.status,
          amount: req.amount,
          paymentMethod: req.paymentMethod,
          paymentDate: req.paymentDate || undefined,
          periodMonth: req.periodMonth,
          collectedByTeacher: req.collectedByTeacher,
          notes: req.notes || '',
          attendance: req.attendance || undefined
        }),
        signal: controller.signal
      });
    } catch {
      return {
        shouldUseClientFallback: true
      };
    } finally {
      clearTimeout(timeoutId);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isJson = contentType.includes('application/json');
    const payload = isJson ? await response.json().catch(() => ({})) : {};

    if (
      response.status === 404 ||
      response.status === 405 ||
      response.status === 501 ||
      (!isJson && !response.ok) ||
      (isLikelyStaticHost() && !isJson)
    ) {
      return {
        shouldUseClientFallback: true
      };
    }

    if (!response.ok) {
      return {
        shouldUseClientFallback: false,
        error:
          typeof payload?.error === 'string' && payload.error.trim()
            ? payload.error
            : `Error (${response.status})`
      };
    }

    if (!payload?.payment) {
      return {
        shouldUseClientFallback: false,
        error: 'La respuesta del servidor no incluyó el recibo actualizado.'
      };
    }

    const mappedPayment = mapDbPaymentToPayment(
      payload.payment,
      payload.studentName || req.studentName || '',
      payload.activityName || req.activityName || ''
    );

    return {
      shouldUseClientFallback: false,
      payment: mappedPayment,
      attendanceSynced: Boolean(payload.attendanceSynced)
    };
  } catch (err: any) {
    return {
      shouldUseClientFallback: false,
      error: err?.message || 'Error de red al actualizar el pago.'
    };
  }
}
