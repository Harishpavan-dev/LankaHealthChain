import { Injectable } from '@nestjs/common';
import { createTransport } from 'nodemailer';

@Injectable()
export class InvitationMailerService {
  async send(input: { email: string; name: string; role: 'hospital administrator' | 'doctor'; setupUrl: string; expiresAt: Date }) {
    const host = process.env.SMTP_HOST;
    const from = process.env.SMTP_FROM;
    const port = Number(process.env.SMTP_PORT || 465);
    const username = process.env.SMTP_USERNAME;
    const password = process.env.SMTP_PASSWORD;
    const localTest = process.env.NODE_ENV !== 'production' && process.env.SMTP_LOCAL_TEST === 'true' &&
      ['localhost', '127.0.0.1', 'consent-mail-test'].includes(host ?? '');
    if (!host || !from || !Number.isInteger(port) || port < 1 || port > 65535 ||
        (!localTest && (!username || !password))) return false;

    const secure = process.env.SMTP_IMPLICIT_TLS === 'true' || [465, 2465].includes(port);
    const transport = createTransport({
      host, port, secure, requireTLS: !secure && !localTest, ignoreTLS: localTest,
      auth: username && password ? { user: username, pass: password } : undefined,
      connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
      disableFileAccess: true, disableUrlAccess: true,
    });
    const date = input.expiresAt.toLocaleString('en-LK', { timeZone: 'Asia/Colombo' });
    const title = input.role === 'doctor' ? 'Doctor account invitation' : 'Hospital administrator invitation';
    try {
      await transport.sendMail({
        from, to: input.email, subject: `LankaHealthChain: ${title}`,
        text: `Hello ${input.name},\n\nYou have been invited to set up your ${input.role} account for LankaHealthChain. Use this one-time link by ${date}:\n\n${input.setupUrl}\n\nIf you were not expecting this invitation, you can ignore this email.`,
        html: `<p>Hello ${escapeHtml(input.name)},</p><p>You have been invited to set up your ${escapeHtml(input.role)} account for LankaHealthChain.</p><p><a href="${escapeHtml(input.setupUrl)}">Set up your account</a></p><p>This one-time link expires ${escapeHtml(date)}. If you were not expecting this invitation, you can ignore this email.</p>`,
      });
      return true;
    } catch {
      return false;
    } finally {
      transport.close();
    }
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
}
