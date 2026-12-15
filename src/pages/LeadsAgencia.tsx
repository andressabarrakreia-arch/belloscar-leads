import { useEffect, useMemo, useState } from "react";
import { ClearFiltersButton, filterActiveClass } from "../components/ClearFiltersButton";
import { InteractiveTable, type TableColumn } from "../components/InteractiveTable";
import { InfoTip } from "../components/InfoTip";
import { useCampanhas } from "../hooks/useCampanhas";
import {
  AGENCIAS,
  fileFromDraft,
  loadAgenciaNotas,
  saveLocalAgenciaNotas,
  AGENCIA_NOTAS_GITHUB_PATH,
  type AgenciaNota,
} from "../lib/campanhas/agenciaNotas";
import { currentMonthRange, formatDateRangeLabel } from "../lib/dates";
import { formatMonthLabel } from "../lib/campanhas/analytics";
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
  sucesso: boolean;
  motivoInsucesso: string;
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

function ehSucesso(status: string, dataSucesso: string | null): boolean {
  if (dataSucesso) return true;
  const texto = status
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toLowerCase();
  return texto === "sucesso";
}

function buildRows(
  campanhas: CampanhaRecord[],
  leads: LeadAtendimentoItem[],
  realizados: RealizadoItem[],
  agenda: { id: string; motivoInsucesso: string | null }[],
  motivosPorId: Record<string, string> | undefined
): LeadRow[] {
  const leadById = new Map(leads.map((lead) => [lead.id, lead]));
  const realById = new Map(realizados.map((row) => [row.id, row]));
  const motivoById = new Map(agenda.map((item) => [item.id, item.motivoInsucesso?.trim() || ""]));
  return campanhas.map((row) => {
    const lead = leadById.get(row.id);
    const real = realById.get(row.id);
    const sucesso = ehSucesso(lead?.status || "", row.dataSucesso);
    const motivo = motivosPorId?.[row.id]?.trim() || motivoById.get(row.id) || "";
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
      sucesso,
      motivoInsucesso: sucesso || !motivo ? "—" : motivo,
    };
  });
}

