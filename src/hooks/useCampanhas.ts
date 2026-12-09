import { useEffect, useMemo, useState } from "react";
import { indexCampanhas, type CampanhaRecord } from "../lib/campanhas/analytics";
import { loadAgenciaNotas, type AgenciaNota } from "../lib/campanhas/agenciaNotas";
import { SCHEDULING_DATA_URL } from "../lib/scheduling/storage";
import { normalizeSchedulingDataset } from "../lib/scheduling/mergeById";
import type { SchedulingDataset } from "../lib/scheduling/types";

/**
 * Lê o JSON publicado de agendamentos (não o localStorage desse módulo)
 * e recorta o universo Meta. Campanhas não grava chave de Agendamentos.
 */
export function useCampanhas() {
  const [dataset, setDataset] = useState<SchedulingDataset | null>(null);
  const [agenciaById, setAgenciaById] = useState<Record<string, AgenciaNota>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notasProntas, setNotasProntas] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(SCHEDULING_DATA_URL, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Não foi possível carregar a base publicada.");
        return normalizeSchedulingDataset((await res.json()) as SchedulingDataset);
      })
      .then((data) => {
        if (!cancelled) setDataset(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Erro ao carregar campanhas");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadAgenciaNotas()
      .then((file) => {
        if (!cancelled) setAgenciaById(file.byId);
      })
      .finally(() => {
        if (!cancelled) setNotasProntas(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo<CampanhaRecord[]>(() => {
    if (!dataset) return [];
    return indexCampanhas(dataset).map((row) => ({
      ...row,
      agencia: agenciaById[row.id]?.agencia || "",
    }));
  }, [dataset, agenciaById]);

  return { dataset, rows, agenciaById, loading: loading || !notasProntas, error };
}
