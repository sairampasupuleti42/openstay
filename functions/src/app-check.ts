export const enforceAppCheck =
  process.env['FUNCTIONS_EMULATOR'] !== 'true' &&
  process.env['DISABLE_APP_CHECK'] !== 'true';
