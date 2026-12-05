"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.hasVerifiedEmail = hasVerifiedEmail;
const auth_1 = require("firebase-admin/auth");
async function hasVerifiedEmail(uid) {
    try {
        return (await (0, auth_1.getAuth)().getUser(uid)).emailVerified;
    }
    catch (error) {
        if (error && typeof error === 'object'
            && 'code' in error && error.code === 'auth/user-not-found') {
            return false;
        }
        throw error;
    }
}
