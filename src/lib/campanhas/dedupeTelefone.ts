import { phoneKey } from "./phoneMatch";
import { statusNormalizado } from "../scheduling/normalize";

export function ehAtendenteAndressa(nome: string): boolean {
  const texto = nome
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  return texto.includes("andressa") && texto.includes("kreia");
}

function atendenteVazio(nome: string): boolean {
  const texto = nome.trim().toLowerCase();
  return !texto || texto === "—" || texto === "-" || texto === "(sem sdr)";
}

function statusMantemPosterior(status: string): boolean {
  const texto = statusNormalizado(status);
  return texto === "sucesso" || texto.startsWith("sucesso") || texto === "visita";
}

/** O lead mais novo fica se o responsável está preenchido e não é a Andressa, ou se o status é Sucesso ou Visita. */
export function manterLeadPosterior(responsavel: string, status: string): boolean {
  if (statusMantemPosterior(status)) return true;
  if (atendenteVazio(responsavel) || ehAtendenteAndressa(responsavel)) return false;
  return true;
}

export function chavesTelefone(...valores: unknown[]): string[] {
  const chaves = new Set<string>();
  for (const valor of valores) {
    if (Array.isArray(valor)) {
      for (const item of valor) {
        const chave = phoneKey(item);
        if (chave) chaves.add(chave);
      }
      continue;
    }
    const chave = phoneKey(valor);
    if (chave) chaves.add(chave);
  }
  return [...chaves];
}

export type LeadTelefone = {
  id: string;
  criadoEm: string;
  responsavel: string;
  status: string;
  telefones: string[];
};

/** IDs do mesmo telefone que chegaram depois e não passam da exceção. O primeiro fica. */
export function idsDuplicadosPorTelefone(leads: LeadTelefone[]): Set<string> {
  const ordenados = [...leads].sort((a, b) => {
    const criadoA = a.criadoEm || "9999-99-99";
    const criadoB = b.criadoEm || "9999-99-99";
    if (criadoA !== criadoB) return criadoA < criadoB ? -1 : 1;
    return a.id.localeCompare(b.id, "pt-BR");
  });
  const dono = new Map<string, string>();
  const remover = new Set<string>();
  for (const lead of ordenados) {
    const telefones = lead.telefones.filter(Boolean);
    if (!telefones.length) continue;
    const posterior = telefones.some((telefone) => dono.has(telefone));
    if (posterior && !manterLeadPosterior(lead.responsavel, lead.status)) {
      remover.add(lead.id);
      continue;
    }
    for (const telefone of telefones) {
      if (!dono.has(telefone)) dono.set(telefone, lead.id);
    }
  }
  return remover;
}
