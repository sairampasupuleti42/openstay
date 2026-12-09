"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.enforceAppCheck = void 0;
exports.enforceAppCheck = process.env['FUNCTIONS_EMULATOR'] !== 'true' &&
    process.env['ENABLE_APP_CHECK'] === 'true';
