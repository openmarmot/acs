/** Open freight contracts on the Markets screen. */

export interface FreightContract {
  id: string;
  posterCorpId: string;
  posterName: string;
  commodity: string;
  remainingTons: number;
  fromBodyId: string;
  fromBodyName: string;
  toBodyId: string;
  toBodyName: string;
  creditsPerTon: number;
  deadlineIso: string | null;
  daysRemaining: number;
  tripDays: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function parseContracts(body: unknown): FreightContract[] | null {
  if (!isRecord(body) || !Array.isArray(body.contracts)) return null;
  const contracts: FreightContract[] = [];
  for (const row of body.contracts) {
    if (!isRecord(row)) continue;
    const id = text(row.id);
    const posterCorpId = text(row.posterCorpId);
    const posterName = text(row.posterName);
    const commodity = text(row.commodity);
    const remainingTons = num(row.remainingTons);
    const fromBodyId = text(row.fromBodyId);
    const fromBodyName = text(row.fromBodyName);
    const toBodyId = text(row.toBodyId);
    const toBodyName = text(row.toBodyName);
    const creditsPerTon = num(row.creditsPerTon);
    const daysRemaining = num(row.daysRemaining);
    const tripDays = num(row.tripDays);
    if (
      !id ||
      !posterCorpId ||
      !posterName ||
      !commodity ||
      remainingTons == null ||
      !fromBodyId ||
      !fromBodyName ||
      !toBodyId ||
      !toBodyName ||
      creditsPerTon == null ||
      daysRemaining == null ||
      tripDays == null
    ) {
      continue;
    }
    contracts.push({
      id,
      posterCorpId,
      posterName,
      commodity,
      remainingTons,
      fromBodyId,
      fromBodyName,
      toBodyId,
      toBodyName,
      creditsPerTon,
      deadlineIso: text(row.deadlineIso),
      daysRemaining,
      tripDays,
    });
  }
  return contracts;
}
