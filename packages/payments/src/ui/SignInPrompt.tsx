import { WEB_URL } from "./api";

/** Shown in place of a page that needs an account. */
export function SignInPrompt({ what }: { what: string }) {
  return (
    <section className="pay--card">
      <h1 className="pay--title">Please log in</h1>
      <p className="pay--muted">You need to be logged in to {what}.</p>
      <a className="btn btn--fill btn--primary btn--md" href={`${WEB_URL}/login`}>Log in</a>
    </section>
  );
}
