import { config } from '../config.js';

/**
 * SMS delivery. Only the dev `console` provider is implemented: MSG91 / Fast2SMS need the
 * client's DLT entity ID, sender ID and approved OTP template before they can be wired in.
 */
export async function sendOtpSms(phone: string, otp: string): Promise<void> {
  if (config.smsProvider === 'console') {
    if (config.isProd && !config.demoMode) throw new Error('SMS_PROVIDER=console is only allowed in production with DEMO_MODE=true');
    if (config.env !== 'test') console.log(`[sms:console] OTP for ${phone}: ${otp}`);
    return;
  }
  throw new Error(`SMS provider "${config.smsProvider}" is not implemented yet`);
}

/**
 * Plain text SMS (payment reminders, delivery OTPs). Same provider rules as OTPs: the dev `console` provider prints it;
 * a real provider needs DLT-approved templates first. Returns false when nothing could be sent, so callers can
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
