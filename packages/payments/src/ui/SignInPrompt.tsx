import { useEffect } from "react";
import { WEB_URL } from "./api";

// The web site's login, told to send them back to this exact page (product, promo code and all)
// once they've logged in or signed up.
function loginUrl(): string {
  return `${WEB_URL}/login?returnTo=${encodeURIComponent(window.location.href)}`;
}

/**
 * Shown in place of a page that needs an account. With `redirect`, goes to the login page straight
 * away (the purchase journey); the card stays as the fallback while the browser navigates.
 */
export function SignInPrompt({ what, redirect = false }: { what: string; redirect?: boolean }) {
  useEffect(() => {
    if (redirect) window.location.replace(loginUrl());
  }, [redirect]);

  return (
    <section className="pay--card">
      <h1 className="pay--title">Please log in</h1>
      <p className="pay--muted">You need to be logged in to {what}.</p>
      <a className="btn btn--fill btn--primary btn--md" href={loginUrl()}>Log in</a>
    </section>
  );
}
