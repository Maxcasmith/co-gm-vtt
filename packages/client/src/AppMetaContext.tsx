import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AiWorkflow, SourceId } from 'shared';
import { enabledSourceSet } from 'shared';

export type Platform = 'web' | 'desktop';

interface AppMeta {
  platform: Platform;
  /** The API runs with NODE_ENV=development — dev-only tools and settings show. */
  isDev: boolean;
  /** Content sources players may pick from (Admin → Content Sources); always holds the SRD. */
  enabledSources: ReadonlySet<SourceId>;
  /** AI Workflows → an image workflow ticking Storyboards: campaign characters need a backstory (it's what the storyboard is made from). */
  storyboards: boolean;
}

const AppMetaContext = createContext<AppMeta | null>(null);

const API = `http://${window.location.hostname}:3001`;

export function useAppMeta(): AppMeta {
  const ctx = useContext(AppMetaContext);
  if (!ctx) throw new Error('useAppMeta must be used inside AppMetaProvider');
  return ctx;
}

export function AppMetaProvider({ children }: { children: ReactNode }) {
  // Desktop is the no-env-file default (see authMiddleware's DEPLOY_TARGET split) — assume it
  // until /api/config says otherwise, rather than flashing web-only UI before the fetch lands.
  const [platform, setPlatform] = useState<Platform>('desktop');
  const [isDev, setIsDev] = useState(false);
  // The SRD alone until the API says which sources are on.
  const [enabledSources, setEnabledSources] = useState<ReadonlySet<SourceId>>(() => enabledSourceSet([]));
  const [storyboards, setStoryboards] = useState(false);

  useEffect(() => {
    fetch(`${API}/api/config`)
      .then(r => r.json())
      .then((data: { platform?: Platform; isDev?: boolean; enabledSources?: string[]; workflows?: AiWorkflow[] }) => {
        if (data.platform) setPlatform(data.platform);
        setIsDev(!!data.isDev);
        setEnabledSources(enabledSourceSet(data.enabledSources));
        setStoryboards(!!data.workflows?.some(w => w.type === 'image' && w.enabled && w.features.includes('storyboardImages')));
      })
      .catch(() => {});
  }, []);

  return <AppMetaContext.Provider value={{ platform, isDev, enabledSources, storyboards }}>{children}</AppMetaContext.Provider>;
}
