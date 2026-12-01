import type { ReactNode } from 'react'

const drawings = {
  check: <path d="m5 12 4 4L19 6" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 6 9 7 9-7" /></>,
  lock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  login: <><path d="M14 3h6v18h-6M3 12h12m-5-5 5 5-5 5" /></>,
  flask: <><path d="M9 3h6m-5 0v6L5 18a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 14h8" /><path d="M9 17h.01M14 18h.01" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></>,
  physician: <><path d="M5 3v5a5 5 0 0 0 10 0V3M4 3h3m6 0h3M10 13v3a5 5 0 0 0 10 0v-3" /><circle cx="20" cy="10" r="2" /></>,
  clinic_staff: <><rect x="5" y="4" width="14" height="17" rx="2" /><rect x="9" y="2" width="6" height="4" rx="1" /><path d="M9 10h6m-6 4h6m-6 4h4" /></>,
  administrator: <><path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Z" /><path d="m8 11 3 3 5-5" /></>,
  patient: <><circle cx="12" cy="7" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
} satisfies Record<string, ReactNode>

export function AuthIcon({ name, className = '' }: { name: keyof typeof drawings; className?: string }) {
  return (
    <svg className={`auth-icon ${className}`} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {drawings[name]}
    </svg>
  )
}
