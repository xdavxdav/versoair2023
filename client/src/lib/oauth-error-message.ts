const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  invalid_oauth_state:
    "Your sign-in session expired. Please try signing in again.",
  missing_oauth_params:
    "Sign-in did not finish. Please try signing in again.",
  provider_not_enabled: "This sign-in method is not available right now.",
  unknown_provider: "This sign-in method is not available right now.",
  token_exchange_failed:
    "We couldn't complete sign-in with your provider. Please try again.",
  userinfo_failed:
    "We couldn't read your profile from your provider. Please try again.",
  google_email_not_verified:
    "Your Google email address is not verified. Verify it with Google, then try again.",
  email_not_verified:
    "Your email address is not verified with your provider. Verify it, then try again.",
  invalid_google_profile:
    "Your provider did not share an email address. Use another sign-in method.",
  account_link_conflict:
    "This email is already linked to a different sign-in method. Use the one you signed up with.",
  owner_password_totp_required:
    "This account must sign in with its password and authenticator code.",
  oauth_server_error: "Something went wrong on our side. Please try again.",
};

/** Turns an `error` code from the OAuth redirect into text a person can act on. */
export function describeOAuthError(rawError: string): string {
  const code = rawError.trim();
  return OAUTH_ERROR_MESSAGES[code] ?? code.replace(/_/g, " ");
}
