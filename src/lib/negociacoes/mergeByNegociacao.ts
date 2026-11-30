import { STATUS_CANCELADA, isCancelado } from "./normalize";
import type {
  AvaliacaoConvRow,
  NegociacaoLine,
  NegociacoesDataset,
  NegociacoesImportMeta,
} from "./types";

export function emptyNegociacoesDataset(): NegociacoesDataset {
  return {
    updatedAt: new Date().toISOString(),
    imports: [],
    lines: [],
    avaliacoes: [],
  };
}

export function normalizeNegociacoesDataset(dataset: NegociacoesDataset): NegociacoesDataset {
  return {
    ...dataset,
    lines: dataset.lines || [],
    imports: dataset.imports || [],
    avaliacoes: dataset.avaliacoes || [],
  };
}

/**
 * A planilha de negociações cobre o mês inteiro.
 * O nº que já existia nesse mês e não vem no arquivo novo fica Cancelada
 * e sai dos totais. Outros meses permanecem como estavam.
 * O nº que se repete é substituído pelo arquivo novo.
 */
export function mergeByNegociacao(
  existing: NegociacaoLine[],
  incoming: NegociacaoLine[]
): { lines: NegociacaoLine[]; kept: number; replaced: number; removed: number; notes: string[] } {
  const notes: string[] = [];
  const byId = new Map<string, NegociacaoLine[]>();
  for (const line of existing) {
    const list = byId.get(line.negociacaoId) || [];
    list.push(line);
    byId.set(line.negociacaoId, list);
  }

  let replaced = 0;
  let kept = 0;
  let removed = 0;

  const batchById = new Map<string, NegociacaoLine[]>();
  for (const line of incoming) {
    if (!line.negociacaoId) {
      removed += 1;
      continue;
    }
    const list = batchById.get(line.negociacaoId) || [];
    list.push(line);
    batchById.set(line.negociacaoId, list);
  }

  for (const [id, group] of batchById) {
    if (byId.has(id)) {
      replaced += 1;
      if (notes.length < 25) {
        notes.push(`Negociação ${id}: atualizada com arquivo novo (${group.length} linha(s))`);
      }
    } else {
      kept += 1;
    }
    byId.set(id, group);
  }

  const monthsInFile = new Set(incoming.map((line) => line.monthKey).filter(Boolean));
  if (monthsInFile.size > 0) {
    for (const [id, group] of byId) {
      if (batchById.has(id)) continue;
      if (!group.some((line) => monthsInFile.has(line.monthKey))) continue;
      if (group.every((line) => isCancelado(line.status))) continue;
      byId.set(
        id,
        group.map((line) =>
          monthsInFile.has(line.monthKey) ? { ...line, status: STATUS_CANCELADA } : line
        )
      );
      if (notes.length < 25) {
        notes.push(`Negociação ${id}: ausente na planilha do mês, marcada como cancelada`);
      }
    }
  }

  return { lines: [...byId.values()].flat(), kept, replaced, removed, notes };
}

/** Substitui avaliações dos meses presentes no arquivo novo; mantém os demais. */
export function mergeAvaliacoes(
  existing: AvaliacaoConvRow[],
  incoming: AvaliacaoConvRow[]
): { avaliacoes: AvaliacaoConvRow[]; kept: number; replaced: number; notes: string[] } {
  const months = new Set(incoming.map((r) => r.monthKey));
  const keptMonths = existing.filter((r) => !months.has(r.monthKey));
  const notes = [...months].slice(0, 12).map((m) => `Avaliações ${m}: substituídas pelo arquivo novo`);
  return {
    avaliacoes: [...keptMonths, ...incoming],
    kept: incoming.length,
    replaced: months.size,
    notes,
  };
}

export function applyNegociacoesImport(
  current: NegociacoesDataset,
  incoming: NegociacaoLine[],
  fileName: string,
  label?: string
): { dataset: NegociacoesDataset; meta: NegociacoesImportMeta } {
  const base = normalizeNegociacoesDataset(current);
  const { lines, kept, replaced, removed, notes } = mergeByNegociacao(base.lines, incoming);

  const meta: NegociacoesImportMeta = {
    fileName,
    label: label || fileName,
    at: new Date().toISOString(),
    received: incoming.length,
    kept,
    replaced,
    removed,
    notes,
  };

  return {
    dataset: {
      updatedAt: meta.at,
      imports: [meta, ...base.imports].slice(0, 50),
      lines,
      avaliacoes: base.avaliacoes,
    },
    meta,
  };
}

export function applyAvaliacoesImport(
  current: NegociacoesDataset,
  incoming: AvaliacaoConvRow[],
  fileName: string,
  label?: string
): { dataset: NegociacoesDataset; meta: NegociacoesImportMeta } {
  const base = normalizeNegociacoesDataset(current);
  const { avaliacoes, kept, replaced, notes } = mergeAvaliacoes(base.avaliacoes, incoming);

  const meta: NegociacoesImportMeta = {
    fileName,
    label: label || fileName,
    at: new Date().toISOString(),
    received: incoming.length,
    kept,
    replaced,
    removed: 0,
    notes: ["Tipo: conversão de avaliações", ...notes],
  };

  return {
    dataset: {
      updatedAt: meta.at,
      imports: [meta, ...base.imports].slice(0, 50),
      lines: base.lines,
      avaliacoes,
    },
    meta,
  };
}
