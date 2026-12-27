import { GoogleAuth, Impersonated } from 'google-auth-library';

const scopes = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/spreadsheets'
];

export async function createGoogleAuth(): Promise<GoogleAuth> {
  const principal = process.env.LOCAL_IMPERSONATE_SERVICE_ACCOUNT;
  if (!principal) return new GoogleAuth({ scopes });

  const source = await new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/cloud-platform']
  }).getClient();
  const impersonated = new Impersonated({
    sourceClient: source,
    targetPrincipal: principal,
    targetScopes: scopes,
    delegates: [],
    lifetime: 3600
  });
  return new GoogleAuth({ authClient: impersonated, scopes });
}
