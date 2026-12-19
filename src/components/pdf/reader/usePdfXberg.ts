/** Xberg (the fast desktop/local-server PDF engine): its settings, whether it's reachable, and the last re-index notice. */
import { useCallback, useEffect, useState } from "react";
import { DEFAULT_XBERG_CONFIG, getXbergStatus, loadXbergConfig, saveXbergConfig, type XbergConfig, type XbergStatus } from "@/lib/pdf/xbergClient";

export function usePdfXberg() {
  const [xbergCfg, setXbergCfg] = useState<XbergConfig>(() => ({ ...DEFAULT_XBERG_CONFIG }));
  const [xbergStatus, setXbergStatus] = useState<XbergStatus | null>(null);
  const [xbergTesting, setXbergTesting] = useState(false);
  const [xbergNotice, setXbergNotice] = useState<string | null>(null);
  const refreshXberg = useCallback(async (force = false) => {
    setXbergTesting(true);
    try {
      const st = await getXbergStatus(force);
      setXbergStatus(st);
    } finally {
      setXbergTesting(false);
    }
  }, []);

  const updateXberg = (patch: Partial<XbergConfig>) => {
    setXbergCfg((prev) => {
      const next = { ...prev, ...patch };
      saveXbergConfig(next);
      return next;
    });
  };

  useEffect(() => {
    setXbergCfg(loadXbergConfig());
    void refreshXberg(false);
  }, [refreshXberg]);

  return { xbergCfg, xbergStatus, xbergTesting, xbergNotice, setXbergNotice, refreshXberg, updateXberg };
}

export type PdfXberg = ReturnType<typeof usePdfXberg>;
