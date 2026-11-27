import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Anything that can deliver an email. Commands depend on this, never on a provider. */
export interface IEmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** Local development: prints the email (and so any link in it) to the api console. */
export class ConsoleEmailSender implements IEmailSender {
  async send(message: EmailMessage): Promise<void> {
    console.log(`[email] to=${message.to} subject=${message.subject}\n${message.text}`);
  }
}

/** Production: Amazon SES. Region and credentials come from the standard AWS env/role chain. */
export class SesEmailSender implements IEmailSender {
  private readonly client = new SESClient(process.env.AWS_REGION ? { region: process.env.AWS_REGION } : {});

  constructor(private readonly from: string) { }

  async send(message: EmailMessage): Promise<void> {
    await this.client.send(new SendEmailCommand({
      Source: this.from,
      Destination: { ToAddresses: [message.to] },
      Message: {
        Subject: { Data: message.subject, Charset: "UTF-8" },
        Body: {
          Text: { Data: message.text, Charset: "UTF-8" },
          Html: { Data: message.html, Charset: "UTF-8" },
        },
      },
    }));
  }
}

/** EMAIL_PROVIDER=ses in production; anything else (or unset) logs to the console. */
export function createEmailSender(): IEmailSender {
  if (process.env.EMAIL_PROVIDER === "ses") {
    const from = process.env.EMAIL_FROM;
    if (!from) throw new Error("EMAIL_FROM must be set when EMAIL_PROVIDER=ses");
    return new SesEmailSender(from);
  }
  return new ConsoleEmailSender();
}
