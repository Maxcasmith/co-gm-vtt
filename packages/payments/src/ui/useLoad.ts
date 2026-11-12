import { useCallback, useEffect, useState } from "react";
import { ApiError } from "./api";

/** Load something once on mount (and again on reload()). Every page uses this for its data. */
export function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(() => {
    setLoading(true);
    load()
      .then(result => { setData(result); setError(null); })
      .catch((e: unknown) => setError(e instanceof ApiError ? e : new ApiError(0, "network", "Couldn't reach the server.")))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(reload, [reload]);
  return { data, error, loading, reload };
}
