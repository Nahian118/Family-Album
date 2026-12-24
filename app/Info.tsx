import Emblem from "./Emblem";
export default function Info({ children }: { children: React.ReactNode }) {
  return (
    <main className="info mx-auto max-w-3xl px-6 py-12">
      <nav className="flex flex-wrap gap-5 items-center mb-12">
        <a className="mr-auto" href="/about">
          <Emblem />
          Album Memories
        </a>
        <a href="/login">Sign in</a>
      </nav>
      {children}
      <footer className="border-t border-stone-300 mt-12 pt-6 space-y-4">
        <p>
          For help, privacy requests or removal of a photo, contact{" "}
          <a href="mailto:alamnahian@gmail.com">alamnahian@gmail.com</a>. Please
          leave out passwords, private links and photos.
        </p>
        <nav className="flex flex-wrap gap-5">
          <a href="/about">About</a>
          <a href="/privacy">Privacy policy</a>
          <a href="/terms">Terms</a>
        </nav>
      </footer>
    </main>
  );
}
