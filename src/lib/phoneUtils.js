/**
 * Phone Number Normalization Utility
 * Complies with Twilio E.164 requirements:
 * - If customer added +1 -> ok (+1XXXXXXXXXX)
 * - If customer entered 10 digits -> automatically prepends +1
 * - If customer entered 11 digits starting with 1 -> prepends +
 * - If customer entered '+' but forgot country code 1 (e.g. +6478795595) -> automatically adds 1 (+16478795595)
 * - Cleans spaces, dashes, parentheses and dots
 */
export function formatPhoneNumber(phone) {
  if (!phone) return '';
  
  // Strip spaces, dashes, parens, dots, etc. Keep only digits and '+'
  let cleaned = String(phone).trim().replace(/[^\d+]/g, '');

  if (cleaned.startsWith('+1')) {
    // Standard Canadian/US E.164: +1 followed by digits
    return '+1' + cleaned.substring(2).replace(/\D/g, '');
  }

  if (cleaned.startsWith('+')) {
    const afterPlus = cleaned.substring(1).replace(/\D/g, '');
    if (afterPlus.startsWith('1')) {
      return '+' + afterPlus;
    }
    // If user typed '+' with a 10-digit North American number (e.g. +6478795595)
    if (afterPlus.length === 10) {
      return '+1' + afterPlus;
    }
    return '+' + afterPlus;
  }

  // No '+' prefix provided
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (digitsOnly.length === 11 && digitsOnly.startsWith('1')) {
    return '+' + digitsOnly;
  }
  if (digitsOnly.length === 10) {
    return '+1' + digitsOnly;
  }

  // Fallback
  if (digitsOnly.length > 0) {
    return digitsOnly.length <= 10 ? `+1${digitsOnly}` : `+${digitsOnly}`;
  }

  return cleaned;
}

