/**
 * Normalizes an optional phone / WhatsApp number to clean international digits:
 * - Empty input returns { valid: true, normalized: "" }.
 * - Strips all non-digits and leading zeros.
 * - Auto-prepends "91" when exactly 10 digits are supplied (Indian mobile default).
 * - Accepts 10 to 15 digit international numbers (without +, spaces, dashes, or leading zeros).
 */
function normalizeLeadPhone(raw) {
  const input = typeof raw === "string" ? raw.trim() : "";
  if (!input) {
    return { valid: true, normalized: "" };
  }

  let digits = input.replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10) {
    digits = `91${digits}`;
  }

  if (!/^[1-9]\d{9,14}$/.test(digits)) {
    return {
      valid: false,
      normalized: "",
      error: "Please enter a valid 10 to 15 digit phone / WhatsApp number.",
    };
  }

  return {
    valid: true,
    normalized: digits.slice(0, 20),
  };
}

module.exports = { normalizeLeadPhone };