export function LeadsAgencia() {
  const { dataset, rows, loading, error: loadError } = useCampanhas();
  const [draft, setDraft] = useState<Record<string, AgenciaNota>>({});
  const [notesReady, setNotesReady] = useState(false);
  const mesVigente = currentMonthRange();
  const [from, setFrom] = useState(mesVigente.from);
  const [to, setTo] = useState(mesVigente.to);
  const [agenciaFiltro, setAgenciaFiltro] = useState("");
  const [campanhaFiltro, setCampanhaFiltro] = useState("");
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
    () =>
      buildRows(
        rows,
        dataset?.leadsAtendimentos || [],
        dataset?.realizados || [],
        dataset?.items || [],
        dataset?.motivosInsucessoPorId
      ),
    [rows, dataset]
  );

  const campanhasOpcoes = useMemo(() => {
    const nomes = new Set<string>();
    for (const nota of Object.values(draft)) {
      const nome = nota.campanha.trim();
      if (nome) nomes.add(nome);
    }
    return [...nomes].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [draft]);

  const desde = from || mesVigente.from;
  const ate = to || mesVigente.to;
  const periodoPadrao = desde === mesVigente.from && ate === mesVigente.to;

  const visible = useMemo(() => {
    const campanha = campanhaFiltro.trim().toLowerCase();
    return tableRows.filter((row) => {
      if (!row.criadoEm || row.criadoEm < desde || row.criadoEm > ate) return false;
      const nota = draft[row.id];
      if (agenciaFiltro && (nota?.agencia || "") !== agenciaFiltro) return false;
      if (campanha && !(nota?.campanha || "").toLowerCase().includes(campanha)) return false;
      return true;
    });
  }, [tableRows, draft, desde, ate, agenciaFiltro, campanhaFiltro]);

  const filtrosAtivos = Boolean(!periodoPadrao || agenciaFiltro || campanhaFiltro);

  const resumo = useMemo(() => {
    const campanha = campanhaFiltro.trim().toLowerCase();
    const base = tableRows.filter((row) => {
      if (!row.criadoEm || row.criadoEm < desde || row.criadoEm > ate) return false;
      if (campanha && !(draft[row.id]?.campanha || "").toLowerCase().includes(campanha)) return false;
      return true;
    });
    return AGENCIAS.map((agencia) => {
      const lista = base.filter((row) => draft[row.id]?.agencia === agencia);
      return {
        agencia,
        atendimentos: lista.length,
        visitas: lista.filter((row) => row.visita).length,
        sucessos: lista.filter((row) => row.sucesso).length,
      };
    });
  }, [tableRows, draft, desde, ate, campanhaFiltro]);

  function edit(id: string, field: keyof AgenciaNota, value: string) {
    setDraft((current) => ({
      ...current,
      [id]: {
        agencia: current[id]?.agencia || "",
        campanha: current[id]?.campanha || "",
        observacao: current[id]?.observacao || "",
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
      {
        key: "agencia",
        label: "Agência",
        sortValue: (row) => draft[row.id]?.agencia || "",
        render: (row) => {
          const atual = draft[row.id]?.agencia || "";
          const extra = atual && !AGENCIAS.includes(atual as (typeof AGENCIAS)[number]);
          return (
            <select
              className="agencia-input"
              aria-label={`Agência do ID ${row.id}`}
              value={atual}
              disabled={!notesReady || busy}
              onClick={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
              onChange={(event) => edit(row.id, "agencia", event.target.value)}
            >
              <option value="">—</option>
              {extra ? <option value={atual}>{atual}</option> : null}
              {AGENCIAS.map((nome) => (
                <option key={nome} value={nome}>
                  {nome}
                </option>
              ))}
            </select>
          );
        },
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
      {
        key: "observacao",
        label: "Observação",
        sortValue: (row) => draft[row.id]?.observacao || "",
        render: (row) => (
          <input
            className="agencia-input"
            aria-label={`Observação do ID ${row.id}`}
            value={draft[row.id]?.observacao || ""}
            disabled={!notesReady || busy}
            onClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onChange={(event) => edit(row.id, "observacao", event.target.value)}
          />
        ),
      },
      {
        key: "motivoInsucesso",
        label: "Motivo do insucesso",
        sortValue: (row) => row.motivoInsucesso,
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
    ],
    [draft, notesReady, busy]
  );

  if (loading) return <p className="muted">Carregando leads…</p>;
  if (loadError) return <p className="error">{loadError}</p>;

  return (
    <div className="leads-agencia">
      <div className="card">
        <div className="agencia-toolbar">
          <h2>
            Leads por agência
            <InfoTip>
              Entram os atendimentos cuja origem no LEADS GERAL é <strong>Facebook Ads</strong> ou{" "}
              <strong>Instagram Ads</strong>. Agência, Campanha e Observação são publicadas com o token da
              Gestão.
              O status acompanha a coluna Status da planilha mais recente enviada na Gestão.
            </InfoTip>
          </h2>
          <button className="btn" type="button" onClick={salvar} disabled={busy || !notesReady}>
            {busy ? "Salvando…" : "Salvar"}
          </button>
        </div>
        <p className="muted" style={{ marginTop: 4 }}>
          {visible.length.toLocaleString("pt-BR")} atendimentos ·{" "}
          {periodoPadrao
            ? `${formatMonthLabel(mesVigente.from.slice(0, 7))} (mês vigente)`
            : formatDateRangeLabel(desde, ate)}
          {!notesReady ? " · carregando anotações…" : ""}
        </p>
        {error ? <p className="error">{error}</p> : null}
        {notice ? <p className="muted">{notice}</p> : null}
        <div className="filters" style={{ marginTop: 12 }}>
          <label>
            Criado de
            <input
              type="date"
              className={filterActiveClass(desde !== mesVigente.from)}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            Criado até
            <input
              type="date"
              className={filterActiveClass(ate !== mesVigente.to)}
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <label>
            Agência
            <select
              className={filterActiveClass(Boolean(agenciaFiltro))}
              value={agenciaFiltro}
              onChange={(event) => setAgenciaFiltro(event.target.value)}
            >
              <option value="">Todas</option>
              {AGENCIAS.map((nome) => (
                <option key={nome} value={nome}>
                  {nome}
                </option>
              ))}
            </select>
          </label>
          <label>
            Campanha
            <input
              className={filterActiveClass(Boolean(campanhaFiltro))}
              list="campanhas-agencia"
              value={campanhaFiltro}
              placeholder="Todas"
              onChange={(event) => setCampanhaFiltro(event.target.value)}
            />
            <datalist id="campanhas-agencia">
              {campanhasOpcoes.map((nome) => (
                <option key={nome} value={nome} />
              ))}
            </datalist>
          </label>
          {filtrosAtivos ? (
            <ClearFiltersButton
              onClick={() => {
                setFrom(mesVigente.from);
                setTo(mesVigente.to);
                setAgenciaFiltro("");
                setCampanhaFiltro("");
              }}
            />
          ) : null}
        </div>
        <div className="agencia-resumo">
          {resumo.map((item) => (
            <article key={item.agencia} className={item.agencia === "A&G" ? "is-ag" : "is-nex"}>
              <header>
                <span className="agencia-resumo__marca">{item.agencia}</span>
              </header>
              <div className="agencia-resumo__nums">
                <div>
                  <strong>{item.atendimentos.toLocaleString("pt-BR")}</strong>
                  <span>Atendimentos</span>
                </div>
                <div>
                  <strong>{item.visitas.toLocaleString("pt-BR")}</strong>
                  <span>Visitas</span>
                </div>
                <div>
                  <strong className="is-sucesso">{item.sucessos.toLocaleString("pt-BR")}</strong>
                  <span>Sucessos</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>

      <div className="card">
        <InteractiveTable
          rows={visible}
          columns={columns}
          rowKey={(row) => row.id}
          defaultSortKey="criadoEm"
          defaultDirection="desc"
          frameClassName="table-scroll--agencia"
        />
      </div>
    </div>
  );
}
