import Link from "next/link";

export default function DestinationNotFound() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <div className="tw-surface-card rounded-2xl p-8 text-center sm:p-10">
        <span className="inline-flex items-center rounded-full border border-border-warm bg-linen px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-secondary">
          Destination Not Found
        </span>
        <h1 className="mt-4 font-serif text-3xl font-semibold tracking-tight text-ink">
          We could not find that destination
        </h1>
        <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-ink-secondary">
          This destination is not currently in our catalog. Explore our curated
          destinations or plan a custom trip directly.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/destinations"
            className="inline-flex items-center justify-center rounded-xl bg-espresso px-5 py-2.5 text-sm font-semibold text-ivory transition-colors hover:bg-espresso-hover"
          >
            Browse Destinations
          </Link>
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-linen"
          >
            Plan a Trip
          </Link>
        </div>
      </div>
    </main>
  );
}
