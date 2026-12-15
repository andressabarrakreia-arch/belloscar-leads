export const AGENCIAS = ["A&G", "NEXHOR"] as const;

export type AgenciaNome = (typeof AGENCIAS)[number];

export type AgenciaNota = {
  agencia: string;
  campanha: string;
  observacao: string;
};

/** Anotações de agência e campanha, publicadas à parte da base de agendamentos. */
export type AgenciaNotasFile = {
  updatedAt: string;
  byId: Record<string, AgenciaNota>;
};

export const AGENCIA_NOTAS_URL = `${import.meta.env.BASE_URL}data/leads-agencia.json`;
export const AGENCIA_NOTAS_GITHUB_PATH = "public/data/leads-agencia.json";

const LOCAL_KEY = "belloscar_leads_agencia";

export function emptyAgenciaNotas(): AgenciaNotasFile {
  return { updatedAt: "", byId: {} };
}

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
}

export function normalizeAgenciaNotas(raw: unknown): AgenciaNotasFile {
  if (!raw || typeof raw !== "object") return emptyAgenciaNotas();
  const file = raw as Partial<AgenciaNotasFile>;
  const byId: Record<string, AgenciaNota> = {};
  const source = file.byId && typeof file.byId === "object" ? file.byId : {};
  for (const [id, nota] of Object.entries(source)) {
    if (!id || !nota || typeof nota !== "object") continue;
    const agencia = String((nota as AgenciaNota).agencia ?? "").trim();
    const campanha = String((nota as AgenciaNota).campanha ?? "").trim();
    const observacao = String((nota as AgenciaNota).observacao ?? "").trim();
    if (!agencia && !campanha && !observacao) continue;
    byId[id] = { agencia, campanha, observacao };
  }
  return {
    updatedAt: typeof file.updatedAt === "string" ? file.updatedAt : "",
    byId,
  };
}

export function loadLocalAgenciaNotas(): AgenciaNotasFile | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    return normalizeAgenciaNotas(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLocalAgenciaNotas(file: AgenciaNotasFile) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(file));
  } catch {
    /* storage cheio ou bloqueado */
  }
}

/** Publicado no site, ou a cópia deste navegador se ela for mais nova (deploy ainda no ar). */
export async function loadAgenciaNotas(): Promise<AgenciaNotasFile> {
  const local = loadLocalAgenciaNotas();
  let published: AgenciaNotasFile | null = null;
  try {
    const res = await fetch(AGENCIA_NOTAS_URL, { cache: "no-store" });
    if (res.ok) published = normalizeAgenciaNotas(await res.json());
  } catch {
    /* offline */
  }
  if (published && local) {
    const localNewer = timeOf(local.updatedAt) > timeOf(published.updatedAt);
    const newer = localNewer ? local : published;
    const older = localNewer ? published : local;
    return {
      updatedAt: newer.updatedAt || older.updatedAt,
      byId: { ...older.byId, ...newer.byId },
    };
  }
  return published || local || emptyAgenciaNotas();
}

export function fileFromDraft(draft: Record<string, AgenciaNota>): AgenciaNotasFile {
  return {
    updatedAt: new Date().toISOString(),
    byId: normalizeAgenciaNotas({ byId: draft }).byId,
  };
}
