import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: nodemailer.Transporter | null;
  private readonly from: string;

  constructor(config: ConfigService) {
    const host = config.get<string>('mail.host');
    const user = config.get<string>('mail.user');
    this.from = config.get<string>('mail.from') || (user ? `VNChain <${user}>` : 'VNChain');
    this.transporter = host && user
      ? nodemailer.createTransport({
          // Keep authenticated connections open so a send does not pay for TCP + TLS + login each time.
          pool: true,
          maxConnections: 3,
          host,
          port: config.get<number>('mail.port'),
          secure: config.get<boolean>('mail.secure'),
          auth: { user, pass: config.get<string>('mail.pass') },
        })
      : null;
    if (!this.transporter) {
      this.logger.warn('SMTP not configured (SMTP_HOST/SMTP_USER) — emails are written to this log instead of being sent');
    }
  }

  /** Logs in once at startup: surfaces bad credentials immediately and warms the connection. */
  async onModuleInit() {
    if (!this.transporter) return;
    try {
      await this.transporter.verify();
      this.logger.log('SMTP ready');
    } catch (err) {
      this.logger.error(`SMTP login failed: ${(err as Error).message}`);
    }
  }

  /** Warns the previous address, so a hijacked session cannot silently move the account to another email. */
  async sendEmailChanged(oldEmail: string, name: string, newEmail: string): Promise<void> {
    const subject = 'VNChain – Email tài khoản đã thay đổi';
    const text = emailChangedText(name, newEmail);
    if (!this.transporter) {
      this.logger.log(`[DEV MAIL] To: ${oldEmail} | ${subject} | new email ${newEmail}`);
      return;
    }
    const info = await this.transporter.sendMail({ from: this.from, to: oldEmail, subject, text });
    this.logger.log(`Email-changed notice accepted by SMTP: ${info.response}`);
  }

  /** Link that applies a requested email/phone change. `changes` lines are shown to the reader. */
  async sendContactChangeConfirm(to: string, name: string, link: string, changes: string[], minutes: number): Promise<void> {
    const subject = 'VNChain – Xác nhận thay đổi thông tin liên hệ';
    const text = [
      `Xin chào ${name},`,
      '',
      'Bạn vừa yêu cầu thay đổi thông tin liên hệ của tài khoản VNChain:',
      ...changes.map(c => `  • ${c}`),
      '',
      `Mở liên kết sau để xác nhận (hết hạn sau ${minutes} phút, chỉ dùng được một lần):`,
      link,
      '',
      'Thay đổi chỉ có hiệu lực sau khi bạn xác nhận. Nếu không phải bạn yêu cầu, hãy bỏ qua email này và đổi mật khẩu.',
    ].join('\n');
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1a1a1a">
        <h2 style="margin-bottom:4px">VNChain</h2>
        <p>Xin chào <b>${escapeHtml(name)}</b>,</p>
        <p>Bạn vừa yêu cầu thay đổi thông tin liên hệ của tài khoản VNChain:</p>
        <ul>${changes.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ul>
        <p style="margin:28px 0">
          <a href="${link}" style="background:#111;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:600">
            Xác nhận thay đổi
          </a>
        </p>
        <p style="font-size:13px;color:#555">Nếu nút không hoạt động, sao chép liên kết sau vào trình duyệt:<br>
          <a href="${link}" style="color:#1a6ef5;word-break:break-all">${link}</a></p>
        <p style="font-size:13px;color:#555">Liên kết hết hạn sau ${minutes} phút và chỉ dùng được một lần. Thay đổi chỉ có hiệu lực sau khi
          bạn xác nhận. Nếu không phải bạn yêu cầu, hãy bỏ qua email này và đổi mật khẩu.</p>
      </div>`;
    if (!this.transporter) {
      this.logger.log(`[DEV MAIL] To: ${to} | ${subject} | ${link}`);
      return;
    }
    const info = await this.transporter.sendMail({ from: this.from, to, subject, text, html });
    this.logger.log(`Contact change confirmation accepted by SMTP: ${info.response}`);
  }

  /** Tells the current address that someone asked to move the account to another email. */
  async sendEmailChangeRequested(oldEmail: string, name: string, newEmail: string): Promise<void> {
    const subject = 'VNChain – Yêu cầu đổi email tài khoản';
    const text = [
      `Xin chào ${name},`,
      '',
      `Có yêu cầu đổi email đăng nhập tài khoản VNChain của bạn sang ${newEmail}.`,
      'Thay đổi chỉ có hiệu lực khi địa chỉ mới bấm vào liên kết xác nhận.',
      'Nếu không phải bạn yêu cầu, hãy đổi mật khẩu ngay và liên hệ quản trị viên.',
    ].join('\n');
    if (!this.transporter) {
      this.logger.log(`[DEV MAIL] To: ${oldEmail} | ${subject} | new email ${newEmail}`);
      return;
    }
    await this.transporter.sendMail({ from: this.from, to: oldEmail, subject, text });
  }

  async sendPasswordReset(to: string, name: string, link: string, minutes: number): Promise<void> {
    const subject = 'VNChain – Đặt lại mật khẩu';
    const text = [
      `Xin chào ${name},`,
      '',
      'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản VNChain của bạn.',
      `Mở liên kết sau để đặt mật khẩu mới (hết hạn sau ${minutes} phút, chỉ dùng được một lần):`,
      link,
      '',
      'Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu hiện tại vẫn giữ nguyên.',
    ].join('\n');
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1a1a1a">
        <h2 style="margin-bottom:4px">VNChain</h2>
        <p>Xin chào <b>${escapeHtml(name)}</b>,</p>
        <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản VNChain của bạn.</p>
        <p style="margin:28px 0">
          <a href="${link}" style="background:#111;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:600">
            Đặt lại mật khẩu
          </a>
        </p>
        <p style="font-size:13px;color:#555">Nếu nút không hoạt động, sao chép liên kết sau vào trình duyệt:<br>
          <a href="${link}" style="color:#1a6ef5;word-break:break-all">${link}</a></p>
        <p style="font-size:13px;color:#555">Liên kết hết hạn sau ${minutes} phút và chỉ dùng được một lần.
          Nếu bạn không yêu cầu, hãy bỏ qua email này — mật khẩu hiện tại vẫn giữ nguyên.</p>
      </div>`;

    if (!this.transporter) {
      this.logger.log(`[DEV MAIL] To: ${to} | ${subject} | ${link}`);
      return;
    }
    const info = await this.transporter.sendMail({ from: this.from, to, subject, text, html });
    this.logger.log(`Password reset email accepted by SMTP: ${info.response} (id ${info.messageId})`);
  }
}

function emailChangedText(name: string, newEmail: string): string {
  return [
    `Xin chào ${name},`,
    '',
    `Email đăng nhập tài khoản VNChain của bạn vừa được đổi sang ${newEmail}.`,
    'Nếu không phải bạn thực hiện, hãy liên hệ quản trị viên ngay để khoá tài khoản.',
  ].join('\n');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
