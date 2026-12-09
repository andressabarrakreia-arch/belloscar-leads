import { useEffect, useMemo, useState } from "react";
import { InteractiveTable, type TableColumn } from "../components/InteractiveTable";
import { InfoTip } from "../components/InfoTip";
import { useCampanhas } from "../hooks/useCampanhas";
import {
  fileFromDraft,
  loadAgenciaNotas,
  saveLocalAgenciaNotas,
  AGENCIA_NOTAS_GITHUB_PATH,
  type AgenciaNota,
} from "../lib/campanhas/agenciaNotas";
import { getStoredToken, publishJsonToGitHub } from "../lib/githubPublish";
import type { CampanhaRecord } from "../lib/campanhas/analytics";
import type { LeadAtendimentoItem, RealizadoItem } from "../lib/scheduling/types";

type LeadRow = {
  id: string;
  criadoEm: string;
  responsavel: string;
  status: string;
  visita: boolean;
  dataVisita: string | null;
  origem: string;
  tipoProposta: string;
  cliente: string;
  celular: string;
  veiculoInteresse: string;
};

function formatIso(iso: string | null | undefined): string {
  if (!iso || iso.length < 10 || iso.startsWith("1970")) return "—";
  const [year, month, day] = iso.slice(0, 10).split("-");
  if (!year || !month || !day) return "—";
  return `${day}/${month}/${year}`;
}

function simNao(value: boolean) {
  return <span className={value ? "positive" : "zero"}>{value ? "Sim" : "Não"}</span>;
}

function buildRows(
  campanhas: CampanhaRecord[],
  leads: LeadAtendimentoItem[],
  realizados: RealizadoItem[]
): LeadRow[] {
  const leadById = new Map(leads.map((lead) => [lead.id, lead]));
  const realById = new Map(realizados.map((row) => [row.id, row]));
  return campanhas.map((row) => {
    const lead = leadById.get(row.id);
    const real = realById.get(row.id);
    return {
      id: row.id,
      criadoEm: lead?.data || "",
      responsavel: row.sdr,
      status: lead?.status?.trim() || "—",
      visita: row.teveVisita,
      dataVisita: row.dataVisita,
      origem: row.origem,
      tipoProposta: String(row.tipoProposta || "—"),
      cliente: real?.cliente?.trim() || "—",
      celular: real?.celular?.trim() || "—",
      veiculoInteresse: lead?.veiculoInteresse?.trim() || real?.veiculoInteresse?.trim() || "—",
    };
  });
}

