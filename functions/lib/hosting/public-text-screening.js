"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.publicTextScreeningMessage = publicTextScreeningMessage;
exports.screenPublicText = screenPublicText;
exports.isSafePublicText = isSafePublicText;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/i;
const PHONE_CANDIDATE_PATTERN = /\+?\d[\d ()./-]*\d/g;
const PHONE_CONTEXT_PATTERN = /\b(?:call|phone|text|whatsapp|contact|reach|message|telephone|tel)\b[^0-9]{0,24}$/iu;
const DATE_PATTERN = '(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4})';
const DATE_OR_YEAR_RANGE_PATTERN = new RegExp(`^(?:${DATE_PATTERN}(?:\\s*-\\s*${DATE_PATTERN})?|(?:19|20)\\d{2}\\s*-\\s*(?:19|20)\\d{2})$`);
const DECIMAL_DIGIT_ZERO_CODE_POINTS = [
    0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66,
    0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040,
    0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0,
    0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0,
    0xff10, 0x104a0, 0x10d30, 0x10d40, 0x11066, 0x110f0, 0x11136, 0x111d0,
    0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0, 0x11730, 0x118e0, 0x11950,
    0x11c50, 0x11d50, 0x11da0, 0x11f50, 0x16a60, 0x16ac0, 0x16b50, 0x1d7ce,
    0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e4f0, 0x1e5f1,
    0x1e950, 0x1fbf0,
];
const HOUSE_NUMBER_PATTERN = '\\d{1,6}[A-Z]?(?:[-/]\\d{1,6}[A-Z]?)?';
const STREET_TYPES = [
    'street', 'st', 'road', 'rd', 'avenue', 'ave', 'drive', 'dr', 'lane', 'ln',
    'boulevard', 'blvd', 'court', 'ct', 'place', 'pl', 'highway', 'hwy', 'terrace',
    'ter', 'close', 'crescent', 'cres', 'rue', 'chemin', 'route', 'calle', 'camino',
    'carretera', 'paseo', 'plaza', 'rua', 'estrada', 'travessa', 'alameda', 'via',
    'viale', 'piazza', 'corso', 'strada', 'straße', 'strasse', 'weg', 'platz', 'allee',
    'allée', 'gasse', 'straat', 'laan', 'plein', 'gata', 'gatan', 'väg', 'vei', 'gate',
    'ulica', 'prospekt', 'jalan',
];
const STREET_TYPE_PATTERN = `(?:${STREET_TYPES.join('|')})`;
const STREET_NAME_PATTERN = '[\\p{L}\\p{N}][\\p{L}\\p{N}.\'’/-]*';
const PREFIX_STREET_ADDRESS_PATTERN = new RegExp(`\\b${HOUSE_NUMBER_PATTERN}\\s*,?\\s+(?:(?:bis|ter)\\s+)?${STREET_TYPE_PATTERN}\\s+(?:${STREET_NAME_PATTERN}\\s*){1,6}`, 'iu');
const SUFFIX_STREET_ADDRESS_PATTERN = new RegExp(`\\b${HOUSE_NUMBER_PATTERN}(?:\\s*,\\s*|\\s+)(?:${STREET_NAME_PATTERN}\\s+){1,3}${STREET_TYPE_PATTERN}\\b`, 'iu');
const UNIT_NUMBER_PATTERN = `\\b(?:house|door|flat|apt|apartment|plot|h|d)\\.?\\s*`
    + `(?:(?:no\\.?|number|#)\\s*)?(?:[A-Z]\\s*[-/]\\s*)?${HOUSE_NUMBER_PATTERN}`;
const UNIT_LOCALITY_ADDRESS_PATTERN = new RegExp(`${UNIT_NUMBER_PATTERN}\\s*,\\s*`
    + `[\\p{L}][\\p{L}.'’ -]*\\s*,\\s*[\\p{L}][\\p{L}.'’ -]*`, 'iu');
const UNIT_FLOOR_STREET_ADDRESS_PATTERN = new RegExp(`${UNIT_NUMBER_PATTERN}\\s*,\\s*\\d+(?:st|nd|rd|th)?\\s*(?:floor|fl)\\.?\\s*,\\s*`
    + `(?:${STREET_NAME_PATTERN}\\s+){1,3}${STREET_TYPE_PATTERN}\\b`, 'iu');
const INDIAN_NUMBERED_ROAD_ADDRESS_PATTERN = new RegExp(`\\b(?:no\\.?\\s*)?${HOUSE_NUMBER_PATTERN}\\s*,\\s*`
    + `\\d+(?:st|nd|rd|th)?\\s+(?:main|cross)(?:\\s+(?:road|rd|street|st))?\\s*,\\s*`
    + `[\\p{L}][\\p{L}.'’ -]*\\s*,\\s*[\\p{L}][\\p{L}.'’ -]*`, 'iu');
const COORDINATES_PATTERN = /\b-?\d{1,2}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}\b/;
function publicTextScreeningMessage(result) {
    if (result === 'clear-sensitive-information') {
        return 'Remove contact details, exact addresses, or coordinates before submitting. Screening helps reduce exposure risk but cannot guarantee privacy.';
    }
    return 'This text may contain contact or exact-location information. Review it and remove anything private, then resubmit. Screening helps reduce exposure risk but cannot guarantee privacy.';
}
function screenPublicText(value) {
    const normalized = normalizeDecimalDigits(value.normalize('NFKC').replace(/\p{Cf}/gu, ''));
    if (EMAIL_PATTERN.test(normalized)
        || URL_PATTERN.test(normalized)
        || COORDINATES_PATTERN.test(normalized)
        || PREFIX_STREET_ADDRESS_PATTERN.test(normalized)
        || SUFFIX_STREET_ADDRESS_PATTERN.test(normalized)
        || UNIT_LOCALITY_ADDRESS_PATTERN.test(normalized)
        || UNIT_FLOOR_STREET_ADDRESS_PATTERN.test(normalized)
        || INDIAN_NUMBERED_ROAD_ADDRESS_PATTERN.test(normalized)) {
        return 'clear-sensitive-information';
    }
    const phone = phoneMatch(normalized);
    if (phone === 'clear')
        return 'clear-sensitive-information';
    if (phone === 'uncertain')
        return 'uncertain-match';
    return 'safe';
}
function isSafePublicText(value) {
    return screenPublicText(value) === 'safe';
}
function normalizeDecimalDigits(value) {
    return value.replace(/\p{Decimal_Number}/gu, (digit) => {
        const codePoint = digit.codePointAt(0);
        for (const zeroCodePoint of DECIMAL_DIGIT_ZERO_CODE_POINTS) {
            if (codePoint >= zeroCodePoint && codePoint <= zeroCodePoint + 9) {
                return String(codePoint - zeroCodePoint);
            }
        }
        return digit;
    });
}
function phoneMatch(value) {
    let uncertain = false;
    for (const match of value.matchAll(PHONE_CANDIDATE_PATTERN)) {
        const candidate = match[0];
        const digits = candidate.replace(/\D/g, '').length;
        if (digits < 7 || DATE_OR_YEAR_RANGE_PATTERN.test(candidate))
            continue;
        const prefix = value.slice(Math.max(0, match.index - 32), match.index);
        if ((candidate.startsWith('+') && digits >= 8) || PHONE_CONTEXT_PATTERN.test(prefix)) {
            return 'clear';
        }
        uncertain = true;
    }
    return uncertain ? 'uncertain' : 'none';
}
