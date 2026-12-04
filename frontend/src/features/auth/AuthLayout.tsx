import type { ReactNode } from 'react'
import { AuthIcon } from './AuthIcon'

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth-layout">
      <aside className="brand-panel" aria-label="About Code Nova">
        <div className="brand-lockup">
          <span className="brand-monogram" aria-hidden="true">CN</span>
          <div><strong>Code Nova</strong><span>Clinical Management System</span></div>
        </div>
        <div className="brand-introduction">
          <h2>Calm, connected clinic operations.</h2>
          <p>A high-fidelity demonstration workspace for physician workflows, scheduling,
            clinical documentation, medication review, billing, and administration.</p>
          <ul>
            <li><span><AuthIcon name="check" /></span>Unified patient and appointment context</li>
            <li><span><AuthIcon name="check" /></span>Structured encounters and prescription workflow</li>
            <li><span><AuthIcon name="check" /></span>Operational reporting with traceable activity</li>
          </ul>
        </div>
        <p className="brand-footnote">Prototype only. Use synthetic data. Not for production clinical use.</p>
      </aside>
      <section className="auth-panel" aria-label="Account access">
        <div className="auth-content">{children}</div>
      </section>
    </main>
  )
}
