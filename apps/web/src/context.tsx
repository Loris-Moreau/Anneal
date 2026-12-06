/** context.tsx: what every screen needs: the store, the clock, and the network function. Tests provide fakes for all three. */
import { createContext, useContext, type ReactNode } from "react";
import type { LearnerStore } from "@anneal/store";

/** Services shared by the screens. */
export interface AppServices {
  store: LearnerStore;
  /** The current time. Replaceable so tests are not tied to the real clock. */
  now: () => Date;
  /** The network function used for downloads and the LLM judge. */
  fetch?: typeof fetch;
}

/** The context that carries the services. */
const Ctx = createContext<AppServices | null>(null);

/** Provides the services to the app. */
export function AppProvider({ services, children }: { services: AppServices; children: ReactNode }) {
  return <Ctx.Provider value={services}>{children}</Ctx.Provider>;
}

/** The services. @throws if used outside AppProvider */
export function useApp(): AppServices {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}
