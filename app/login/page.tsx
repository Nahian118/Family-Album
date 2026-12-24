import Emblem from "../Emblem";
import { LockKeyhole, Heart } from "lucide-react";
const messages = {
  private:
    "This album is private to invited family members. Ask a family admin to add your email.",
  config: "Google sign-in needs to be configured by the album owner.",
  auth: "Sign-in could not be completed. Please try again.",
};
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: keyof typeof messages }>;
}) {
  const { error } = await searchParams;
  return (
    <main className="cover">
      <section className="flex items-center justify-center text-center px-6 py-10">
        <div className="welcome">
          <Emblem />
          <h1>
            Our Family
            <br />
            <i>Album</i>
          </h1>
          <div className="divider">
            <Heart size={15} fill="currentColor" strokeWidth={1} />
          </div>
          <p>
            A private place to keep and share
            <br />
            our favorite memories.
          </p>
          <a className="google" href="/auth/google">
            <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden>
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.75 3.27-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.05-3.71 1.05-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0012 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.1a6.6 6.6 0 010-4.2V7.06H2.15a11 11 0 000 9.88z"
              />
              <path
                fill="#EA4335"
                d="M12 5.37c1.62 0 3.07.56 4.21 1.65l3.15-3.15A10.6 10.6 0 0012 1a11 11 0 00-9.85 6.06L5.84 9.9A6.5 6.5 0 0112 5.37z"
              />
            </svg>
            Continue with Google
          </a>
          <small className="flex gap-2 items-center justify-center">
            <LockKeyhole size={14} />
            Invited family members only
          </small>
          <nav className="flex justify-center gap-4 text-sm mt-5 text-[#8a432c]">
            <a href="/about">About</a>
            <a href="/privacy">Privacy policy</a>
            <a href="/terms">Terms</a>
          </nav>
          {error && Object.hasOwn(messages, error) && (
            <div role="alert">{messages[error]}</div>
          )}
        </div>
      </section>
      <div className="art" aria-hidden />
    </main>
  );
}
