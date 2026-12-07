import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function validateServiceAccount(json) {
  let account;
  try {
    account = JSON.parse(json);
  } catch {
    throw new Error('Firebase service account secret is missing or invalid JSON.');
  }
  if (!account || account.type !== 'service_account' || account.project_id !== 'open-stay' ||
      typeof account.client_email !== 'string' || !account.client_email.endsWith('@open-stay.iam.gserviceaccount.com') ||
      typeof account.private_key !== 'string' || !account.private_key.trim()) {
    throw new Error('Firebase service account secret must be a service account for the deployment project.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    validateServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
