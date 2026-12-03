"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TARGET_FIRESTORE_DATABASE_ID = void 0;
exports.getTargetFirestoreDatabaseId = getTargetFirestoreDatabaseId;
exports.getTargetFirestore = getTargetFirestore;
const firestore_1 = require("firebase-admin/firestore");
exports.TARGET_FIRESTORE_DATABASE_ID = 'ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8';
function getTargetFirestoreDatabaseId() {
    const configured = process.env['FIRESTORE_DATABASE_ID']?.trim();
    if (configured)
        return configured;
    if (process.env['FIRESTORE_EMULATOR_HOST'])
        return '(default)';
    return exports.TARGET_FIRESTORE_DATABASE_ID;
}
function getTargetFirestore() {
    const databaseId = getTargetFirestoreDatabaseId();
    return databaseId === '(default)' ? (0, firestore_1.getFirestore)() : (0, firestore_1.getFirestore)(databaseId);
}
