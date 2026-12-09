"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.enforceAppCheck = void 0;
exports.enforceAppCheck = process.env['FUNCTIONS_EMULATOR'] !== 'true' &&
    process.env['DISABLE_APP_CHECK'] !== 'true';
