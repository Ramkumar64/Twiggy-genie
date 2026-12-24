export const instant = false;

import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { signIn, signUp } from "./actions";

const messages: Record<string, string> = {
  "check-email": "Account created. Check your email and confirm your address before signing in.",
  "invalid-name": "Enter a name between 2 and 80 characters.",
  "invalid-email": "Enter a valid email address.",
  "invalid-password": "Password must be between 8 and 72 characters.",
  "invalid-credentials": "Email or password is incorrect.",
  "account-exists": "An account with this email may already exist. Try signing in.",
  "signup-failed": "Signup failed. Please try again.",
  configuration: "Authentication configuration is incomplete.",
  confirmation: "Email confirmation failed or the link has expired. Please sign up again.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; error?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();

  if (!userError && user) redirect("/dashboard");

  const params = await searchParams;
  const notice = params.message ? messages[params.message] : undefined;
  const error = params.error ? messages[params.error] : undefined;

  return (
    <main className="auth-shell">
      <header className="brand-header">
        <Link href="/" className="brand">
          <span className="brand-mark">T</span>
          <span>Twiggy <strong>Genie</strong></span>
        </Link>
        <span className="header-caption">Your AI food companion</span>
      </header>

      <section className="auth-hero">
        <div className="hero-copy">
          <span className="eyebrow">YOUR FOOD. YOUR RULES.</span>
          <h1>Cravings, meet<br /><span>your Genie.</span></h1>
          <p>
            Discover food that fits your taste, dietary preferences
            and budget. Your next favourite meal is a conversation away.
          </p>
          <div className="hero-points">
            <span>✳ Personalised food discovery</span>
            <span>✳ Dietary preferences respected</span>
            <span>✳ Your orders, under your control</span>
          </div>
        </div>

        <div className="auth-panel">
          <div className="panel-heading">
            <span className="eyebrow">GET STARTED</span>
            <h2>Welcome to Twiggy Genie</h2>
            <p>Create an account or sign in to continue.</p>
          </div>

          {notice && <p className="notice success" role="status">{notice}</p>}
          {error && <p className="notice error" role="alert">{error}</p>}

          <form action={signIn} className="auth-form">
            <h3>Sign in</h3>
            <label htmlFor="login-email">Email address</label>
            <input
              id="login-email"
              name="email"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              maxLength={254}
              required
            />
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              name="password"
              type="password"
              placeholder="Your password"
              autoComplete="current-password"
              required
            />
            <button className="primary-button" type="submit">Sign in</button>
          </form>

          <div className="form-divider"><span>NEW HERE?</span></div>

          <form action={signUp} className="auth-form">
            <h3>Create your account</h3>
            <label htmlFor="signup-name">Your name</label>
            <input
              id="signup-name"
              name="display_name"
              type="text"
              placeholder="How should we call you?"
              autoComplete="name"
              minLength={2}
              maxLength={80}
              required
            />
            <label htmlFor="signup-email">Email address</label>
            <input
              id="signup-email"
              name="email"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              maxLength={254}
              required
            />
            <label htmlFor="signup-password">Create password</label>
            <input
              id="signup-password"
              name="password"
              type="password"
              placeholder="At least 8 characters"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
            />
            <button className="secondary-button" type="submit">
              Create account
            </button>
          </form>

          <p className="privacy-note">
            Your account and food preferences are private to you.
          </p>
        </div>
      </section>

      <footer className="site-footer">
        <span>© 2026 Twiggy Genie</span>
        <span>Good food. Smarter choices.</span>
      </footer>
    </main>
  );
}



