# TripWeaver — Agent & Context Rules

> **Tagline:** "One request. Multiple travel agents. One seamless journey."  
> **Event:** Cognizant Open Agentic Web Challenge (Deadline: Jan 11, 2027 16:00 UTC)  
> **Stack:** Next.js App Router + TypeScript + Tailwind CSS

## Strict Token & Context Rules

1. **Edit Only Owned Files:** Agents and contributors must only create or modify files within their assigned ownership scope in the table below. Shared contracts (`src/lib/types.ts`) require explicit cross-team coordination.
2. **Diff-First Summaries:** Report changes as concise file paths and diffs/deltas only.
3. **No Recaps:** Omit conversational summaries, restatements of prompts, or redundant status narratives.
4. **Selective Reads Only:** Locate target symbols first; read only required line ranges. Never dump full repositories or unrelated files into context.
5. **BYOK Isolation:** User-supplied API keys (Bring Your Own Key) must remain strictly isolated in server/request execution scope—**never** log, persist to disk/DB, serialize into `NEXT_PUBLIC_*` / client bundles, or forward across unauthorized agent boundaries.

## 5-Member Ownership Table

| Member | Role / Domain | Owned `src/` Routes & Modules |
| :--- | :--- | :--- |
| **Member 1** | Orchestrator & Core Contracts | `src/app/page.tsx`, `src/app/agents/page.tsx`, `src/lib/types.ts`, `src/app/api/orchestrate/**` |
| **Member 2** | Auth, Session & BYOK Vault | `src/app/login/page.tsx`, `src/app/account/page.tsx`, `src/lib/auth/**` |
| **Member 3** | Destinations & Discovery | `src/app/destinations/page.tsx`, `src/app/destinations/[slug]/page.tsx`, `src/lib/destinations/**` |
| **Member 4** | Travel & Route Specialist Agents | `src/lib/agents/transport/**`, `src/lib/agents/itinerary/**`, `src/app/api/agents/travel/**` |
| **Member 5** | Stay, Dining & Plan Synthesis | `src/app/plans/[id]/page.tsx`, `src/lib/agents/stays/**`, `src/lib/agents/dining/**`, `src/lib/plans/**` |
