import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Award,
  FileCheck2,
  FolderKanban,
  GraduationCap,
  ScanLine,
  Users,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import {
  RadialWheelMenuCard,
  type DashboardNavTab,
} from './RadialWheelMenuCard';
import type { DashboardMetrics } from '../types/crm';

interface DashboardPageProps {
  onNavigate: (tab: DashboardNavTab) => void;
}

const STATUS_COLORS: Record<string, string> = {
  Draft: '#64748B',
  Applied: '#1E40AF',
  Offer: '#C9A24B',
  Rejected: '#B91C1C',
};

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { apiFetch } = useAuth();
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<DashboardMetrics>('/api/dashboard')
      .then((data) => {
        if (active) {
          setMetrics(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-xl border border-[#0B1F3A]/10 bg-white/70 dark:border-white/10 dark:bg-[#0E223D]/70"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-72 animate-pulse rounded-xl border border-[#0B1F3A]/10 bg-white/70 dark:border-white/10 dark:bg-[#0E223D]/70"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error || !metrics) {
    return (
      <div className="rounded-xl border border-red-300 bg-red-50 p-6 text-sm text-red-900 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-200">
        {error || 'Dashboard metrics unavailable.'}
      </div>
    );
  }

  const kpis = [
    {
      label: 'Total Students',
      value: metrics.totals.students,
      icon: Users,
      accent: 'text-[#0B1F3A] dark:text-[#FAF7F0]',
    },
    {
      label: 'University Applications',
      value: metrics.totals.applications,
      icon: GraduationCap,
      accent: 'text-[#1E40AF] dark:text-blue-300',
    },
    {
      label: 'Admission Offers',
      value: metrics.totals.offers,
      icon: Award,
      accent: 'text-[#9A7422] dark:text-[#D4AF5A]',
    },
    {
      label: 'Documents Archived',
      value: metrics.totals.documents,
      icon: FileCheck2,
      accent: 'text-emerald-700 dark:text-emerald-300',
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28 }}
      className="space-y-6"
    >
      {/* Hero Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[#C9A24B]/30 bg-[#0B1F3A] p-6 text-[#FAF7F0] shadow-sm md:flex-row md:items-center">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#C9A24B]">
            Executive Admissions Overview
          </p>
          <h1 className="font-serif-display mt-1 text-2xl font-bold tracking-tight md:text-3xl">
            Student Application Portfolio &amp; Intake Pulse
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#CBD5E1]">
            Monitor scanned applicant portfolios, China university submissions, and daily document throughput in one executive workspace.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onNavigate('scan')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#C9A24B] px-4 py-2.5 text-sm font-semibold text-[#0B1F3A] shadow transition hover:bg-[#d8b460]"
          >
            <ScanLine className="h-4 w-4" />
            Scan Documents
          </button>
          <button
            type="button"
            onClick={() => onNavigate('students')}
            className="inline-flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/20"
          >
            <FolderKanban className="h-4 w-4" />
            View Portfolios
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((item, idx) => {
          const Icon = item.icon;
          return (
            <motion.div
              key={item.label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: idx * 0.05 }}
              className="rounded-xl border border-[#0B1F3A]/10 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0E223D]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#526075] dark:text-[#9CB0C9]">
                  {item.label}
                </span>
                <span className="rounded-lg bg-[#FAF7F0] p-2 text-[#C9A24B] dark:bg-[#071324]">
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <p className={`font-mono-tabular mt-3 text-3xl font-semibold ${item.accent}`}>
                {item.value}
              </p>
            </motion.div>
          );
        })}
      </div>

      {/* 3 Recharts Analytics Panels */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* 1. Students per University */}
        <div className="rounded-xl border border-[#0B1F3A]/10 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0E223D]">
          <h2 className="font-serif-display text-lg font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
            Students per University
          </h2>
          <p className="mb-4 text-xs text-[#526075] dark:text-[#9CB0C9]">
            Distribution across target institutions
          </p>
          <div className="h-60 w-full">
            {metrics.studentsPerUniversity.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-[#526075] dark:text-[#9CB0C9]">
                Scan &amp; save a student portfolio to populate university distribution.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={metrics.studentsPerUniversity}
                  margin={{ top: 8, right: 12, left: -16, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                  <XAxis
                    dataKey="university"
                    tick={{ fontSize: 10 }}
                    interval={0}
                    angle={-18}
                    textAnchor="end"
                    height={46}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#0B1F3A" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* 2. Applications by Status */}
        <div className="rounded-xl border border-[#0B1F3A]/10 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0E223D]">
          <h2 className="font-serif-display text-lg font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
            Applications by Status
          </h2>
          <p className="mb-4 text-xs text-[#526075] dark:text-[#9CB0C9]">
            Draft, Applied, Offer, and Rejected breakdown
          </p>
          <div className="h-60 w-full">
            {metrics.totals.applications === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-[#526075] dark:text-[#9CB0C9]">
                No university applications created yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={metrics.applicationsByStatus.filter((s) => s.count > 0)}
                    dataKey="count"
                    nameKey="status"
                    innerRadius={48}
                    outerRadius={78}
                    paddingAngle={4}
                  >
                    {metrics.applicationsByStatus
                      .filter((s) => s.count > 0)
                      .map((entry) => (
                        <Cell
                          key={entry.status}
                          fill={STATUS_COLORS[entry.status] || '#C9A24B'}
                        />
                      ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="mt-2 flex flex-wrap justify-center gap-3 text-xs">
            {metrics.applicationsByStatus.map((s) => (
              <span key={s.status} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: STATUS_COLORS[s.status] || '#C9A24B' }}
                />
                <span className="text-[#526075] dark:text-[#9CB0C9]">
                  {s.status}: <strong className="font-mono-tabular text-[#0B1F3A] dark:text-white">{s.count}</strong>
                </span>
              </span>
            ))}
          </div>
        </div>

        {/* 3. Documents Processed per Day */}
        <div className="rounded-xl border border-[#0B1F3A]/10 bg-white p-5 shadow-xs dark:border-white/10 dark:bg-[#0E223D]">
          <h2 className="font-serif-display text-lg font-semibold text-[#0B1F3A] dark:text-[#FAF7F0]">
            Documents Processed / Day
          </h2>
          <p className="mb-4 text-xs text-[#526075] dark:text-[#9CB0C9]">
            7-day intake document volume
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={metrics.documentsPerDay}
                margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="goldFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#C9A24B" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="#C9A24B" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="count"
                  stroke="#C9A24B"
                  strokeWidth={2}
                  fill="url(#goldFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Interactive 8-Slice Radial Command Wheel */}
      <RadialWheelMenuCard metrics={metrics} onNavigate={onNavigate} />
    </motion.div>
  );
}
