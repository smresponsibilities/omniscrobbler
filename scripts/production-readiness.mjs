import { pathToFileURL } from 'node:url';

const providers = ['trakt', 'simkl', 'anilist', 'mal'];
const stores = [
  'CHROME_PUBLISHER_ID',
  'CHROME_EXTENSION_ID',
  'CHROME_CLIENT_ID',
  'CHROME_CLIENT_SECRET',
  'CHROME_REFRESH_TOKEN',
  'AMO_EXTENSION_ID',
  'AMO_JWT_ISSUER',
  'AMO_JWT_SECRET',
];

function configured(value) {
  return typeof value === 'string' && !!value.trim() && value.trim() !== 'REPLACE_ME';
}

export function readiness(clients, env) {
  const registrations = providers.map((name) => {
    const client = clients?.[name];
    const status = !configured(client?.clientId)
      ? 'MISSING_CLIENT_ID'
      : configured(client.clientSecret)
        ? 'EMBEDDED_SECRET'
        : 'CONFIGURED';
    return { name, status };
  });
  const credentials = stores.map((name) => ({ name, configured: configured(env[name]) }));
  const policy = configured(env.RELEASE_POLICY_JSON);
  return {
    schema: 1,
    scope: 'configuration only; not live account, store or physical acceptance',
    ready:
      registrations.every((row) => row.status === 'CONFIGURED') &&
      credentials.every((row) => row.configured) &&
      policy,
    registrations,
    credentials,
    policy,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { appConfig } = await import('../app.config.ts');
  const report = readiness(appConfig.clients, process.env);
  console.log(JSON.stringify(report, null, 2));
  if (process.argv.includes('--require-ready') && !report.ready) process.exitCode = 1;
}
