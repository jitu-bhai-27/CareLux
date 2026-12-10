import { isProd } from '../config';

export interface SmsSender {
  send(phone: string, text: string): Promise<void>;
}

/**
 * Development sender: prints to the server console only.
 * PENDING before launch: plug in a real SMS provider (e.g. MSG91 / Twilio) that implements SmsSender.
 * India requires DLT-registered templates for transactional SMS.
 */
class ConsoleSms implements SmsSender {
  async send(phone: string, text: string) {
    if (isProd) throw new Error('No SMS provider configured for production');
    console.log(`[sms:dev] to ${phone}: ${text}`);
  }
}

export let sms: SmsSender = new ConsoleSms();
export const setSmsSender = (s: SmsSender) => {
  sms = s;
};
