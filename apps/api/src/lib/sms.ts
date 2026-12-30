import { config } from '../config.js';
import { HttpError } from './errors.js';

const smsFailed = () => new HttpError(502, 'sms_failed', 'Could not send the OTP right now. Please try again in a minute.');

/** apitxt.com: we generate the OTP, they deliver it. The key and the OTP go in the POST body, never in a URL or a log. */
async function sendViaApitxt(phone: string, otp: string): Promise<void> {
  const { url, authKey, templateId } = config.apitxt;
  if (!authKey) {
    console.error('[sms:apitxt] APITXT_AUTH_KEY is not set');
    throw smsFailed();
  }
  const body = new URLSearchParams({ authkey: authKey, mobile: `91${phone}`, otp, channel: 'sms' });
  if (templateId) body.set('template_id', templateId);
  let status = 0;
  let reply: { status?: string; message?: string } = {};
  try {
    const res = await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
    status = res.status;
    reply = (await res.json()) as typeof reply;
  } catch (e) {
    console.error(`[sms:apitxt] request failed (HTTP ${status || 'none'}): ${(e as Error).name}`);
    throw smsFailed();
  }
  if (status !== 200 || String(reply?.status).toLowerCase() !== 'success') {
    console.error(`[sms:apitxt] rejected (HTTP ${status}): ${reply?.status} ${reply?.message ?? ''}`);
    throw smsFailed();
  }
}

/** Sends a login or delivery OTP by SMS. Throws when it could not be handed to the gateway. */
export async function sendOtpSms(phone: string, otp: string): Promise<void> {
  if (config.smsProvider === 'console') {
    if (config.isProd && !config.demoMode) throw new Error('SMS_PROVIDER=console is only allowed in production with DEMO_MODE=true');
    if (config.env !== 'test') console.log(`[sms:console] OTP for ${phone}: ${otp}`);
    return;
  }
  if (config.smsProvider === 'apitxt') return sendViaApitxt(phone, otp);
  throw new Error(`SMS provider "${config.smsProvider}" is not implemented yet`);
}

/**
 * Plain text SMS (payment reminders). The dev `console` provider prints it; apitxt is connected for OTPs only, as other
 * texts need DLT-approved templates first. Returns false when nothing could be sent, so callers can
 * still record the in-app notification.
 */
export async function sendTextSms(phone: string, text: string): Promise<boolean> {
  if (config.smsProvider === 'console') {
    if (config.isProd && !config.demoMode) return false;
    if (config.env !== 'test') console.log(`[sms:console] to ${phone}: ${text}`);
    return true;
  }
  return false;
}
