import { useEffect, useMemo, useState } from "react";
import { ClearFiltersButton, filterActiveClass } from "../components/ClearFiltersButton";
import { SeriesChart } from "../components/charts/SeriesChart";
import { CHART_COLORS } from "../components/charts/chartTheme";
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
import { statusPendente } from "../lib/scheduling/normalize";
import { chavesTelefone, idsDuplicadosPorTelefone } from "../lib/campanhas/dedupeTelefone";
import { metaTokensInOrigem } from "../lib/campanhas/metaOrigem";
import type { LeadAtendimentoItem, RealizadoItem, SucessoItem } from "../lib/scheduling/types";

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
  telefones: string[];
  veiculoInteresse: string;
  sucesso: boolean;
  motivoInsucesso: string;
  hora: string;
};

function formatIso(iso: string | null | undefined): string {
  if (!iso || iso.length < 10 || iso.startsWith("1970")) return "—";
  const [year, month, day] = iso.slice(0, 10).split("-");
  if (!year || !month || !day) return "—";
  const data = `${day}/${month}/${year}`;
  const hora = iso.length >= 16 ? iso.slice(11, 16) : "";
  return hora ? `${data} ${hora}` : data;
}

function diaDoLead(iso: string): string {
  return iso.slice(0, 10);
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

type CriadoPlanilha = { data: string; hora: string };

function normalizarCriado(raw: unknown): Record<string, CriadoPlanilha> {
  const byId =
    raw && typeof raw === "object" && "byId" in raw
      ? (raw as { byId?: Record<string, unknown> }).byId || {}
      : {};
  const out: Record<string, CriadoPlanilha> = {};
  for (const [id, value] of Object.entries(byId)) {
    if (!id || !value) continue;
    if (typeof value === "string") {
      const [data, hora] = value.includes("-") ? value.split(" ") : ["", value];
      out[id] = { data: data || "", hora: hora || "" };
      continue;
    }
    if (typeof value === "object") {
      const item = value as { data?: string; hora?: string };
      out[id] = { data: item.data || "", hora: item.hora || "" };
    }
  }
  return out;
}

function criadoNaPlanilha(
  id: string,
  dataBase: string,
  horaBase: string,
  criados: Record<string, CriadoPlanilha>
): { data: string; hora: string } {
  const salvo = criados[id];
  const data = salvo?.data || dataBase || "";
  const hora = salvo?.hora || horaBase || "";
  return { data, hora };
}

function isoCriado(data: string, hora: string): string {
  if (!data) return "";
  return hora ? `${data}T${hora}` : data;
}
const HORARIOS_URL = `${import.meta.env.BASE_URL}data/leads-horarios.json`;
const PENDENTES_URL = `${import.meta.env.BASE_URL}data/leads-pendentes.json`;
const TELEFONES_URL = `${import.meta.env.BASE_URL}data/leads-telefones.json`;

const PERIODOS = [
  { nome: "Madrugada", de: 0, ate: 5 },
  { nome: "Manhã", de: 6, ate: 11 },
  { nome: "Tarde", de: 12, ate: 17 },
  { nome: "Noite", de: 18, ate: 23 },
] as const;

function diaLabel(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-");
  if (!year || !month || !day) return iso;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  const semana = date.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "");
  return `${day}/${month} ${semana}`;
}

