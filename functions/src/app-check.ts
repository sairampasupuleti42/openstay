export const enforceAppCheck =
  process.env['FUNCTIONS_EMULATOR'] !== 'true' &&
  process.env['ENABLE_APP_CHECK'] === 'true';
