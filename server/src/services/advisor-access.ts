// The Advisor sends an account's figures to Google Gemini, and on a free key
// Google may use and read them. So a deployed server answers only the accounts
// named in ADVISOR_EMAILS (comma-separated). With none named it answers nobody
// in production and everybody in development.
export function canUseAdvisor(email: string | undefined): boolean {
  const allowed = (process.env.ADVISOR_EMAILS ?? '')
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length === 0) return process.env.NODE_ENV !== 'production';
  return !!email && allowed.includes(email.trim().toLowerCase());
}
