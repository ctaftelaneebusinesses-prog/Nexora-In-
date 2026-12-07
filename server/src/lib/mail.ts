import nodemailer from 'nodemailer';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env, SERVER_DIR } from '../env';

export interface Mail {
  to: string;
  subject: string;
  heading: string;
  lines: string[];
  action?: { label: string; url: string };
  attachments?: { filename: string; content: Buffer }[];
}

/** Mails "sent" during tests. */
export const outbox: Mail[] = [];

const transport = env.smtp.host
  ? nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: env.smtp.user ? { user: env.smtp.user, pass: env.smtp.pass } : undefined,
    })
  : null;

export const mailConfigured = () => !!transport;

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function render(m: Mail) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden">
<div style="background:#1b2a3d;color:#e3ac80;padding:16px 24px;font-weight:bold;letter-spacing:2px">${escapeHtml(env.appName.toUpperCase())}</div>
<div style="padding:24px;color:#1f2937"><h2 style="margin-top:0">${escapeHtml(m.heading)}</h2>
${m.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}
${m.action ? `<p><a href="${escapeHtml(m.action.url)}" style="display:inline-block;background:#a9663a;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${escapeHtml(m.action.label)}</a></p><p style="font-size:12px;color:#6b7280">${escapeHtml(m.action.url)}</p>` : ''}
</div></div>`;
}

/** Never throws: a mail failure must not undo the action that triggered it. Returns whether it was delivered. */
export async function sendMail(m: Mail): Promise<boolean> {
  try {
    if (env.isTest) {
      outbox.push(m);
      return true;
    }
    const message = {
      from: env.smtp.from,
      to: m.to,
      subject: m.subject,
      html: render(m),
      text: [m.heading, ...m.lines, m.action?.url ?? ''].join('\n\n'),
      attachments: m.attachments,
    };
    if (transport) {
      await transport.sendMail(message);
      return true;
    }
    const dir = path.join(SERVER_DIR, '.mail');
    await mkdir(dir, { recursive: true });
    const name = `${Date.now()}-${m.to.replace(/[^a-z0-9]+/gi, '_')}.html`;
    await writeFile(path.join(dir, name), `<!-- To: ${m.to} | ${m.subject} -->\n${message.html}`);
    console.log(`[mail:dev] to=${m.to} "${m.subject}" ${m.action?.url ?? ''}`);
    // In production a mail that only reached the disk was not delivered, so don't tell the sender it was.
    return !env.isProd;
  } catch (err) {
    console.error('Mail failed:', (err as Error).message);
    return false;
  }
}
