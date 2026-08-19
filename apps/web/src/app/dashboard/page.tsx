'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import type { DashboardMetrics } from '@alora/shared';
import { request } from '@/lib/api-client';

/**
 * Agency dashboard.
 *
 * Organised around the question "what needs me today", not around what is
 * easiest to count. Operational tiles come first because they are time-bound;
 * financial tiles sit below because they are worked on a weekly rhythm.
 */
export default function DashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['reports', 'dashboard'],
    queryFn: () => request<DashboardMetrics>('get', '/reports/dashboard'),
    refetchInterval: 120_000,
  });

  if (isLoading || !data) return <DashboardSkeleton />;

  return (
    <div className="space-y-8 p-6">
      <h1 className="text-2xl font-semibold">Today</h1>

      <TileGroup title="Visits">
        <Tile label="Scheduled" value={data.visitsToday} href="/scheduling" />
        <Tile label="Completed" value={data.visitsCompletedToday} tone="ok" />
        <Tile label="In progress" value={data.visitsInProgress} href="/evv/live-monitor" />
        <Tile
          label="Missed"
          value={data.missedVisitsToday}
          tone={data.missedVisitsToday > 0 ? 'critical' : 'muted'}
          href="/evv/live-monitor"
        />
      </TileGroup>

      <TileGroup title="Staffing">
        <Tile
          label="Open shifts"
          value={data.openShifts}
          tone={data.openShifts > 0 ? 'warning' : 'muted'}
          href="/scheduling/open-shifts"
        />
        <Tile
          label="Unassigned, next 7 days"
          value={data.unassignedVisitsNext7Days}
          tone={data.unassignedVisitsNext7Days > 0 ? 'warning' : 'muted'}
          href="/scheduling"
        />
        <Tile
          label="Credentials expiring in 30 days"
          value={data.credentialsExpiringIn30Days}
          tone={data.credentialsExpiringIn30Days > 0 ? 'warning' : 'muted'}
          href="/compliance"
        />
      </TileGroup>

      <TileGroup title="Compliance">
        <Tile
          label="EVV capture rate"
          value={`${data.evvCompliancePercentage}%`}
          // Most state mandates expect capture in the high nineties; below 95
          // is a finding waiting to happen.
          tone={data.evvCompliancePercentage >= 95 ? 'ok' : 'critical'}
          href="/evv/history"
        />
        <Tile
          label="Authorizations expiring in 30 days"
          value={data.authorizationsExpiringIn30Days}
          tone={data.authorizationsExpiringIn30Days > 0 ? 'warning' : 'muted'}
        />
        <Tile
          label="Documents awaiting signature"
          value={data.documentsPendingSignature}
          tone={data.documentsPendingSignature > 0 ? 'warning' : 'muted'}
          href="/documents"
        />
      </TileGroup>

      <TileGroup title="Revenue">
        <Tile label="Claims ready to submit" value={data.claimsPendingSubmission} href="/billing/claims" />
        <Tile
          label="Denied in last 30 days"
          value={data.claimsDenied30Days}
          tone={data.claimsDenied30Days > 0 ? 'critical' : 'muted'}
          href="/billing/claims"
        />
        <Tile label="Accounts receivable" value={currency(data.arTotal)} href="/reports/ar-aging" />
        <Tile
          label="AR over 90 days"
          value={currency(data.arOver90)}
          // Past ninety days, collection probability drops sharply.
          tone={data.arOver90 > 0 ? 'warning' : 'muted'}
          href="/reports/ar-aging"
        />
      </TileGroup>

      <TileGroup title="Census">
        <Tile label="Active patients" value={data.activePatients} href="/patients" />
        <Tile label="Admissions this month" value={data.admissionsThisMonth} tone="ok" />
        <Tile label="Discharges this month" value={data.dischargesThisMonth} />
      </TileGroup>
    </div>
  );
}

const TONES = {
  ok: 'text-status-ok',
  warning: 'text-status-warning',
  critical: 'text-status-critical',
  muted: 'text-status-muted',
  default: '',
} as const;

function TileGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-status-muted">
        {title}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
    </section>
  );
}

function Tile({
  label,
  value,
  tone = 'default',
  href,
}: {
  label: string;
  value: number | string;
  tone?: keyof typeof TONES;
  href?: string;
}) {
  const content = (
    <div className="rounded-lg border border-slate-200 p-4 transition hover:border-slate-300 dark:border-slate-700 dark:hover:border-slate-600">
      <p className="text-sm text-status-muted">{label}</p>
      <p className={`mt-1 text-3xl font-semibold tabular-nums ${TONES[tone]}`}>{value}</p>
    </div>
  );

  return href ? <Link href={href}>{content}</Link> : content;
}

function DashboardSkeleton() {
  return (
    <div className="grid gap-3 p-6 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
      ))}
    </div>
  );
}

function currency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
}
