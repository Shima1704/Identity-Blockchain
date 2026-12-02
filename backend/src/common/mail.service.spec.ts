import { MailService } from './mail.service';

const config = (values: Record<string, unknown>) => ({ get: (k: string) => values[k] }) as any;

describe('MailService', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('sends through the Brevo HTTP API when BREVO_API_KEY is set (no SMTP needed)', async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, status: 201, text: async () => '' }));
    global.fetch = fetchMock as any;
    const mail = new MailService(config({ 'mail.brevoApiKey': 'xkeysib-test', 'mail.from': 'VNChain <sender@gmail.com>', 'mail.host': 'smtp.gmail.com', 'mail.user': 'sender@gmail.com' }));
    await mail.sendPasswordReset('an@example.com', 'An', 'https://app/reset?token=abc', 30);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, any];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.headers['api-key']).toBe('xkeysib-test');
    const body = JSON.parse(init.body);
    expect(body.sender).toEqual({ name: 'VNChain', email: 'sender@gmail.com' });
    expect(body.to).toEqual([{ email: 'an@example.com' }]);
    expect(body.textContent).toContain('https://app/reset?token=abc');
    expect(body.htmlContent).toContain('Đặt lại mật khẩu');
  });

  it('reports a refusal from Brevo as an error', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 401, text: async () => 'Key not found' })) as any;
    const mail = new MailService(config({ 'mail.brevoApiKey': 'bad', 'mail.from': 'VNChain <sender@gmail.com>' }));
    await expect(mail.sendEmailChanged('a@b.c', 'An', 'n@b.c')).rejects.toThrow('Brevo answered 401');
  });

  it('only logs the message when no mail service is configured', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;
    const mail = new MailService(config({}));
    await expect(mail.sendContactChangeConfirm('a@b.c', 'An', 'https://app/confirm-contact?token=x', ['Email: a → b'], 30)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
