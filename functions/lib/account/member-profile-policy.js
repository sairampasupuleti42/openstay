"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.screenMemberProfileText = screenMemberProfileText;
const public_text_screening_js_1 = require("../hosting/public-text-screening.js");
const publicTextFields = [
    'displayName',
    'username',
    'bio',
    'country',
    'city',
    'languages',
    'interests',
];
function screenMemberProfileText(profile) {
    let uncertain = false;
    for (const field of publicTextFields) {
        const value = profile[field];
        const values = typeof value === 'string'
            ? [value]
            : Array.isArray(value) ? value : [];
        for (const text of values) {
            if (typeof text !== 'string')
                continue;
            const result = (0, public_text_screening_js_1.screenPublicText)(text);
            if (result === 'clear-sensitive-information')
                return result;
            if (result === 'uncertain-match')
                uncertain = true;
        }
    }
    return uncertain ? 'uncertain-match' : 'safe';
}