export function LeadsAgencia() {
  const { dataset, rows, loading, error: loadError } = useCampanhas();
  const [draft, setDraft] = useState<Record<string, AgenciaNota>>({});
  const [notesReady, setNotesReady] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadAgenciaNotas()
      .then((file) => {
        if (!cancelled) setDraft(file.byId);
      })
      .finally(() => {
        if (!cancelled) setNotesReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const tableRows = useMemo(
    () => buildRows(rows, dataset?.leadsAtendimentos || [], dataset?.realizados || []),
    [rows, dataset]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return tableRows;
    return tableRows.filter((row) => {
      const nota = draft[row.id];
      const hay = [
        row.id,
        row.responsavel,
        row.status,
        row.origem,
        row.tipoProposta,
        row.cliente,
        row.celular,
        row.veiculoInteresse,
        nota?.agencia,
        nota?.campanha,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [tableRows, query, draft]);

  function edit(id: string, field: keyof AgenciaNota, value: string) {
    setDraft((current) => ({
      ...current,
      [id]: {
        agencia: current[id]?.agencia || "",
        campanha: current[id]?.campanha || "",
        [field]: value,
      },
    }));
    setNotice(null);
  }

  async function salvar() {
    const token = getStoredToken();
    if (!token) {
      setError("Salve o token do GitHub na Gestão neste computador para publicar para todo mundo.");
      setNotice(null);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const file = fileFromDraft(draft);
    try {
      await publishJsonToGitHub(file, token, {
        path: AGENCIA_NOTAS_GITHUB_PATH,
        message: `Atualiza agência e campanha dos leads Meta (${Object.keys(file.byId).length} anotações)`,
      });
      saveLocalAgenciaNotas(file);
      setDraft(file.byId);
      setNotice("Salvo. O site de todo mundo atualiza em um ou dois minutos.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível publicar.");
    } finally {
      setBusy(false);
    }
  }

  const columns = useMemo<TableColumn<LeadRow>[]>(
    () => [
      { key: "id", label: "ID", sortValue: (row) => row.id },
      {
        key: "criadoEm",
        label: "Criado em",
        sortValue: (row) => row.criadoEm || "",
        render: (row) => formatIso(row.criadoEm),
      },
      { key: "responsavel", label: "Responsável", sortValue: (row) => row.responsavel },
      { key: "status", label: "Status", sortValue: (row) => row.status },
      {
        key: "visita",
        label: "Visita",
        sortValue: (row) => (row.visita ? 1 : 0),
        render: (row) => simNao(row.visita),
      },
      {
        key: "dataVisita",
        label: "Data da visita",
        sortValue: (row) => row.dataVisita || "",
        render: (row) => formatIso(row.dataVisita),
      },
      { key: "origem", label: "Origem", sortValue: (row) => row.origem },
      { key: "tipoProposta", label: "Tipo da proposta", sortValue: (row) => row.tipoProposta },
      { key: "cliente", label: "Cliente", sortValue: (row) => row.cliente },
      { key: "celular", label: "Celular", sortValue: (row) => row.celular },
      {
        key: "veiculoInteresse",
        label: "Veículo interesse",
        sortValue: (row) => row.veiculoInteresse,
      },
      {
        key: "agencia",
        label: "Agência",
        sortValue: (row) => draft[row.id]?.agencia || "",
        render: (row) => (
          <input
            className="agencia-input"
            aria-label={`Agência do ID ${row.id}`}
            value={draft[row.id]?.agencia || ""}
            disabled={!notesReady || busy}
            onClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onChange={(event) => edit(row.id, "agencia", event.target.value)}
          />
        ),
      },
      {
        key: "campanha",
        label: "Campanha",
        sortValue: (row) => draft[row.id]?.campanha || "",
        render: (row) => (
          <input
            className="agencia-input"
            aria-label={`Campanha do ID ${row.id}`}
            value={draft[row.id]?.campanha || ""}
            disabled={!notesReady || busy}
            onClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onChange={(event) => edit(row.id, "campanha", event.target.value)}
          />
        ),
      },
    ],
    [draft, notesReady, busy]
  );

  if (loading) return <p className="muted">Carregando leads…</p>;
  if (loadError) return <p className="error">{loadError}</p>;

  return (
    <>
      <div className="card">
        <div className="agencia-toolbar">
          <h2>
            Leads por agência
            <InfoTip>
              Entram os atendimentos cuja origem no LEADS GERAL é <strong>Facebook Ads</strong> ou{" "}
              <strong>Instagram Ads</strong>. Agência e Campanha são publicadas com o token da Gestão
              e passam a valer para quem abrir o site. Veículo interesse vem da coluna{" "}
              <strong>veiculo interesse</strong> na próxima importação do LEADS GERAL.
            </InfoTip>
          </h2>
          <button className="btn" type="button" onClick={salvar} disabled={busy || !notesReady}>
            {busy ? "Salvando…" : "Salvar"}
          </button>
        </div>
        <p className="muted" style={{ marginTop: 4 }}>
          {visible.length.toLocaleString("pt-BR")} de {tableRows.length.toLocaleString("pt-BR")}{" "}
          atendimentos
          {!notesReady ? " · carregando anotações…" : ""}
        </p>
        {error ? <p className="error">{error}</p> : null}
        {notice ? <p className="muted">{notice}</p> : null}
        <div className="filters" style={{ marginTop: 12 }}>
          <label>
            Buscar
            <input
              type="search"
              value={query}
              placeholder="ID, cliente, celular, agência, campanha"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
      </div>

      <div className="card">
        <InteractiveTable
          rows={visible}
          columns={columns}
          rowKey={(row) => row.id}
          defaultSortKey="criadoEm"
          defaultDirection="desc"
        />
      </div>
    </>
  );
}
