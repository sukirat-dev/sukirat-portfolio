function isPlaceholder(value) {
  return !value || /^your_/i.test(value) || value.includes("<");
}

function getTelegramConfigStatus() {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || "").trim();

  const missing = [];
  if (isPlaceholder(botToken) || !/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken)) {
    missing.push("TELEGRAM_BOT_TOKEN");
  }
  if (isPlaceholder(chatId) || !/^-?\d+$/.test(chatId)) {
    missing.push("TELEGRAM_CHAT_ID");
  }

  return {
    configured: missing.length === 0,
    missing,
    botToken,
    chatId,
  };
}

/**
 * Sends a portfolio enquiry notification via the official Telegram Bot API.
 * Never throws; always returns a structured { ok, status, requestId, error } result.
 */
async function sendContactTelegramNotification({ name, email, phone, subject, message }) {
  const cfg = getTelegramConfigStatus();
  if (!cfg.configured) {
    return {
      ok: false,
      status: "skipped",
      requestId: null,
      error: `Missing or invalid Telegram configuration: ${cfg.missing.join(", ")}`,
    };
  }

  const lines = [
    "New Portfolio Enquiry",
    "",
    `Name: ${name}`,
    `Email: ${email}`,
  ];
  if (phone) {
    lines.push(`Phone / WhatsApp: +${phone}`);
  }
  lines.push(`Subject: ${subject}`, `Message: ${message}`);
  const text = lines.join("\n");

  const endpoint = `https://api.telegram.org/bot${cfg.botToken}/sendMessage`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        chat_id: cfg.chatId,
        text,
      }),
      signal: AbortSignal.timeout(10000),
    });

    const data = await response.json().catch(() => ({}));

    if (response.ok && data?.ok) {
      return {
        ok: true,
        status: "sent",
        requestId: data?.result?.message_id ? String(data.result.message_id) : null,
        error: null,
      };
    }

    return {
      ok: false,
      status: "failed",
      requestId: null,
      error: data?.description || `Telegram API returned HTTP ${response.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: "failed",
      requestId: null,
      error: err?.message || "Network error while contacting Telegram Bot API",
    };
  }
}

module.exports = {
  getTelegramConfigStatus,
  sendContactTelegramNotification,
};

