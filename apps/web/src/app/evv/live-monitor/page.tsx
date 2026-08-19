'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import type { LiveVisitStatus } from '@alora/shared';
import { request } from '@/lib/api-client';
import { useLiveSocket } from '@/hooks/use-live-socket';

/**
 * Live visit monitor.
 *
 * The board is ordered by what needs a human first: no-shows, then late
 * arrivals, then visits in progress, then what is still upcoming. A supervisor
 * reads this top-down during a shift, so anything requiring action has to be
 * above the fold without scrolling.
 */
export default function LiveMonitorPage() {
  const { data, refetch, isLoading, error } = useQuery({
    queryKey: ['evv', 'live'],
    queryFn: () => request<LiveVisitStatus[]>('get', '/evv/live'),
    // A slow poll backs up the socket: if the connection drops silently the
    // board still refreshes rather than quietly going stale.
    refetchInterval: 60_000,
  });

  const { connected, lastEvent } = useLiveSocket();

  useEffect(() => {
    // Any push from the server invalidates the board.
    if (lastEvent) void refetch();
  }, [lastEvent, refetch]);

  const grouped = useMemo(() => groupByUrgency(data ?? []), [data]);

  if (isLoading) return <BoardSkeleton />;
  if (error) {
    return (
      <div className="p-6">
        <p className="text-status-critical">
          Could not load the visit board. It will retry automatically.
        </p>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Live visit monitor</h1>
          <p className="text-sm text-status-muted">
            {data?.length ?? 0} visits scheduled today
          </p>
        </div>
        <ConnectionBadge connected={connected} />
      </header>

      <Section
        title="No-show"
        tone="critical"
        description="No clock-in recorded well past the scheduled start."
        visits={grouped.noShow}
      />
      <Section
        title="Running late"
        tone="warning"
        description="Scheduled to have started but not yet clocked in."
        visits={grouped.late}
      />
      <Section
        title="Overdue clock-out"
        tone="warning"
        description="Clocked in but still open well past the scheduled end."
        visits={grouped.overdue}
      />
      <Section title="In progress" tone="ok" visits={grouped.inProgress} />
      <Section title="Upcoming" tone="muted" visits={grouped.upcoming} />
      <Section title="Completed" tone="muted" visits={grouped.completed} collapsed />
    </div>
  );
}

function groupByUrgency(visits: LiveVisitStatus[]) {
  return {
    noShow: visits.filter((v) => v.state === 'no_show'),
    late: visits.filter((v) => v.state === 'late'),
    overdue: visits.filter((v) => v.state === 'overdue_clock_out'),
    inProgress: visits.filter((v) => v.state === 'in_progress'),
    upcoming: visits.filter((v) => v.state === 'upcoming'),
    completed: visits.filter((v) => v.state === 'completed'),
  };
}

const TONE_CLASSES = {
  critical: 'border-status-critical/40 bg-status-critical/5',
  warning: 'border-status-warning/40 bg-status-warning/5',
  ok: 'border-status-ok/40 bg-status-ok/5',
  muted: 'border-slate-200 dark:border-slate-700',
} as const;

function Section({
  title,
  tone,
  description,
  visits,
  collapsed = false,
}: {
  title: string;
  tone: keyof typeof TONE_CLASSES;
  description?: string;
  visits: LiveVisitStatus[];
  collapsed?: boolean;
}) {
  // Empty urgent sections are hidden rather than shown as "0" - a board full
  // of empty red headers trains people to stop reading them.
  if (visits.length === 0) return null;

  return (
    <section>
      <div className="mb-2 flex items-baseline gap-3">
        <h2 className="text-lg font-medium">
          {title}
          <span className="ml-2 text-sm text-status-muted">{visits.length}</span>
        </h2>
        {description && <p className="text-sm text-status-muted">{description}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(collapsed ? visits.slice(0, 6) : visits).map((visit) => (
          <VisitCard key={visit.visitId} visit={visit} tone={tone} />
        ))}
      </div>
    </section>
  );
}

function VisitCard({ visit, tone }: { visit: LiveVisitStatus; tone: keyof typeof TONE_CLASSES }) {
  return (
    <article className={`rounded-lg border p-4 ${TONE_CLASSES[tone]}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium">{visit.patientName}</p>
          <p className="text-sm text-status-muted">{visit.staffName ?? 'Unassigned'}</p>
        </div>
        {visit.minutesLate !== undefined && (
          <span className="whitespace-nowrap rounded bg-status-critical/10 px-2 py-1 text-xs font-medium text-status-critical">
            {visit.minutesLate} min late
          </span>
        )}
      </div>

      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-status-muted">Scheduled</dt>
          <dd className="font-mono">
            {formatTime(visit.scheduledStart)} - {formatTime(visit.scheduledEnd)}
          </dd>
        </div>
        {visit.actualStart && (
          <div className="flex justify-between">
            <dt className="text-status-muted">Clocked in</dt>
            <dd className="font-mono">{formatTime(visit.actualStart)}</dd>
          </div>
        )}
        {visit.withinGeofence === false && (
          <div className="flex justify-between">
            <dt className="text-status-muted">Location</dt>
            {/* Flagged, not accusatory: a bad GPS fix looks identical to a
                caregiver clocking in from the wrong place. */}
            <dd className="text-status-warning">Outside geo-fence</dd>
          </div>
        )}
      </dl>
    </article>
  );
}

function ConnectionBadge({ connected }: { connected: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm ${
        connected ? 'bg-status-ok/10 text-status-ok' : 'bg-status-warning/10 text-status-warning'
      }`}
    >
      <span
        className={`h-2 w-2 rounded-full ${connected ? 'bg-status-ok' : 'bg-status-warning'}`}
      />
      {connected ? 'Live' : 'Reconnecting'}
    </span>
  );
}

function BoardSkeleton() {
  return (
    <div className="space-y-3 p-6">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
      ))}
    </div>
  );
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
