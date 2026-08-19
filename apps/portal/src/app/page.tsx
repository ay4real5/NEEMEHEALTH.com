import Link from 'next/link';

/**
 * Portal landing.
 *
 * Written for patients and family members, who are often elderly, often
 * reading on a phone, and rarely familiar with the vocabulary an agency uses
 * internally. So: plain language, large targets, and no clinical jargon.
 */
export default function PortalHome() {
  return (
    <main className="mx-auto max-w-2xl p-6">
      <h1 className="text-3xl font-semibold">Your care</h1>
      <p className="mt-2 text-slate-600 dark:text-slate-300">
        See who is visiting, when they are coming, and what your care plan says.
      </p>

      <nav className="mt-8 grid gap-4">
        <PortalLink
          href="/visits"
          title="Visits"
          description="Who is coming, and when"
        />
        <PortalLink
          href="/care-plan"
          title="Care plan"
          description="The goals your care team is working towards"
        />
        <PortalLink
          href="/documents"
          title="Documents"
          description="Forms and letters your agency has shared with you"
        />
        <PortalLink
          href="/messages"
          title="Messages"
          description="Contact your care team securely"
        />
      </nav>
    </main>
  );
}

function PortalLink({
  href,
  title,
  description,
}: {
  href: string;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      // Generous target size: this is used on a phone, often one-handed,
      // sometimes by someone with limited dexterity.
      className="block rounded-lg border border-slate-300 p-5 text-lg transition hover:border-slate-400 dark:border-slate-600"
    >
      <span className="font-medium">{title}</span>
      <span className="mt-1 block text-base text-slate-600 dark:text-slate-400">
        {description}
      </span>
    </Link>
  );
}
