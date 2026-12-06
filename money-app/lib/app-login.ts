// The iPhone app signs in through Apple's sign-in sheet (ASWebAuthenticationSession),
// which runs on Safari's cookies, not the app's. The PKCE code verifier lives in
// the app, so the code GitHub hands back must be redeemed there, not in the sheet.
// /auth/app-start marks the sheet with this cookie; /auth/callback sees it and
// passes the code back to the app on APP_CALLBACK instead of redeeming it.
export const APP_LOGIN_COOKIE = "app_login";
export const APP_CALLBACK = "moneyapp://auth/callback";
