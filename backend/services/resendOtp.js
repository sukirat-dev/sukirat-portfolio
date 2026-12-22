const RESEND_API_URL = "https://api.resend.com/emails";
const REQUEST_TIMEOUT_MS = 10000;

function getResendConfig() {
  const apiKey = (process.env.RESEND_API_KEY || "").trim();
  const fromEmail =
    (process.env.OTP_FROM_EMAIL || "").trim() || "Sukirat Studio <onboarding@resend.dev>";

  return {
    apiKey,
    fromEmail,
    configured: Boolean(apiKey),
  };
}

function buildOtpEmailHtml({ otp, expiresMinutes }) {
  const digits = String(otp).split("").join(" ");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Portfolio Analytics Verification Code</title>
</head>
<body style="margin:0;padding:0;background-color:#060606;color:#f3ede0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#060606;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:480px;background-color:#12100e;border:1px solid rgba(212,184,134,0.24);border-radius:16px;overflow:hidden;">
          <tr>
            <td style="padding:32px 28px;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:20px;">
                <tr>
                  <td align="center" valign="middle" style="width:34px;height:34px;border-radius:50%;border:1px solid #c9a96e;background-color:#181410;color:#d6b87c;font-family:Georgia,serif;font-size:17px;font-weight:600;">
                    S
                  </td>
                  <td style="padding-left:12px;font-size:11px;letter-spacing:2.4px;text-transform:uppercase;color:#c9a96e;font-weight:600;">
                    Private Studio Access
                  </td>
                </tr>
              </table>

              <h1 style="margin:0 0 10px 0;font-family:Georgia,serif;font-size:24px;font-weight:600;letter-spacing:0.8px;color:#f3ede0;">
                Verification Code
              </h1>
              <p style="margin:0 0 24px 0;font-size:14px;line-height:1.6;color:#9a9284;">
                Use this one-time security code to finish signing in to your Portfolio Analytics dashboard.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:24px;">
                <tr>
                  <td align="center" style="padding:20px 16px;background-color:#080808;border:1px solid rgba(214,184,124,0.34);border-radius:12px;">
                    <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:6px;color:#d6b87c;">
                      ${digits}
                    </span>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 14px 0;font-size:13px;line-height:1.55;color:#f3ede0;">
                This code expires in <strong style="color:#d6b87c;">${expiresMinutes} minutes</strong>. Never share it with anyone.
              </p>
              <p style="margin:0;font-size:12px;line-height:1.55;color:#9a9284;">
                If you did not attempt to sign in, you can safely ignore this email and consider rotating your admin password.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function buildOtpEmailText({ otp, expiresMinutes }) {
  return [
    "SUKIRAT STUDIO // PORTFOLIO ANALYTICS",
    "",
    `Your one-time verification code is: ${otp}`,
    "",
    `This code expires in ${expiresMinutes} minutes.`,
    "If you did not try to sign in, please ignore this message.",
  ].join("\n");
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendResendEmail({ to, subject, text, html, tag = "Resend" }) {
  const { apiKey, fromEmail, configured } = getResendConfig();
  if (!configured) {
    return {
      ok: false,
      notConfigured: true,
      error: "Email OTP service is not configured.",
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: Array.isArray(to) ? to : [to],
        subject,
        text,
        html,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const safeMsg =
        typeof errData?.message === "string"
          ? errData.message.slice(0, 140)
          : `HTTP ${response.status}`;
      console.error(`[${tag}] Delivery failed (status ${response.status}): ${safeMsg}`);
      return {
        ok: false,
        status: response.status,
        error: "Unable to deliver verification email.",
      };
    }

    return { ok: true };
  } catch (err) {
    const reason = err?.name === "AbortError" ? "Request timed out" : err?.message || "Network error";
    console.error(`[${tag}] Network failure: ${reason}`);
    return {
      ok: false,
      error: "Unable to reach verification email service.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function sendAdminOtpEmail({ toEmail, otp, expiresMinutes = 5 }) {
  return sendResendEmail({
    to: [toEmail],
    subject: "Your Portfolio Analytics Verification Code",
    text: buildOtpEmailText({ otp, expiresMinutes }),
    html: buildOtpEmailHtml({ otp, expiresMinutes }),
    tag: "Resend OTP",
  });
}

async function sendLeadReplyEmail({ toEmail, toName, subject, messageBody }) {
  const safeName = escapeHtml(toName || "there");
  const safeBodyHtml = escapeHtml(messageBody).replace(/\r?\n/g, "<br />");
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head>
<body style="margin:0;padding:0;background-color:#060606;color:#f3ede0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#060606;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#12100e;border:1px solid rgba(212,184,134,0.24);border-radius:16px;">
        <tr><td style="padding:30px 26px;">
          <p style="margin:0 0 14px 0;font-size:11px;letter-spacing:2.2px;text-transform:uppercase;color:#c9a96e;font-weight:600;">Sukirat Singh &middot; Portfolio Reply</p>
          <p style="margin:0 0 14px 0;font-size:14px;color:#f3ede0;">Hi ${safeName},</p>
          <div style="margin:0 0 22px 0;font-size:14px;line-height:1.65;color:#e7dfd0;">${safeBodyHtml}</div>
          <p style="margin:0;font-size:12px;color:#9a9284;">Best regards,<br /><strong style="color:#d6b87c;">Sukirat Singh</strong></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return sendResendEmail({
    to: [toEmail],
    subject: String(subject || "Re: Your Portfolio Enquiry").slice(0, 160),
    text: `Hi ${toName || "there"},\n\n${messageBody}\n\nBest regards,\nSukirat Singh`,
    html,
    tag: "Resend Lead Reply",
  });
}

async function sendAutoThankYouEmail({ toEmail, visitorName, subject }) {
  const safeName = escapeHtml(visitorName || "there");
  const safeSubject = escapeHtml(subject || "your enquiry");
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head>
<body style="margin:0;padding:0;background-color:#060606;color:#f3ede0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#060606;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:500px;background-color:#12100e;border:1px solid rgba(212,184,134,0.24);border-radius:16px;">
        <tr><td style="padding:30px 26px;">
          <p style="margin:0 0 14px 0;font-size:11px;letter-spacing:2.2px;text-transform:uppercase;color:#c9a96e;font-weight:600;">Sukirat Singh &middot; Enquiry Received</p>
          <h1 style="margin:0 0 12px 0;font-family:Georgia,serif;font-size:22px;font-weight:600;color:#f3ede0;">Thank you for reaching out</h1>
          <p style="margin:0 0 16px 0;font-size:14px;line-height:1.65;color:#e7dfd0;">Hi ${safeName}, thank you for contacting me regarding <strong>${safeSubject}</strong>. I have received your message and will reply shortly.</p>
          <p style="margin:0;font-size:12px;color:#9a9284;">Warm regards,<br /><strong style="color:#d6b87c;">Sukirat Singh</strong></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  return sendResendEmail({
    to: [toEmail],
    subject: "Thank you for contacting Sukirat Singh",
    text: `Hi ${visitorName || "there"},\n\nThank you for contacting me regarding "${subject || "your enquiry"}". I have received your message and will reply shortly.\n\nWarm regards,\nSukirat Singh`,
    html,
    tag: "Resend Auto Reply",
  });
}

async function sendWeeklyDigestEmail({ toEmail, stats }) {
  const safeTopSource = escapeHtml(stats.topSource || "Direct");
  const safeTopProject = escapeHtml(stats.topProject || "None yet");
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /></head>
<body style="margin:0;padding:0;background-color:#060606;color:#f3ede0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#060606;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#12100e;border:1px solid rgba(212,184,134,0.24);border-radius:16px;">
        <tr><td style="padding:30px 26px;">
          <p style="margin:0 0 10px 0;font-size:11px;letter-spacing:2.2px;text-transform:uppercase;color:#c9a96e;font-weight:600;">Sukirat Studio &middot; Weekly Digest</p>
          <h1 style="margin:0 0 16px 0;font-family:Georgia,serif;font-size:24px;font-weight:600;color:#f3ede0;">Last 7 Days Summary</h1>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="8" border="0" style="background-color:#080808;border:1px solid rgba(212,184,134,0.18);border-radius:12px;margin-bottom:18px;font-size:13px;">
            <tr><td style="color:#9a9284;">Pageviews</td><td align="right" style="color:#f3ede0;font-weight:600;">${stats.pageviews}</td></tr>
            <tr><td style="color:#9a9284;">Unique Visitors</td><td align="right" style="color:#f3ede0;font-weight:600;">${stats.uniqueVisitors}</td></tr>
            <tr><td style="color:#9a9284;">Top Source</td><td align="right" style="color:#d6b87c;font-weight:600;">${safeTopSource}</td></tr>
            <tr><td style="color:#9a9284;">Top Project</td><td align="right" style="color:#d6b87c;font-weight:600;">${safeTopProject}</td></tr>
            <tr><td style="color:#9a9284;">Project Clicks</td><td align="right" style="color:#f3ede0;font-weight:600;">${stats.projectClicks}</td></tr>
            <tr><td style="color:#9a9284;">WhatsApp Clicks</td><td align="right" style="color:#f3ede0;font-weight:600;">${stats.whatsappClicks}</td></tr>
            <tr><td style="color:#9a9284;">New Contact Leads</td><td align="right" style="color:#6ee7b7;font-weight:600;">${stats.newLeads}</td></tr>
          </table>
          <p style="margin:0;font-size:12px;color:#9a9284;">Automated weekly telemetry digest from your Studio Analytics console.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    "SUKIRAT STUDIO // WEEKLY DIGEST (LAST 7 DAYS)",
    `Pageviews: ${stats.pageviews}`,
    `Unique Visitors: ${stats.uniqueVisitors}`,
    `Top Source: ${stats.topSource || "Direct"}`,
    `Top Project: ${stats.topProject || "None yet"}`,
    `Project Clicks: ${stats.projectClicks}`,
    `WhatsApp Clicks: ${stats.whatsappClicks}`,
    `New Contact Leads: ${stats.newLeads}`,
  ].join("\n");

  return sendResendEmail({
    to: [toEmail],
    subject: "Sukirat Portfolio — Weekly Analytics Digest",
    text,
    html,
    tag: "Resend Digest",
  });
}

module.exports = {
  getResendConfig,
  sendAdminOtpEmail,
  sendLeadReplyEmail,
  sendAutoThankYouEmail,
  sendWeeklyDigestEmail,
};

