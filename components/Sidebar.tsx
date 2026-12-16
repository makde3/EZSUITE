'use client'

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { LogOut, Map } from 'lucide-react'
import { EzLogo } from '@/components/EzLogo'
import { SignOutButton } from '@/components/auth/sign-out-button'
import { useDashboard } from '@/components/dashboard/context'
import { useOnboardingOptional } from '@/components/onboarding/context'
import { cn } from '@/lib/utils'

export const PEOPLE_TABS = [
  ['cockpit', 'Cockpit ETP'],
  ['effectifs', 'Effectifs'],
  ['absences', 'Absences'],
  ['plannings', 'Plannings'],
  ['nomenclature', 'Nomenclature'],
  ['parametres', 'Paramètres'],
] as const

export type PeopleTab = (typeof PEOPLE_TABS)[number][0]

export const PERF_TABS = [
  ['cockpit', 'Cockpit', 'PILOTAGE'],
  ['analytique', 'Analytique', 'PILOTAGE'],
  ['point', 'Point Perf', 'DIFFUSION'],
  ['brief', 'Brief Flash', 'DIFFUSION'],
  ['exports', 'Exports (XLSX / Imprimer)', 'DIFFUSION'],
  ['dictionnaire', 'Dictionnaire KPI', 'PARAMÉTRAGE'],
  ['charte', 'Charte & Logo', 'PARAMÉTRAGE'],
] as const

export type PerfTab = (typeof PERF_TABS)[number][0]

const MODULES = [
  { id: 'perf', label: 'E-Z Perf', href: '/dashboard/perf?tab=cockpit' },
  { id: 'wfm', label: 'E-Z Forecast', href: '/dashboard/wfm' },
  { id: 'people', label: 'E-Z People', href: '/dashboard/people?tab=cockpit' },
] as const

type ModuleId = (typeof MODULES)[number]['id']

function isCurrent(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`)
}

function moduleFromPath(pathname: string): ModuleId | '' {
  if (isCurrent(pathname, '/dashboard/perf')) return 'perf'
  if (isCurrent(pathname, '/dashboard/wfm')) return 'wfm'
  if (isCurrent(pathname, '/dashboard/people')) return 'people'
  return ''
}

function perfLabel(id: PerfTab, label: string) {
  return id === 'exports' ? 'Exports' : label
}

function SubnavLink({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'block border-l-2 px-3 py-1.5 text-sm',
        active ? 'border-[#F4C430] bg-[#1F3A56] text-white' : 'border-transparent text-slate-200 hover:bg-[#1F3A56]',
      )}
    >
      {label}
    </Link>
  )
}

export function Sidebar({ variant = 'desktop' }: { variant?: 'desktop' | 'drawer' }) {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { email, membership, memberships, setOrganizationId } = useDashboard()
  const onboarding = useOnboardingOptional()
  const moduleId = moduleFromPath(pathname)
  const currentTab = searchParams.get('tab')
  const activePeople: PeopleTab = PEOPLE_TABS.some(([id]) => id === currentTab) ? (currentTab as PeopleTab) : 'cockpit'
  const activePerf: PerfTab = PERF_TABS.some(([id]) => id === currentTab) ? (currentTab as PerfTab) : 'cockpit'
  const dataHubActive = isCurrent(pathname, '/dashboard/data-hub')
  const forecastHome = pathname === '/dashboard/wfm'

  return (
    <aside
      className={cn(
        'w-64 shrink-0 flex-col justify-between overflow-y-auto bg-[#0F2D46] text-slate-200',
        variant === 'desktop' ? 'hidden min-h-screen md:flex' : 'flex min-h-screen',
      )}
    >
      <div>
        <div className="px-4 pb-3 pt-5">
          <EzLogo tone="inverse" />
          <label className="mt-4 grid gap-1 text-[10px] font-semibold tracking-wider text-slate-400">
            Module
            <select
              aria-label="Module"
              value={moduleId}
              onChange={(event) => {
                const next = MODULES.find((item) => item.id === event.target.value)
                if (next) router.push(next.href)
              }}
              className="h-10 w-full rounded-lg bg-[#1F3A56] px-3 text-sm font-semibold text-white"
            >
              {moduleId === '' ? <option value="">Choisir un module</option> : null}
              {MODULES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <nav className="flex flex-col gap-1 px-3 pb-4" aria-label="Navigation du module">
          {moduleId === 'perf' ? (
            <>
              <Link
                href="/dashboard/data-hub"
                className="mb-2 block rounded-lg bg-[#F4C430] px-3 py-2 text-center text-sm font-semibold text-[#0F2D46]"
              >
                Saisir / Importer
              </Link>
              {PERF_TABS.map(([id, label]) => (
                <SubnavLink
                  key={id}
                  href={`/dashboard/perf?tab=${id}`}
                  label={perfLabel(id, label)}
                  active={activePerf === id}
                />
              ))}
            </>
          ) : null}
          {moduleId === 'people'
            ? PEOPLE_TABS.map(([id, label]) => (
                <SubnavLink
                  key={id}
                  href={`/dashboard/people?tab=${id}`}
                  label={label}
                  active={activePeople === id}
                />
              ))
            : null}
          {moduleId === 'wfm' ? (
            <>
              <SubnavLink href="/dashboard/wfm" label="Prévision & Plan" active={forecastHome} />
              <SubnavLink href="/dashboard/data-hub" label="Import Data Hub" active={false} />
            </>
          ) : null}
        </nav>
      </div>
      <div>
        <div className="grid gap-2 px-3 pb-3">
          <Link
            href="/dashboard/data-hub"
            aria-current={dataHubActive ? 'page' : undefined}
            className={cn(
              'block rounded-lg px-3 py-2 text-sm font-semibold',
              dataHubActive ? 'bg-[#1F3A56] text-white' : 'text-slate-200 hover:bg-[#1F3A56]',
            )}
          >
            Data Hub
          </Link>
          {onboarding?.ready ? (
            <button
              type="button"
              onClick={() => onboarding.openGuide()}
              className="inline-flex w-full items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-left text-sm font-semibold text-[#F4C430] hover:bg-[#1F3A56]"
            >
              <Map className="h-4 w-4 shrink-0" />
              Guide pas-à-pas
            </button>
          ) : null}
        </div>
        <div className="border-t border-white/10 p-4">
          {memberships.length > 1 ? (
            <label className="mb-3 grid gap-1 text-xs text-slate-300">
              Organisation
              <select
                value={membership.organizationId}
                onChange={(event) => setOrganizationId(event.target.value)}
                className="h-9 rounded-lg border border-white/15 bg-[#1F3A56] px-2 text-sm text-white"
              >
                {memberships.map((item) => (
                  <option key={item.organizationId} value={item.organizationId}>
                    {item.organizationName}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <p className="text-sm font-medium text-white">{membership.organizationName}</p>
          <p className="truncate text-xs text-slate-300">{email}</p>
          <SignOutButton
            label="Déconnexion"
            icon={<LogOut className="h-4 w-4" />}
            className="mt-3 flex w-full items-center gap-2 rounded-lg bg-[#1F3A56] px-3 py-2 text-sm font-semibold text-[#F4C430] hover:brightness-110"
          />
        </div>
      </div>
    </aside>
  )
}
