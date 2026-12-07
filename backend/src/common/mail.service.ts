import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

interface Message {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Nội dung log ở môi trường phát triển in ra thay cho phần thân email (ví dụ đường link). */
  devNote: string;
}

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

/**
 * Gửi email của ứng dụng qua một trong các cách:
 *  - HTTP API của Brevo (BREVO_API_KEY) — cho máy chủ chặn SMTP ra ngoài, như gói
 *    free/hobby của Railway; chỉ cần HTTPS;
 *  - SMTP (SMTP_HOST + SMTP_USER), ví dụ Gmail với mật khẩu ứng dụng;
 *  - không có cách nào: email được ghi vào log (môi trường phát triển).
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: nodemailer.Transporter | null;
  private readonly brevoKey: string;
  private readonly fromName: string;
  private readonly fromEmail: string;

  constructor(config: ConfigService) {
    const host = config.get<string>('mail.host');
    const user = config.get<string>('mail.user');
    this.brevoKey = config.get<string>('mail.brevoApiKey') ?? '';
    const from = config.get<string>('mail.from') || (user ? `VNChain <${user}>` : 'VNChain');
    const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
    this.fromName = (m ? m[1] : '') || 'VNChain';
    this.fromEmail = m ? m[2] : from.includes('@') ? from.trim() : user ?? '';

    this.transporter = !this.brevoKey && host && user
      ? nodemailer.createTransport({
          // Giữ kết nối đã xác thực, để mỗi lần gửi không phải trả lại chi phí TCP + TLS + đăng nhập.
          pool: true,
          maxConnections: 3,
          host,
          port: config.get<number>('mail.port'),
          secure: config.get<boolean>('mail.secure'),
          auth: { user, pass: config.get<string>('mail.pass') },
          // Báo lỗi sau vài giây chứ không phải vài phút khi máy chủ chặn SMTP.
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        })
      : null;
    if (this.brevoKey && !this.fromEmail) {
      this.logger.error('BREVO_API_KEY is set but MAIL_FROM has no sender address (e.g. "VNChain <you@gmail.com>")');
    } else if (this.brevoKey) {
      this.logger.log(`Emails are sent through the Brevo API as ${this.fromEmail}`);
    } else if (!this.transporter) {
      this.logger.warn('No mail service configured (BREVO_API_KEY or SMTP_HOST/SMTP_USER) — emails are written to this log instead of being sent');
    }
  }

  /** Đăng nhập một lần lúc khởi động: phát hiện ngay thông tin SMTP sai (hoặc cổng bị chặn). */
  async onModuleInit() {
    if (!this.transporter) return;
    try {
      await this.transporter.verify();
      this.logger.log('SMTP ready');
    } catch (err) {
      this.logger.error(`SMTP login failed: ${(err as Error).message}. If the host blocks SMTP (e.g. Railway), set BREVO_API_KEY.`);
    }
  }

  private async deliver(msg: Message): Promise<void> {
    if (this.brevoKey) {
      const res = await fetch(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': this.brevoKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: this.fromName, email: this.fromEmail },
          to: [{ email: msg.to }],
          subject: msg.subject,
          textContent: msg.text,
          ...(msg.html ? { htmlContent: msg.html } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        throw new Error(`Brevo answered ${res.status}: ${detail}`);
      }
      this.logger.log(`"${msg.subject}" accepted by Brevo`);
      return;
    }
    if (this.transporter) {
      const info = await this.transporter.sendMail({ from: `${this.fromName} <${this.fromEmail}>`, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html });
      this.logger.log(`"${msg.subject}" accepted by SMTP: ${info.response}`);
      return;
    }
    this.logger.log(`[DEV MAIL] To: ${msg.to} | ${msg.subject} | ${msg.devNote}`);
  }

  /** Cảnh báo địa chỉ cũ, để một phiên bị chiếm không thể lặng lẽ chuyển tài khoản sang email khác. */
  sendEmailChanged(oldEmail: string, name: string, newEmail: string): Promise<void> {
    return this.deliver({
      to: oldEmail,
      subject: 'VNChain – Email tài khoản đã thay đổi',
      text: [
        `Xin chào ${name},`,
        '',
        `Email đăng nhập tài khoản VNChain của bạn vừa được đổi sang ${newEmail}.`,
        'Nếu không phải bạn thực hiện, hãy liên hệ quản trị viên ngay để khoá tài khoản.',
      ].join('\n'),
      devNote: `new email ${newEmail}`,
    });
  }

  /** Link áp dụng yêu cầu đổi email/số điện thoại. Các dòng trong `changes` được hiển thị cho người đọc. */
  sendContactChangeConfirm(to: string, name: string, link: string, changes: string[], minutes: number): Promise<void> {
    return this.deliver({
      to,
      subject: 'VNChain – Xác nhận thay đổi thông tin liên hệ',
      text: [
        `Xin chào ${name},`,
        '',
        'Bạn vừa yêu cầu thay đổi thông tin liên hệ của tài khoản VNChain:',
        ...changes.map(c => `  • ${c}`),
        '',
        `Mở liên kết sau để xác nhận (hết hạn sau ${minutes} phút, chỉ dùng được một lần):`,
        link,
        '',
        'Thay đổi chỉ có hiệu lực sau khi bạn xác nhận. Nếu không phải bạn yêu cầu, hãy bỏ qua email này và đổi mật khẩu.',
      ].join('\n'),
      html: layout(name, `
        <p>Bạn vừa yêu cầu thay đổi thông tin liên hệ của tài khoản VNChain:</p>
        <ul>${changes.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ul>
        ${button(link, 'Xác nhận thay đổi')}
        <p style="font-size:13px;color:#555">Liên kết hết hạn sau ${minutes} phút và chỉ dùng được một lần. Thay đổi chỉ có hiệu lực sau khi
          bạn xác nhận. Nếu không phải bạn yêu cầu, hãy bỏ qua email này và đổi mật khẩu.</p>`),
      devNote: link,
    });
  }

  /** Báo cho địa chỉ hiện tại rằng có người yêu cầu chuyển tài khoản sang email khác. */
  sendEmailChangeRequested(oldEmail: string, name: string, newEmail: string): Promise<void> {
    return this.deliver({
      to: oldEmail,
      subject: 'VNChain – Yêu cầu đổi email tài khoản',
      text: [
        `Xin chào ${name},`,
        '',
        `Có yêu cầu đổi email đăng nhập tài khoản VNChain của bạn sang ${newEmail}.`,
        'Thay đổi chỉ có hiệu lực khi địa chỉ mới bấm vào liên kết xác nhận.',
        'Nếu không phải bạn yêu cầu, hãy đổi mật khẩu ngay và liên hệ quản trị viên.',
      ].join('\n'),
      devNote: `new email ${newEmail}`,
    });
  }

  /** Báo cho công dân rằng tài khoản của họ đã bị quản trị viên xoá, lý do, và có được đăng ký lại hay không. */
  sendAccountDeleted(to: string, name: string, reason: string, allowReRegister: boolean, registerLink: string): Promise<void> {
    return this.deliver({
      to,
      subject: 'VNChain – Tài khoản của bạn đã bị xoá',
      text: [
        `Xin chào ${name},`,
        '',
        'Quản trị viên VNChain đã xoá tài khoản của bạn cùng toàn bộ dữ liệu đi kèm',
        '(thông tin CCCD, hồ sơ định danh, ảnh CCCD, ảnh khuôn mặt, ảnh thẻ). Định danh số (DID) của bạn trên Blockchain đã được thu hồi.',
        '',
        `Lý do: ${reason}`,
        '',
        ...(allowReRegister
          ? ['Bạn có thể đăng ký lại tài khoản bất cứ lúc nào, bằng chính email, số điện thoại và CCCD này:',
             registerLink, 'Khi đăng ký lại, bạn cần làm lại bước xác thực CCCD và khuôn mặt.']
          : ['Bạn KHÔNG được phép đăng ký lại tài khoản bằng email, số điện thoại và số CCCD này.',
             'Nếu muốn được xem xét lại, hãy liên hệ quản trị viên.']),
        '',
        'Nếu bạn cho rằng đây là nhầm lẫn, hãy trả lời email này để được hỗ trợ.',
      ].join('\n'),
      html: layout(name, `
        <p>Quản trị viên VNChain đã <b>xoá tài khoản của bạn</b> cùng toàn bộ dữ liệu đi kèm (thông tin CCCD, hồ sơ định danh,
          ảnh CCCD, ảnh khuôn mặt, ảnh thẻ). Định danh số (DID) của bạn trên Blockchain đã được thu hồi.</p>
        <div style="margin:20px 0;padding:14px 16px;border-left:4px solid #dc2626;background:#fef2f2;border-radius:6px">
          <div style="font-size:12px;color:#991b1b;font-weight:600;text-transform:uppercase;letter-spacing:.04em">Lý do</div>
          <div style="margin-top:4px">${escapeHtml(reason)}</div>
        </div>
        ${allowReRegister
          ? `<p><b>Bạn có thể đăng ký lại tài khoản bất cứ lúc nào</b>, bằng chính email, số điện thoại và CCCD này.
          Khi đăng ký lại, bạn cần làm lại bước xác thực CCCD và khuôn mặt.</p>
        ${button(registerLink, 'Đăng ký lại')}`
          : `<p><b>Bạn không được phép đăng ký lại</b> tài khoản bằng email, số điện thoại và số CCCD này.
          Nếu muốn được xem xét lại, hãy liên hệ quản trị viên.</p>`}
        <p style="font-size:13px;color:#555">Nếu bạn cho rằng đây là nhầm lẫn, hãy trả lời email này để được hỗ trợ.</p>`),
      devNote: `reason: ${reason} | re-register: ${allowReRegister ? 'allowed' : 'blocked'}`,
    });
  }

  sendUnfinishedAccountDeleted(to: string, name: string, hours: number, registerLink: string): Promise<void> {
    return this.deliver({
      to,
      subject: 'VNChain – Tài khoản chưa hoàn tất đăng ký đã bị xoá',
      text: [
        `Xin chào ${name},`,
        '',
        `Bạn đã tạo tài khoản VNChain nhưng không hoàn tất quy trình định danh (xác thực CCCD và khuôn mặt) trong ${hours} giờ kể từ lần hoạt động cuối,`,
        'nên tài khoản và mọi dữ liệu đã nhập đã được xoá tự động.',
        '',
        'Bạn có thể đăng ký lại bất cứ lúc nào bằng chính email, số điện thoại và CCCD này:',
        registerLink,
        `Hãy chuẩn bị sẵn CCCD và hoàn tất các bước trong vòng ${hours} giờ kể từ lần hoạt động cuối (tạo tài khoản, đăng nhập hoặc làm tiếp một bước).`,
      ].join('\n'),
      html: layout(name, `
        <p>Bạn đã tạo tài khoản VNChain nhưng <b>không hoàn tất quy trình định danh</b> (xác thực CCCD và khuôn mặt)
          trong ${hours} giờ kể từ lần hoạt động cuối, nên tài khoản và mọi dữ liệu đã nhập đã được <b>xoá tự động</b>.</p>
        <p>Bạn có thể đăng ký lại bất cứ lúc nào bằng chính email, số điện thoại và CCCD này.
          Hãy chuẩn bị sẵn CCCD và hoàn tất các bước trong vòng ${hours} giờ kể từ lần hoạt động cuối (tạo tài khoản, đăng nhập hoặc làm tiếp một bước).</p>
        ${button(registerLink, 'Đăng ký lại')}`),
      devNote: `unfinished account deleted after ${hours}h`,
    });
  }

  sendPasswordReset(to: string, name: string, link: string, minutes: number): Promise<void> {
    return this.deliver({
      to,
      subject: 'VNChain – Đặt lại mật khẩu',
      text: [
        `Xin chào ${name},`,
        '',
        'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản VNChain của bạn.',
        `Mở liên kết sau để đặt mật khẩu mới (hết hạn sau ${minutes} phút, chỉ dùng được một lần):`,
        link,
        '',
        'Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu hiện tại vẫn giữ nguyên.',
      ].join('\n'),
      html: layout(name, `
        <p>Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản VNChain của bạn.</p>
        ${button(link, 'Đặt lại mật khẩu')}
        <p style="font-size:13px;color:#555">Liên kết hết hạn sau ${minutes} phút và chỉ dùng được một lần.
          Nếu bạn không yêu cầu, hãy bỏ qua email này — mật khẩu hiện tại vẫn giữ nguyên.</p>`),
      devNote: link,
    });
  }
}

function layout(name: string, body: string): string {
  return `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#1a1a1a">
        <h2 style="margin-bottom:4px">VNChain</h2>
        <p>Xin chào <b>${escapeHtml(name)}</b>,</p>
        ${body}
      </div>`;
}

function button(link: string, label: string): string {
  return `
        <p style="margin:28px 0">
          <a href="${link}" style="background:#111;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:600">${label}</a>
        </p>
        <p style="font-size:13px;color:#555">Nếu nút không hoạt động, sao chép liên kết sau vào trình duyệt:<br>
          <a href="${link}" style="color:#1a6ef5;word-break:break-all">${link}</a></p>`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
