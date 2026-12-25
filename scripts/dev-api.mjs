import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (existsSync('.env')) process.loadEnvFile('.env');

const supabaseUrl = process.env.SUPABASE_URL;
const configureLocalEmail = !process.env.SUPABASE_NOTIFICATION_KEY && !process.env.SMTP_URL;
const configureMarketCache = !process.env.SUPABASE_MARKET_DATA_KEY;
if (supabaseUrl && (configureLocalEmail || configureMarketCache)
    && ['127.0.0.1', 'localhost'].includes(new URL(supabaseUrl).hostname)) {
  try {
    const cli = fileURLToPath(new URL('../node_modules/supabase/dist/supabase.js', import.meta.url));
    const status = JSON.parse(execFileSync(process.execPath, [cli, 'status', '-o', 'json'], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 20000,
    }));
    if (status.API_URL && new URL(status.API_URL).port === new URL(supabaseUrl).port) {
      const secret = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
      if (secret && configureMarketCache) process.env.SUPABASE_MARKET_DATA_KEY = secret;
      if (secret && configureLocalEmail) {
        process.env.SUPABASE_NOTIFICATION_KEY = secret;
        process.env.SMTP_URL = 'smtp://127.0.0.1:55425';
        process.env.REPORT_EMAIL_FROM ??= 'Prudent Monitoring <reports@prudent.example>';
      }
    }
  } catch (error) {
    // The API can still start while local Supabase and SMTP are being brought up.
    console.warn(`Local Supabase credentials for background services were not loaded (${error.code ?? error.status ?? error.name}).`);
  }
}

await import('../apps/api/dist/main.js');
