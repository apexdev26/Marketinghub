// Common mail services for Settings → Integrations → Email (SMTP): choosing one fills in the server and port.
// Pure data (used by the browser form and the server); hosts and ports are the providers' documented SMTP endpoints.
export type MailPreset = { key: string; label: string; host: string; port: string; hint: string };

export const MAIL_PRESETS: MailPreset[] = [
  { key: "gmail", label: "Gmail / Google Workspace", host: "smtp.gmail.com", port: "587", hint: "Username: the full address. Password: an App Password (needs 2-Step Verification on the account)." },
  { key: "microsoft365", label: "Microsoft 365 / Outlook.com", host: "smtp.office365.com", port: "587", hint: "Username: the full mailbox address. SMTP AUTH must be enabled for the mailbox in Microsoft 365 admin." },
  { key: "zoho", label: "Zoho Mail", host: "smtp.zoho.com", port: "587", hint: "Paid organisations often use smtppro.zoho.com; EU/IN accounts use smtp.zoho.eu / smtp.zoho.in. Use an app-specific password if 2FA is on." },
  { key: "postmark_smtp", label: "Postmark (SMTP)", host: "smtp.postmarkapp.com", port: "587", hint: "Username and password: your Postmark Server API token. (Or use the Postmark API connection instead.)" },
  { key: "ses", label: "Amazon SES", host: "email-smtp.us-east-1.amazonaws.com", port: "587", hint: "Change us-east-1 to your SES region. Use the SMTP credentials created in the SES console (not your AWS keys)." },
  { key: "sendgrid", label: "SendGrid", host: "smtp.sendgrid.net", port: "587", hint: "Username: apikey (literally). Password: a SendGrid API key with Mail Send permission." },
  { key: "mailgun", label: "Mailgun", host: "smtp.mailgun.org", port: "587", hint: "EU domains use smtp.eu.mailgun.org. Use the domain's SMTP credentials." },
  { key: "brevo", label: "Brevo (Sendinblue)", host: "smtp-relay.brevo.com", port: "587", hint: "Username: your Brevo login. Password: an SMTP key from Brevo → SMTP & API." },
  { key: "mailjet", label: "Mailjet", host: "in-v3.mailjet.com", port: "587", hint: "Username: API key. Password: secret key." },
  { key: "custom", label: "Other / custom SMTP server", host: "", port: "587", hint: "Your provider's SMTP host and port (465 = SSL/TLS, 587 = STARTTLS)." },
];
export const presetByKey = (k: string | null | undefined) => MAIL_PRESETS.find((p) => p.key === k) ?? null;