function listarDias(from: string, to: string): string[] {
  const start = new Date(`${from}T12:00:00`);
  const end = new Date(`${to}T12:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [];
  const out: string[] = [];
  for (
    let cursor = new Date(start);
    cursor <= end && out.length < 62;
    cursor.setDate(cursor.getDate() + 1)
  ) {
    const year = cursor.getFullYear();
    const month = String(cursor.getMonth() + 1).padStart(2, "0");
    const day = String(cursor.getDate()).padStart(2, "0");
    out.push(`${year}-${month}-${day}`);
  }
  return out;
}

function textoChegadaDias(ranking: { dia: string; leads: number }[]): string {
  if (ranking.length === 0) return "Nenhum lead neste recorte.";
  const [primeiro, ...resto] = ranking;
  const seguintes = resto
    .slice(0, 2)
    .map((item) => `${item.dia} (${item.leads.toLocaleString("pt-BR")})`);
  const extra = seguintes.length ? ` Depois: ${seguintes.join(" e ")}.` : "";
  return `Dia de maior chegada: ${primeiro.dia} (${primeiro.leads.toLocaleString("pt-BR")} leads).${extra}`;
}

function textoChegadaHoras(picos: {
  picoHora: { hora: string; leads: number };
  picoPeriodo: { nome: string; de: number; ate: number; leads: number };
  semHora: number;
  horas: { leads: number }[];
}): string {
  const comHora = picos.horas.reduce((sum, item) => sum + item.leads, 0);
  if (comHora === 0) return "Estes leads não têm horário de criação na base.";
  const fora = picos.semHora > 0 ? ` ${picos.semHora.toLocaleString("pt-BR")} leads sem horário ficam de fora.` : "";
  return `Período de maior chegada: ${picos.picoPeriodo.nome}, ${picos.picoPeriodo.de}h–${picos.picoPeriodo.ate}h (${picos.picoPeriodo.leads.toLocaleString("pt-BR")} leads). Horário de pico: ${picos.picoHora.hora} (${picos.picoHora.leads.toLocaleString("pt-BR")} leads).${fora}`;
}

function maiorMotivo(lista: LeadRow[]): { motivo: string; quantidade: number } {
  const counts = new Map<string, number>();
  for (const row of lista) {
    const motivo = row.motivoInsucesso.trim();
    if (!motivo || motivo === "—") continue;
    counts.set(motivo, (counts.get(motivo) || 0) + 1);
  }
  let motivo = "";
  let quantidade = 0;
  for (const [nome, qtd] of counts) {
    if (qtd > quantidade || (qtd === quantidade && nome.localeCompare(motivo, "pt-BR") < 0)) {
      motivo = nome;
      quantidade = qtd;
    }
  }
  return { motivo: motivo || "—", quantidade };
}

function buildRows(
  campanhas: CampanhaRecord[],
  leads: LeadAtendimentoItem[],
  realizados: RealizadoItem[],
  agenda: { id: string; motivoInsucesso: string | null }[],
  motivosPorId: Record<string, string> | undefined,
  criados: Record<string, CriadoPlanilha>,
  telefonesPorId: Record<string, string[]>
): LeadRow[] {
  const leadById = new Map(leads.map((lead) => [lead.id, lead]));
  const realById = new Map(realizados.map((row) => [row.id, row]));
  const motivoById = new Map(agenda.map((item) => [item.id, item.motivoInsucesso?.trim() || ""]));
  return campanhas.map((row) => {
    const lead = leadById.get(row.id);
    const real = realById.get(row.id);
    const sucesso = ehSucesso(lead?.status || "", row.dataSucesso);
    const motivo = motivosPorId?.[row.id]?.trim() || motivoById.get(row.id) || "";
    const criado = criadoNaPlanilha(row.id, lead?.data || "", lead?.hora || "", criados);
    return {
      id: row.id,
      criadoEm: isoCriado(criado.data, criado.hora),
      responsavel: row.sdr,
      status: lead?.status?.trim() || "—",
      visita: row.teveVisita,
      dataVisita: row.dataVisita,
      origem: row.origem,
      tipoProposta: String(row.tipoProposta || "—"),
      cliente: real?.cliente?.trim() || lead?.cliente?.trim() || "—",
      celular: real?.celular?.trim() || lead?.celular?.trim() || "—",
      telefones: chavesTelefone(real?.celular, lead?.celular, lead?.telefone, telefonesPorId[row.id]),
      veiculoInteresse: lead?.veiculoInteresse?.trim() || real?.veiculoInteresse?.trim() || "—",
      sucesso,
      motivoInsucesso: sucesso || !motivo ? "—" : motivo,
      hora: criado.hora,
    };
  });
}

function rowsDePendentes(
  pendentes: LeadAtendimentoItem[],
  criados: Record<string, CriadoPlanilha>,
  telefonesPorId: Record<string, string[]>,
  jaListados: Set<string>,
  realizados: RealizadoItem[],
  sucessoIds: Set<string>,
  motivosPorId: Record<string, string> | undefined
): LeadRow[] {
  const realById = new Map(realizados.map((row) => [row.id, row]));
  const vistos = new Set<string>();
  const linhas: LeadRow[] = [];
  for (const lead of pendentes) {
    if (!lead?.id || jaListados.has(lead.id) || vistos.has(lead.id)) continue;
    if (!statusPendente(lead.status)) continue;
    if (!metaTokensInOrigem(lead.origem || "").length) continue;
    vistos.add(lead.id);
    const criado = criadoNaPlanilha(lead.id, lead.data || "", lead.hora || "", criados);
    const real = realById.get(lead.id);
    const motivo = motivosPorId?.[lead.id]?.trim() || "";
    const sucesso = sucessoIds.has(lead.id);
    const atendenteAtual = real?.sdr?.trim() || lead.sdr?.trim() || "—";
    let status = "Pendente";
    if (sucesso) status = "Sucesso";
    else if (motivo) status = "Insucesso";
    else if (real) status = "Em atendimento";
    linhas.push({
      id: lead.id,
      criadoEm: isoCriado(criado.data, criado.hora),
      responsavel: atendenteAtual,
      status,
      visita: Boolean(real?.teveVisita),
      dataVisita: real?.dataVisita || null,
      origem: lead.origem || "—",
      tipoProposta: String(lead.tipoProposta || real?.tipoProposta || "—"),
      cliente: lead.cliente?.trim() || real?.cliente?.trim() || "—",
      celular: lead.celular?.trim() || real?.celular?.trim() || "—",
      telefones: chavesTelefone(lead.celular, lead.telefone, real?.celular, telefonesPorId[lead.id]),
      veiculoInteresse: lead.veiculoInteresse?.trim() || real?.veiculoInteresse?.trim() || "—",
      sucesso,
      motivoInsucesso: sucesso || !motivo ? "—" : motivo,
      hora: criado.hora,
    });
  }
  return linhas;
}

export function LeadsAgencia() {
  const { dataset, rows, loading, error: loadError } = useCampanhas();
  const [draft, setDraft] = useState<Record<string, AgenciaNota>>({});
  const [criados, setCriados] = useState<Record<string, CriadoPlanilha>>({});
  const [pendentesArquivo, setPendentesArquivo] = useState<LeadAtendimentoItem[]>([]);
  const [telefonesPorId, setTelefonesPorId] = useState<Record<string, string[]>>({});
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

  useEffect(() => {
    let cancelled = false;
    fetch(HORARIOS_URL, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { byId: {} }))
      .then((file: unknown) => {
        if (!cancelled) setCriados(normalizarCriado(file));
      })
      .catch(() => {
        if (!cancelled) setCriados({});
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(TELEFONES_URL, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { byId: {} }))
      .then((file: { byId?: Record<string, string[]> }) => {
        if (!cancelled) setTelefonesPorId(file?.byId || {});
      })
      .catch(() => {
        if (!cancelled) setTelefonesPorId({});
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(PENDENTES_URL, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((file: { items?: LeadAtendimentoItem[] }) => {
        if (!cancelled) setPendentesArquivo(file?.items || []);
      })
      .catch(() => {
        if (!cancelled) setPendentesArquivo([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const tableRows = useMemo(() => {
    const base = buildRows(
      rows,
      dataset?.leadsAtendimentos || [],
      dataset?.realizados || [],
      dataset?.items || [],
      dataset?.motivosInsucessoPorId,
      criados,
      telefonesPorId
    );
    const ids = new Set(base.map((row) => row.id));
    const linhas = [
      ...base,
      ...rowsDePendentes(
        [...(dataset?.leadsPendentes || []), ...pendentesArquivo],
        criados,
        telefonesPorId,
        ids,
        dataset?.realizados || [],
        new Set((dataset?.sucessosEventos || []).map((item: SucessoItem) => item.id)),
        dataset?.motivosInsucessoPorId
      ),
    ];
    const remover = idsDuplicadosPorTelefone(
      linhas.map((row) => ({
        id: row.id,
        criadoEm: row.criadoEm,
        responsavel: row.responsavel,
        status: row.sucesso ? "Sucesso" : row.status,
        telefones: row.telefones,
      }))
    );
    return linhas.filter((row) => {
      if (!remover.has(row.id)) return true;
      const nota = draft[row.id];
      return Boolean(
        nota && (nota.agencia.trim() || nota.campanha.trim() || nota.observacao.trim())
      );
    });
  }, [rows, dataset, criados, pendentesArquivo, telefonesPorId, draft]);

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
      const dia = diaDoLead(row.criadoEm);
      if (!dia || dia < desde || dia > ate) return false;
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
      if (statusPendente(row.status)) return false;
      const dia = diaDoLead(row.criadoEm);
      if (!dia || dia < desde || dia > ate) return false;
      if (campanha && !(draft[row.id]?.campanha || "").toLowerCase().includes(campanha)) return false;
      return true;
    });
    return AGENCIAS.map((agencia) => {
      const lista = base.filter((row) => draft[row.id]?.agencia === agencia);
      const top = maiorMotivo(lista);
      return {
        agencia,
        atendimentos: lista.length,
        visitas: lista.filter((row) => row.visita).length,
        sucessos: lista.filter((row) => row.sucesso).length,
        maiorMotivo: top.motivo,
        maiorMotivoQtd: top.quantidade,
      };
    });
  }, [tableRows, draft, desde, ate, campanhaFiltro]);

  const picos = useMemo(() => {
    const porDia = new Map<string, number>();
    const porHora = Array.from({ length: 24 }, () => 0);
    let semHora = 0;
    for (const row of visible) {
      const dia = row.criadoEm.slice(0, 10);
      if (!dia) continue;
      porDia.set(dia, (porDia.get(dia) || 0) + 1);
      const hora = Number(row.hora.slice(0, 2));
      if (!row.hora || !Number.isInteger(hora) || hora < 0 || hora > 23) {
        semHora += 1;
        continue;
      }
      porHora[hora] += 1;
    }
    const calendario = listarDias(desde, ate);
    const diasBase = calendario.length > 0 ? calendario : [...porDia.keys()].sort();
    const dias = diasBase.map((iso) => ({
      dia: diaLabel(iso),
      iso,
      leads: porDia.get(iso) || 0,
    }));
    const rankingDias = [...dias]
      .filter((item) => item.leads > 0)
      .sort((a, b) => b.leads - a.leads || a.iso.localeCompare(b.iso));
    const horas = porHora.map((leads, hora) => ({ hora: `${hora}h`, leads }));
    const picoHora = horas.reduce(
      (best, item) => (item.leads > best.leads ? item : best),
      { hora: "—", leads: 0 }
    );
    const picoPeriodo = PERIODOS.map((periodo) => ({
      ...periodo,
      leads: porHora.slice(periodo.de, periodo.ate + 1).reduce((sum, total) => sum + total, 0),
    })).sort((a, b) => b.leads - a.leads)[0];
    return { dias, rankingDias, horas, picoHora, picoPeriodo, semHora };
  }, [visible, desde, ate]);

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
              <strong>Instagram Ads</strong>. Pendente aparece nesta lista com status Pendente e não entra
              no resumo nem nas outras abas. A data e a hora continuam as de criação na planilha de recebidos.
              Se o lead já foi atendido, a lista mostra o status e o responsável atuais. Descartado continua de fora. Agência, Campanha e Observação
              são publicadas com o token da Gestão. O mesmo celular ou telefone fica com o lead que chegou
              primeiro. O mais novo só permanece se o responsável estiver preenchido e não for Andressa
              Karoline Barra Kreia, ou se o status for Sucesso ou Visita.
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
              <p className="agencia-resumo__motivo">
                <span>Maior motivo de insucesso</span>
                <strong>{item.maiorMotivo}</strong>
                {item.maiorMotivoQtd > 0 ? (
                  <em>{item.maiorMotivoQtd.toLocaleString("pt-BR")} leads</em>
                ) : null}
              </p>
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

      <SeriesChart
        title="Chegada por dia"
        tip="Cada barra é um dia de criação dos leads deste recorte, inclusive os pendentes. O recorte segue os filtros de data, agência e campanha."
        subtitle={textoChegadaDias(picos.rankingDias)}
        data={picos.dias}
        xKey="dia"
        kind="bar"
        denseLabels
        series={[{ key: "leads", name: "Leads", color: CHART_COLORS.red }]}
      />
      <SeriesChart
        title="Chegada por horário"
        tip="Hora de Criado em. Leads sem horário na planilha não entram neste gráfico."
        subtitle={textoChegadaHoras(picos)}
        data={picos.horas}
        xKey="hora"
        kind="bar"
        denseLabels
        series={[{ key: "leads", name: "Leads", color: CHART_COLORS.navy }]}
      />
    </div>
  );
}
